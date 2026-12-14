// Single reactive store for terminal STATE (the `TerminalState` that drives the
// status dot). Source of truth for the `state` fact only — event streams
// (data/exit/prompt/title/...) stay in PtyContext; those are high-frequency
// callbacks, not render-state. Consumers derive via the selector hooks below
// (useSyncExternalStore under the hood), so React owns subscription lifecycle
// and app cleanup can't orphan a subscriber (the bug class that froze the dot).
//
// Keyed by sessionId (matches the backend + preserves split-pane granularity);
// the task-level view is a derived selector over the main session
// `${taskId}:${taskId}`. ONE module-scope block applies the IPC + self-heals
// via reconcile — mirrors the eager-wiring pattern in tabs-state/useTabStore.ts.
//
// NOTE (Phase 2, in progress): this store is not yet wired into PtyContext or
// consumers — it is additive and inert until first imported.
import { create } from 'zustand'
import { subscribeWithSelector } from 'zustand/middleware'
import { useShallow } from 'zustand/react/shallow'
import { useEffect, useMemo } from 'react'
import {
  FAIL_WHILE_SIGNED_OUT,
  useHubHasFeature,
  useSubscription
} from '@slayzone/transport/client'
import { getTrpcClient, listHubClients, useTRPC, useTRPCClient } from './trpc'
import type {
  AgentWaitingOn,
  BackgroundServer,
  BackgroundWork,
  BackgroundWorkPush,
  SessionWaiting,
  TerminalState
} from '@slayzone/terminal-contracts'
import { backgroundWorkOf, isAliveTerminalState } from '@slayzone/terminal-contracts'
import { listHibernatedSessionIds } from './hibernated-sessions-source'
import { taskIdFromSessionId } from './session-id'
import {
  ALIVE_STATES,
  ASSUMED_TURN_MS,
  applyBackgroundJobs,
  applyExit,
  applyWaiting,
  blockedTaskIds,
  taskBlockers,
  applyHibernated,
  applyStateChange,
  assumeTurnStarted,
  clearSession,
  dropAssumedTurn,
  expireAssumedTurns,
  EMPTY_TERMINAL_STATE,
  hydrate,
  reconcile,
  type SessionInfoLite,
  sessionStateOf,
  type TerminalStateData
} from './terminal-state-reducer'

export interface TerminalStateStore extends TerminalStateData {
  /** pty:state-change → adopt newState (swallow the kill's 'dead' while hibernated). */
  applyStateChange: (sessionId: string, newState: TerminalState) => void
  /** pty:exit → 'dead' (preserve 'hibernated'). */
  applyExit: (sessionId: string) => void
  /** pty:background-jobs → adopt the session's background work. */
  applyBackgroundJobs: (sessionId: string, push: BackgroundWorkPush) => void
  /** pty:waiting-on → adopt what the session waits on the user for. */
  applyWaiting: (sessionId: string, waiting: SessionWaiting) => void
  /** pty:hibernated → synthesize 'hibernated'. */
  applyHibernated: (sessionId: string) => void
  /** resetTaskState/cleanupTask → forget a session entirely. */
  clearSession: (sessionId: string) => void
  /** A message was sent to the session's agent: `running` now, not once the agent
   *  reports it; lapses on its own without that report (`assumeTurnStarted`). */
  assumeTurnStarted: (sessionId: string) => void
  /** The message's send failed: back to the agent's real state (`dropAssumedTurn`). */
  dropAssumedTurn: (sessionId: string) => void
  /** Seed from session.list() on init — fill-only, never overwrite a known value. */
  hydrate: (sessions: SessionInfoLite[]) => void
  /** Self-heal: converge local state to the authoritative session list
   *  (`reconcile` in terminal-state-reducer.ts says how `hibernatedIds` and
   *  `dispatchedAt` are used; omit them for legacy liveness-only behaviour). */
  reconcile: (
    sessions: SessionInfoLite[],
    hibernatedIds?: readonly string[],
    dispatchedAt?: number,
    opts?: { complete?: boolean }
  ) => void
  /** Imperative read (non-reactive callers); default 'starting'. */
  getSessionState: (sessionId: string) => TerminalState
}

// The rules are the DOM-free reducers (`terminal-state-reducer.ts`, shared with the
// phone); this store only applies their patches.
export const useTerminalStateStore = create<TerminalStateStore>()(
  subscribeWithSelector((set, get) => ({
    ...EMPTY_TERMINAL_STATE,

    applyStateChange: (sessionId, newState) =>
      set((s) => applyStateChange(s, sessionId, newState, Date.now())),

    applyExit: (sessionId) => set((s) => applyExit(s, sessionId, Date.now())),

    applyBackgroundJobs: (sessionId, push) =>
      set((s) => applyBackgroundJobs(s, sessionId, backgroundWorkOf(push), Date.now())),

    applyWaiting: (sessionId, waiting) =>
      set((s) => applyWaiting(s, sessionId, waiting, Date.now())),

    applyHibernated: (sessionId) => set((s) => applyHibernated(s, sessionId, Date.now())),

    clearSession: (sessionId) => set((s) => clearSession(s, sessionId)),

    assumeTurnStarted: (sessionId) => {
      set((s) => assumeTurnStarted(s, sessionId, Date.now()))
      if (!get().assumedById[sessionId]) return
      // A turn the agent never reports lapses: one check once its time is up.
      setTimeout(() => set((s) => expireAssumedTurns(s, Date.now())), ASSUMED_TURN_MS + 50)
    },

    dropAssumedTurn: (sessionId) => set((s) => dropAssumedTurn(s, sessionId)),

    hydrate: (sessions) => set((s) => hydrate(s, sessions)),

    reconcile: (sessions, hibernatedIds, dispatchedAt, opts) =>
      set((s) => reconcile(s, sessions, hibernatedIds, dispatchedAt, opts)),

    getSessionState: (sessionId) => sessionStateOf(get(), sessionId)
  }))
)

// ---------------------------------------------------------------------------
// Selector hooks — consumers derive from here (replaces per-session manual
// subscribeState wiring + the shadow `terminalStates` map).
// ---------------------------------------------------------------------------

/** Per-session state (per-pane consumers). Primitive → no equality fn needed. */
export function useSessionState(sessionId: string): TerminalState {
  return useTerminalStateStore((s) => s.byId[sessionId] ?? 'starting')
}

/** Per-session state but `undefined` when the session is unknown (no entry) —
 *  for `alwaysShow` dots that render a muted "No session" indicator for tasks
 *  without a live terminal, vs a styled dot once a session exists. */
export function useSessionStateRaw(sessionId: string): TerminalState | undefined {
  return useTerminalStateStore((s) => s.byId[sessionId])
}

/** When this client saw the session enter its current state (epoch ms); undefined =
 *  unknown (hydrated, or adopted from a snapshot). */
export function useSessionSince(sessionId: string): number | undefined {
  return useTerminalStateStore((s) => s.sinceById[sessionId])
}

/** What a session runs beside its main loop (background jobs, subagents); undefined =
 *  nothing. Stable reference until it changes. */
export function useSessionBackgroundWork(sessionId: string): BackgroundWork | undefined {
  return useTerminalStateStore((s) => s.workById[sessionId])
}

/** What a session waits on the user for (`waitingOn` + `awaitingUser`); undefined =
 *  nothing. Stable reference until it changes. */
export function useSessionWaiting(sessionId: string): SessionWaiting | undefined {
  return useTerminalStateStore((s) => s.waitingById[sessionId])
}

/** Task IDs with a session (main or any other tab) clearly blocked on the user —
 *  a question, permission prompt, elicitation or a waiting subagent
 *  (`isSessionBlocked`): the agent group's blocker (`agentGroup`). Re-renders only
 *  on membership change. */
export function useBlockedTaskIds(): Set<string> {
  const ids = useTerminalStateStore(useShallow((s) => blockedTaskIds(s.waitingById)))
  return useMemo(() => new Set(ids), [ids])
}

/** What blocks each task's sessions on the user (`sessionBlocker`): a question beats a
 *  permission. The tasks are {@link useBlockedTaskIds}'. Re-renders only on change. */
export function useTaskBlockers(): Map<string, 'question' | 'permission'> {
  const pairs = useTerminalStateStore(useShallow((s) => taskBlockers(s.waitingById)))
  return useMemo(
    () =>
      new Map(
        pairs.map((p) => {
          const at = p.lastIndexOf(':')
          return [p.slice(0, at), p.slice(at + 1) as 'question' | 'permission'] as const
        })
      ),
    [pairs]
  )
}

/** Task-level state — the task's MAIN session is `${taskId}:${taskId}`. */
export function useTaskTerminalState(taskId: string): TerminalState {
  return useTerminalStateStore((s) => s.byId[`${taskId}:${taskId}`] ?? 'starting')
}

/** Task IDs with any ALIVE (running|idle) session. useShallow over a sorted
 *  array → re-renders only on membership change; boxed to a Set for the API. */
export function useActiveTaskIds(): Set<string> {
  const ids = useTerminalStateStore(
    useShallow((s) => {
      const seen = new Set<string>()
      const out: string[] = []
      for (const sid in s.byId) {
        if (ALIVE_STATES.has(s.byId[sid])) {
          const tid = taskIdFromSessionId(sid)
          if (!seen.has(tid)) {
            seen.add(tid)
            out.push(tid)
          }
        }
      }
      return out.sort()
    })
  )
  return useMemo(() => new Set(ids), [ids])
}

/** Task IDs with any session whose process is still around (`isAliveTerminalState`:
 *  starting, running, background, idle, error) — on every connected hub, since the
 *  store is the union of their session lists. What "the task has an agent to shut
 *  down / pause" reads. */
export function useLiveSessionTaskIds(): Set<string> {
  const ids = useTerminalStateStore(useShallow((s) => liveSessionTaskIds(s.byId)))
  return useMemo(() => new Set(ids), [ids])
}

/** Pure: sorted, deduped task ids of `byId`'s live sessions. */
export function liveSessionTaskIds(byId: Readonly<Record<string, TerminalState>>): string[] {
  const seen = new Set<string>()
  for (const sid in byId) if (isAliveTerminalState(byId[sid])) seen.add(taskIdFromSessionId(sid))
  return [...seen].sort()
}

/** Pure: task ids of `byId`'s sessions producing a reply right now ('running') — the
 *  client twin of the hub's `midReplySessionIds`. Completing such a task stops the reply. */
export function midReplyTaskIds(byId: Readonly<Record<string, TerminalState>>): Set<string> {
  const out = new Set<string>()
  for (const sid in byId) if (byId[sid] === 'running') out.add(taskIdFromSessionId(sid))
  return out
}

// ---------------------------------------------------------------------------
// Self-heal + event wiring. The reactive subscriptions (state-change / exit /
// hibernated) + the initial hydrate now run via `useWireTerminalStateStore`,
// mounted ONCE per renderer inside PtyProvider (the tRPC client isn't ready at
// module-import time — it's set by TrpcProvider on mount — so the eager
// `sessionList` query can't run at module scope anymore). The module-scope block
// below only keeps the transport-agnostic self-heal triggers (focus + 15s
// backstop) that call `pullReconcile`, which guards on the tRPC client being
// ready, plus the E2E window handle.
// ---------------------------------------------------------------------------
let _reconciling = false
async function pullReconcile(): Promise<void> {
  if (_reconciling || typeof window === 'undefined') return
  _reconciling = true
  // Stamped before the fetch fires so `reconcile` can tell a push that landed
  // WHILE this fetch was in flight (fresher than what the snapshot could see)
  // apart from one that landed before it (safe to trust the snapshot for).
  const dispatchedAt = Date.now()
  try {
    // Pull liveness + the authoritative hibernated set together so reconcile can
    // heal 💤 in any window, not just the one that owned the session when the
    // window-targeted pty:hibernated IPC fired (the cross-window stale-dot bug).
    // `sessionList` is the tRPC procedure (throws if the client isn't mounted yet
    // — caught below). The hibernated-set seed has NO tRPC router procedure yet
    // (PTY-hibernation seeding is a separate slice) and the old
    // The old hibernated-session preload bridge is gone (preload is
    // bootstrap-only), so it resolves to [] until that procedure lands.
    // Multi-hub: union the live session list across EVERY connected hub (a
    // remote task's pty lives on its hub, so its liveness only shows in that
    // hub's sessionList). listHubClients() is [default] when single-hub →
    // byte-identical. Per-hub failures are swallowed so one down hub doesn't
    // block reconcile for the others. A hub signed out of fails at once instead
    // of holding the call until a sign-in (hubAuthHold.ts): waiting would keep
    // `_reconciling` set, and with it every later reconcile.
    const clients = listHubClients()
    const noSignInWait = { context: { [FAIL_WHILE_SIGNED_OUT]: true } }
    // A hub that did not answer lists nothing: its sessions are not gone (a
    // brief outage must not turn every dot "dead") — the reconcile is partial.
    let complete = true
    const perHub = await Promise.all(
      (clients.length > 0 ? clients.map((c) => c.client) : [getTrpcClient()]).map((c) =>
        c.pty.sessionList.query(undefined, noSignInWait).catch(() => {
          complete = false
          return [] as Array<{
            sessionId: string
            state: string
            backgroundJobs?: number
            backgroundServers?: BackgroundServer[]
            backgroundMonitors?: number
            backgroundSubagents?: number
            waitingOn?: AgentWaitingOn
            awaitingUser?: boolean
          }>
        })
      )
    )
    const sessions = perHub.flat()
    const hibernatedIds: string[] = []
    useTerminalStateStore.getState().reconcile(
      sessions.map((s) => ({
        sessionId: s.sessionId,
        state: s.state as TerminalState,
        backgroundJobs: s.backgroundJobs,
        backgroundServers: s.backgroundServers,
        backgroundMonitors: s.backgroundMonitors,
        backgroundSubagents: s.backgroundSubagents,
        waitingOn: s.waitingOn,
        awaitingUser: s.awaitingUser
      })),
      hibernatedIds,
      dispatchedAt,
      { complete }
    )
  } catch {
    // Best-effort; the next trigger retries (also covers the tRPC-client-not-yet-
    // ready window right after boot — the React hook's initial hydrate fills it).
  } finally {
    _reconciling = false
  }
}

/**
 * React-scope wiring for the terminal-state store. Mount ONCE per renderer
 * (PtyProvider). Subscribes to the pty state-change / exit / hibernated event
 * streams via tRPC subscriptions, seeds the store from the authoritative session
 * list + hibernated set on mount, and self-heals on a dropped exit. Replaces the
 * old module-scope IPC wiring (which can't run before TrpcProvider mounts).
 */
export function useWireTerminalStateStore(): void {
  const trpc = useTRPC()
  const trpcClient = useTRPCClient()
  const store = (): TerminalStateStore => useTerminalStateStore.getState()
  // A hub older than `pty.onWaitingOn` pushes no waits: never subscribed there.
  const hasWaitingOn = useHubHasFeature('agent-waiting-on') === true

  useSubscription(
    trpc.pty.onStateChange.subscriptionOptions(undefined, {
      // A (re)start — a reconnect drops the changes pushed meanwhile — re-reads
      // the authoritative list.
      onStarted: () => void pullReconcile(),
      onData: ({ sessionId, newState }) =>
        store().applyStateChange(sessionId, newState as TerminalState)
    })
  )

  useSubscription(
    trpc.pty.onExit.subscriptionOptions(undefined, {
      onData: ({ sessionId }) => {
        store().applyExit(sessionId)
        void pullReconcile()
      }
    })
  )

  useSubscription(
    trpc.pty.onBackgroundJobs.subscriptionOptions(undefined, {
      onData: ({ sessionId, ...push }) => store().applyBackgroundJobs(sessionId, push)
    })
  )

  useSubscription(
    trpc.pty.onWaitingOn.subscriptionOptions(undefined, {
      enabled: hasWaitingOn,
      onData: ({ sessionId, waitingOn, awaitingUser }) =>
        store().applyWaiting(sessionId, { waitingOn, awaitingUser })
    })
  )

  useSubscription(
    trpc.pty.onHibernated.subscriptionOptions(undefined, {
      onData: ({ sessionId }) => store().applyHibernated(sessionId)
    })
  )

  // Initial seed: liveness from the session list (fill-only hydrate) + the
  // persisted hibernated set. Runs once on mount. Reads the store singleton
  // via getState() (no extra dep) so trpcClient is the only dependency.
  useEffect(() => {
    const st = (): TerminalStateStore => useTerminalStateStore.getState()
    trpcClient.pty.sessionList
      .query()
      .then((sessions) =>
        st().hydrate(
          sessions.map((s) => ({
            sessionId: s.sessionId,
            state: s.state,
            backgroundJobs: s.backgroundJobs,
            backgroundServers: s.backgroundServers,
            backgroundMonitors: s.backgroundMonitors,
            backgroundSubagents: s.backgroundSubagents,
            waitingOn: s.waitingOn,
            awaitingUser: s.awaitingUser
          }))
        )
      )
      .catch(() => {
        // Seed only: the store already defaults every session to "unknown", and
        // the focus/interval self-heal below re-runs the same reconcile.
      })
    // The hibernated set is task-terminals' (above terminal) — read through the
    // app-registered source, re-run whenever the provider's client changes.
    listHibernatedSessionIds()
      .then((ids) => ids.forEach((id) => st().applyHibernated(id)))
      .catch(() => {
        // Same as above — a missed hibernated set heals on the next reconcile.
      })
  }, [trpcClient])
}

// Self-heal triggers + E2E handle. Module-scope (runs once per renderer on first
// import), guarded so importing in a non-DOM context (unit tests) is a no-op.
// Mirrors tabs-state/useTabStore.ts window-attach. The triggers call pullReconcile,
// which no-ops until the tRPC client is mounted.
if (typeof window !== 'undefined') {
  // Self-heal triggers: window focus + a low-freq backstop interval. A dropped
  // pty:exit also triggers reconcile from the onExit subscription above.
  window.addEventListener('focus', () => void pullReconcile())
  // Module-scope wiring, not a component — useVisibleInterval (a hook) can't run
  // here. The 15s tick must keep firing so a window left in the background still
  // heals stale dots (e.g. 💤 from a cross-window hibernate); the focus listener
  // above covers the foregrounded case. Low frequency keeps hidden-CPU trivial.
  // eslint-disable-next-line no-restricted-syntax
  setInterval(() => void pullReconcile(), 15_000)

  // E2E/CDP handle (matches window.__slayzone_tabStore convention).
  ;(window as unknown as Record<string, unknown>).__slayzone_terminalStateStore =
    useTerminalStateStore
}
