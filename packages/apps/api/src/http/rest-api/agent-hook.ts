import type { Express } from 'express'
import { z } from 'zod'
import type { AgentLifecycleEvent, TerminalState, AgentId } from '@slayzone/terminal-contracts'
import {
  resolveAgentHook as resolveHookIdentity,
  sanitizeAgentHook,
  mapEventType,
  createAgentTurnClock,
  isGatedNudge,
  isGatedStop,
  AGENT_HOOK_OUTPUT_CONTENT_TYPE
} from '@slayzone/terminal-contracts'
import {
  isHookDrivenMode,
  applyAgentHook,
  agentHookSignalOf,
  applyBackgroundJobHook,
  backgroundServersOf,
  backgroundWorkDetailOf,
  dropBackgroundJobs,
  noteBackgroundJobPorts,
  createAgentTree,
  subagentIdOf,
  waitingOnOf,
  unadoptedWarmAgent,
  type AgentTree
} from '@slayzone/terminal/hub'
import { agentPromptsEvents } from '@slayzone/agent-turns/server'
import { recordDiagnosticEvent } from '@slayzone/diagnostics/server'
import type { RestApiDeps, TerminalStateBridge } from './types'
import { getAuthGate } from '@slayzone/trpc-server'
import { jsonBodyParser } from '../json-body'
import { restPrincipalOf } from './principal'
import { hookReporterMayTouch, type HookReporter } from './agent-hook-owner'
import { decideAgentNudge, decideAgentStop } from './agent-stop-gate'

// The bridge interface lives in ./types (capability slot on RestApiDeps); the
// Electron host injects the live `@slayzone/terminal/electron` impl, tests
// inject stubs. Re-exported here so existing importers keep working.
export type { TerminalStateBridge } from './types'
export type { HookReporter } from './agent-hook-owner'

/** What the relaying computer says about a hook (see `processAgentHook`). */
export interface HookOrigin {
  /** The warm agent it came from (relay `fromWarm.warmId`). */
  readonly warmId?: string
}

/**
 * Per-session claude agent TREE (see `@slayzone/terminal/server` → agent-tree.ts).
 *
 * A claude session is one main loop + N CONCURRENT background subagents sharing
 * one PTY and one hook context, so state cannot be a pure function of the last
 * hook — it is DERIVED from per-session facts (main working / awaiting user /
 * which subagents are in flight). This map holds those facts.
 *
 * Lives here rather than on the PTY session because this route is already the
 * single authority for hook → state (shared by the Express route AND the hub's
 * ws-relay consumer), so there is exactly one writer and no bridge surface to
 * keep in sync. Evicted on `SessionEnd`, and also via `evictAgentTree` below on
 * PTY exit — bounded at one small record per PTY session.
 */
const agentTrees = new Map<string, AgentTree>()

/**
 * Drop a session's agent tree outside the `SessionEnd` hook path — call this on
 * PTY exit (kill/respawn/crash/mode-switch/tab-close: `finalizeSessionExit` in
 * pty-manager.ts is the single funnel for all of them).
 *
 * Without this, a session whose PTY was killed rather than cleanly exited
 * (SIGKILL doesn't let claude fire its own `SessionEnd` hook) leaves its tree
 * behind forever. If that tree still held a subagent id from a `SubagentStop`
 * that never arrived, `resolveState` is permanently stuck returning
 * `'background'` — the spinner never clears even though nothing is running,
 * and a respawn reusing the same session id inherits the same poisoned tree.
 */
export function evictAgentTree(sessionId: string): void {
  agentTrees.delete(sessionId)
  stopBackgroundJobPoll(sessionId)
}

/**
 * Background-job liveness polls — one per session with claude background jobs
 * in flight (`AgentTree.backgroundJobs`).
 *
 * Claude reports a job's START (`PostToolUse` → its id) and an explicit
 * `TaskStop`, but fires NO hook when a job exits on its own — verified: a
 * `sleep 300` finishing mid-turn produced nothing. So while a session has jobs,
 * the route asks the process owner (`bridge.probeBackgroundJobs` → the computer)
 * which are still alive, every {@link BACKGROUND_JOB_POLL_MS}. Self-terminating:
 * the chain stops once the set is empty, and on eviction (pty exit/SessionEnd).
 */
const BACKGROUND_JOB_POLL_MS = 3_000
const backgroundJobPolls = new Map<string, ReturnType<typeof setTimeout>>()

function stopBackgroundJobPoll(sessionId: string): void {
  const timer = backgroundJobPolls.get(sessionId)
  if (timer) clearTimeout(timer)
  backgroundJobPolls.delete(sessionId)
}

/** Publish the session's background work — job count, listening jobs, Monitors,
 *  subagents in flight — and (re)arm or stop its job poll to match. */
function syncBackgroundJobs(sessionId: string, bridge: TerminalStateBridge): void {
  const tree = agentTrees.get(sessionId)
  const count = tree?.backgroundJobs.size ?? 0
  bridge.noteBackgroundJobs?.(
    sessionId,
    count,
    tree ? backgroundServersOf(tree) : [],
    tree ? backgroundWorkDetailOf(tree) : {}
  )
  if (count === 0) {
    stopBackgroundJobPoll(sessionId)
    return
  }
  if (backgroundJobPolls.has(sessionId)) return
  const timer = setTimeout(() => {
    backgroundJobPolls.delete(sessionId)
    void pollBackgroundJobs(sessionId, bridge)
  }, BACKGROUND_JOB_POLL_MS)
  timer.unref?.()
  backgroundJobPolls.set(sessionId, timer)
}

async function pollBackgroundJobs(sessionId: string, bridge: TerminalStateBridge): Promise<void> {
  const tree = agentTrees.get(sessionId)
  if (!tree || !bridge.probeBackgroundJobs) return
  // Identity only: the stored ports are the answer, not part of the question.
  const asked = [...tree.backgroundJobs.values()].map(({ id, kind, command }) => ({
    id,
    kind,
    command
  }))
  let live: ReadonlyArray<{ id: string; listening: readonly number[] }> | null
  try {
    live = await bridge.probeBackgroundJobs(sessionId, asked)
  } catch {
    // Transient (lost connection): keep what we have (jobs AND their last known
    // ports) and ask again. A computer that is gone for good ends in pty exit →
    // eviction, which stops the chain.
    if (agentTrees.get(sessionId) === tree) syncBackgroundJobs(sessionId, bridge)
    return
  }
  // Evicted / replaced while the probe was in flight: that tree is not ours.
  if (agentTrees.get(sessionId) !== tree) return
  const aliveSet = new Set((live ?? []).map((j) => j.id))
  dropBackgroundJobs(
    tree,
    asked.filter((j) => !aliveSet.has(j.id)).map((j) => j.id)
  )
  noteBackgroundJobPorts(tree, live ?? [])
  syncBackgroundJobs(sessionId, bridge)
}

function treeFor(sessionId: string): AgentTree {
  let tree = agentTrees.get(sessionId)
  if (!tree) {
    tree = createAgentTree()
    agentTrees.set(sessionId, tree)
  }
  return tree
}

/**
 * Claude Code raw hook → TerminalState, via the session's agent tree.
 *
 * Keys on the RAW event name (not the normalized lifecycle type) because
 * PreToolUse + PostToolUse both normalize to start/stop pairs that would flicker
 * the UI on every tool call inside a single turn. The tree adds the axis a
 * per-event mapping structurally cannot express: WHO fired the hook — the main
 * loop, or one of its background subagents. Without it a helper's PreToolUse
 * asserted "the agent is working" over the main loop's parked-on-a-question
 * state, so the task span green while it waited for an answer AND the amber cue
 * was wiped (`* → running` clears `needs_attention`).
 *
 * Resulting states (full ladder + rationale in agent-tree.ts):
 *   main UserPromptSubmit            → 'running'
 *   main PreToolUse (non-blocking)   → 'running'
 *   main PreToolUse (blocking tool)  → 'idle'       (parked; outranks helpers)
 *   main PostToolUse (blocking tool) → 'running'    (user answered → resumed)
 *   main PostToolUse (non-blocking)  → null         (no-op; mid-turn)
 *   main Stop / SessionEnd           → 'idle', or 'background' if helpers remain
 *   main Notification                → 'idle'
 *   subagent any                     → 'running' while the main loop works,
 *                                      else 'background', draining to 'idle' on
 *                                      the last SubagentStop
 *   SessionStart / PreCompact        → null         (no-op; markActive only)
 */
function claudeCodeHookToTerminalState(
  sessionId: string,
  hookEvent: string,
  raw?: unknown
): TerminalState | null {
  const state = applyAgentHook(treeFor(sessionId), agentHookSignalOf(hookEvent, raw))
  // Session over — drop the tree so a long-lived app doesn't accumulate one per
  // session. Routed through the same `evictAgentTree` the pty-exit paths use
  // (rather than an inline delete) so there is exactly one place that can ever
  // diverge in what "evict" means.
  if (hookEvent === 'SessionEnd') evictAgentTree(sessionId)
  return state
}

/**
 * Codex raw hook event → TerminalState. Codex's hooks system emits the same
 * standard event names as Claude with matching turn-boundary semantics, so the
 * mapping mirrors `claudeCodeHookToTerminalState`. Codex surfaces approvals via
 * the dedicated `PermissionRequest` event — no blocking-tool allowlist needed.
 *
 *   UserPromptSubmit / PreToolUse → 'running'
 *   Stop / PermissionRequest      → 'idle'
 *   SessionStart / PostToolUse    → null  (no-op; markActive refreshes the clock)
 */
function codexHookToTerminalState(hookEvent: string): TerminalState | null {
  switch (hookEvent) {
    case 'UserPromptSubmit':
    case 'PreToolUse':
      return 'running'
    case 'Stop':
    case 'PermissionRequest':
      return 'idle'
    default:
      return null
  }
}

/**
 * Antigravity (`agy`) raw hook event → TerminalState. `agy` has no per-turn
 * UserPromptSubmit; the model-invocation events bracket a turn:
 *
 *   PreInvocation → 'running'  (model call about to start)
 *   Stop          → 'idle'     (execution loop terminated)
 *   PostToolUse / PostInvocation → null  (mid-turn; markActive refreshes clock)
 */
function antigravityHookToTerminalState(hookEvent: string): TerminalState | null {
  switch (hookEvent) {
    case 'PreInvocation':
      return 'running'
    case 'Stop':
      return 'idle'
    default:
      return null
  }
}

/**
 * Agents whose hook payload carries a resumable CLI session id, mapped to the
 * hook event that delivers it. Persisted to
 * `provider_config[mode].conversationId` (the hook's mode — see `ResolvedHook.mode`)
 * for deterministic resume-by-id.
 *
 * - `claude-code`: `SessionStart` fires on startup and on `/clear` (new session id
 *   each time); raw payload carries `session_id`.
 * - `codex`: `SessionStart` fires once per session, carries `session_id`.
 * - `antigravity`: every `agy` hook payload carries `conversationId`; we capture
 *   on `PreInvocation` (turn start). Repeats short-circuit in `persistConversationId`.
 */
const CONVERSATION_ID_CAPTURE_EVENT: Record<string, string> = {
  'claude-code': 'SessionStart',
  codex: 'SessionStart',
  antigravity: 'PreInvocation'
}

/**
 * Conversation ids already marked as having taken a turn (v158). The DB write is
 * write-once and idempotent, so this only exists to keep a repeat turn from
 * issuing a no-op UPDATE on every prompt for the life of the process.
 */
const firstTurnMarked = new Set<string>()

/**
 * When each session's current turn began (and may next be nudged), for report
 * enforcement (agent-stop-gate.ts) on hooks posted to THIS route. A computer-relayed
 * hook is timed by the computer's own clock instead (it sends the turn's age with
 * `agentHook.stopDecision` / `agentHook.nudgeDecision`).
 */
let localNow: () => number = Date.now
/** How long a nudge decision in flight holds off the session's other tool hooks. */
const NUDGE_CLAIM_MS = 5_000
let localTurnClock = createAgentTurnClock()

/**
 * E2E reset: drop every agent tree, poll and first-turn mark. The e2e reset wipes
 * the DB in-process (no side-car restart), so without this a reused session id
 * inherits a stale tree and a reused conversation id skips its first-turn write.
 * `now` (unit tests): the clock report enforcement reads, to step through its windows.
 */
export function resetAgentHookStateForTest(opts: { now?: () => number } = {}): void {
  for (const timer of backgroundJobPolls.values()) clearTimeout(timer)
  backgroundJobPolls.clear()
  agentTrees.clear()
  firstTurnMarked.clear()
  localNow = opts.now ?? Date.now
  localTurnClock = createAgentTurnClock({ now: localNow })
}

/**
 * Hook events that PROVE a conversation has content on disk. A turn is what makes
 * a provider write its transcript — until one happens, `--resume <id>` fails even
 * though slay has known the id since spawn (see migration v158).
 *
 * `UserPromptSubmit` is the canonical human turn and already the once-per-turn
 * event on this route; `Stop` is the backstop for a turn that began some other
 * way. Deliberately NOT the per-tool events: they would fire this on the hot path
 * for no extra information, and NOT `SessionStart` — that is exactly the signal
 * that lied, since it fires before a single byte is written.
 */
const TURN_PROOF_EVENTS = new Set(['UserPromptSubmit', 'Stop'])

/** Dispatch to the per-agent raw-hook-event → TerminalState mapper. Only claude
 *  needs the sessionId: it is the one provider with a concurrent agent tree, so
 *  its state is derived from per-session facts rather than the lone event. */
function hookToTerminalState(
  agentId: string,
  sessionId: string,
  hookEvent: string,
  raw?: unknown
): TerminalState | null {
  if (agentId === 'codex') return codexHookToTerminalState(hookEvent)
  if (agentId === 'antigravity') return antigravityHookToTerminalState(hookEvent)
  return claudeCodeHookToTerminalState(sessionId, hookEvent, raw)
}

/**
 * Raw hook event → "is the agent now blocked waiting for the user?" for the
 * idle-close (hibernation) gate. Returns `true` (blocked), `false` (resumed /
 * turn-complete → safe to hibernate), or `null` (no change).
 *
 * Needed because blocking-pause and turn-complete BOTH map to `'idle'` in
 * `hookToTerminalState`, so the terminal state alone can't tell "paused mid-
 * interaction, don't kill" from "done, fine to kill". The blocking signals:
 *   - claude: PreToolUse for a blocking built-in (AskUserQuestion / ExitPlanMode)
 *   - codex:  PermissionRequest
 * Resume/complete signals (UserPromptSubmit, non-blocking PreToolUse, Stop,
 * SessionEnd, PreInvocation) clear it. Notification is intentionally NOT treated
 * as blocking — its dominant subtype is `idle_prompt` (agent waiting for the
 * NEXT instruction), which is exactly the stale case we DO want to hibernate;
 * genuine permission prompts are rare under `--allow-dangerously-skip-permissions`
 * and are still caught by the output `detectPrompt` backstop.
 */
function hookToAwaitingUser(agentId: string, sessionId: string, hookEvent: string): boolean | null {
  if (agentId === 'codex') {
    if (hookEvent === 'PermissionRequest') return true
    if (hookEvent === 'UserPromptSubmit' || hookEvent === 'PreToolUse' || hookEvent === 'Stop')
      return false
    return null
  }
  if (agentId === 'antigravity') {
    if (hookEvent === 'PreInvocation' || hookEvent === 'Stop') return false
    return null
  }
  // claude-code: the agent tree already owns this fact — it is the same
  // `awaitingUser` axis the state ladder resolves from, updated by
  // `claudeCodeHookToTerminalState` immediately before this call. Reading it back
  // (instead of re-deriving from the event) keeps ONE truth, and gives the
  // hibernation gate the subagent fix for free: a helper's PreToolUse no longer
  // reports "not blocked" for a main loop that is parked on a question, so a task
  // mid-question can no longer be idle-closed.
  return agentTrees.get(sessionId)?.awaitingUser ?? null
}

/**
 * The hook envelope — INTENTIONALLY loose. It admits BOTH shapes, and the real
 * validation happens in `resolveHookIdentity` so back-compat never depends on
 * schema strictness:
 *
 *   NEW (benign notify.sh v2+): `{ ctx, raw, arg, agentId }` — three OPAQUE
 *     channels the script forwards without naming any field:
 *       - ctx : the app-packed identity blob (`SLAYZONE_AGENT_HOOK_CONTEXT`, or the
 *               retired `SLAYZONE_HOOK_CONTEXT` from a pre-rename app) —
 *               `{ v, taskId, projectId, agentId, releaseChannel }`. A blob from an
 *               agent booted by an older build may also carry `slaySessionId`;
 *               nothing reads it any more.
 *       - raw : the stdin hook payload (Claude/Codex/Gemini/Antigravity), or null.
 *       - arg : argv $1 (Antigravity's event NAME, or the OpenCode plugin's whole
 *               JSON payload) as a string, or null.
 *     ALL field extraction (event name, session ids, cwd) is done HERE, on the
 *     server — never in the shared shell script (the file that rots when an
 *     older release channel clobbers it).
 *
 *   LEGACY (old installed scripts + old released apps): flat
 *     `{ agentId, hookEvent, sessionId?, taskId?, cwd?, raw? }`.
 *     Still fully resolves — no flag day.
 */
const PayloadSchema = z.object({
  agentId: z.string().optional(),
  hookEvent: z.string().optional(),
  sessionId: z.string().optional(),
  taskId: z.string().optional(),
  cwd: z.string().optional(),
  raw: z.unknown().optional(),
  /** NEW envelope: opaque identity blob (already-parsed JSON object). */
  ctx: z.unknown().optional(),
  /** NEW envelope: argv $1 forwarded opaquely (event name OR JSON payload). */
  arg: z.string().nullable().optional()
})

/**
 * Record a CLI's session id (carried by its `SessionStart` hook) on the agent-session
 * ledger of the computer running the agent (robustness plan §9, P0) — the SINGLE
 * authority for "a conversation exists": committed only after the agent's real
 * SessionStart proves it, never eagerly by a client.
 *
 * The provenance rules (which spawn — and so which TAB — reported it, an in-band
 * `/clear` rotation, a foreign `--resume`) run on that computer, next to the ledger
 * (`recordHookConversation`). The hub only names the computer and the hook's tab
 * (validated: a hook context is agent-supplied).
 *
 * Keyed by `mode` (`ResolvedHook.mode`), never the agent id: they differ for a
 * user-defined provider wrapping a capture agent. Best-effort — on any failure the
 * adapter detection fallbacks still capture the id.
 *
 * Returns the tab the ledger recorded it on (the reporting spawn's), or null when
 * nothing was recorded.
 */
async function persistConversationId(
  deps: RestApiDeps,
  computerId: string,
  mode: string,
  taskId: string,
  sessionId: string,
  /** `SessionStart.source` — only `'clear'` alters the decision. */
  source?: string,
  spawnToken?: string,
  /** The hook context's tab — a fallback only; the spawn row names the tab. */
  ctxTabId?: string
): Promise<string | null> {
  const ledger = deps.agentSessionLedger
  if (!ledger) return null
  try {
    const tabId = (await validTab(deps, taskId, ctxTabId)) ?? undefined
    // The board row is not touched (the hub holds no session id); the sessions list
    // refreshes from the ledger's change event.
    const recorded = await ledger.recordHookConversation(computerId, {
      taskId,
      mode,
      sessionId,
      ...(source ? { source } : {}),
      ...(spawnToken ? { spawnToken } : {}),
      ...(tabId ? { ctxTabId: tabId } : {})
    })
    return recorded?.tabId ?? null
  } catch {
    // Best-effort — adapter `/status` + disk-scan fallbacks still cover capture.
    return null
  }
}

/** `tabId` when it is a terminal tab of `taskId` (a hook context is agent-supplied). */
async function validTab(
  deps: RestApiDeps,
  taskId: string,
  tabId: string | undefined
): Promise<string | null> {
  if (!tabId) return null
  const row = await deps.db.get<{ id: string }>(
    'SELECT id FROM terminal_tabs WHERE id = ? AND task_id = ?',
    [tabId, taskId]
  )
  return row?.id ?? null
}

/**
 * Process ONE agent-hook envelope — the SINGLE authority shared by the Express
 * route (local loopback hooks) AND the hub's computer-relay consumer (a remote
 * computer relays the envelope over its ws channel — see the hub composition
 * root). Pure of Express so both callers reuse the exact same field-resolution,
 * state-machine, prompt-capture, and conversation-id logic — no duplication, no
 * drift.
 *
 * Returns a status the HTTP caller maps to a response:
 *   - 'ok'      → 200 (processed).
 *   - 'unknown' → 204 (event derived but not mappable; never default to Stop).
 *   - 'bad'     → 400 (no usable identity in the envelope).
 *   - 'denied'  → 404 (a hub with login: the reporter may not touch what the event
 *                 names — see agent-hook-owner.ts; dropped with one audit line).
 * The ws relay consumer ignores the return (fire-and-forget).
 *
 * `reporter`: who reports the event — the REST principal, or the owner of the
 * computer that relayed it. Read only on a hub with login, where it is required.
 *
 * `origin`: what the RELAYING COMPUTER says about the event, never read from the
 * envelope — `warmId` when it came from a warm agent that computer holds or held
 * unadopted (computer-transport `agentHookFromWarmSchema`). The REST route never
 * passes it.
 *
 * Hot path: hooks fire 5-20× per turn (PreToolUse + PostToolUse per tool). Must
 * stay cheap. The ONLY DB write is the once-per-session `SessionStart`
 * conversation-id capture for the capture agents (see `persistConversationId`) —
 * gated so it never touches the per-tool hot path. Broadcasts no-op when no
 * renderer is open.
 */
export async function processAgentHook(
  body: unknown,
  deps: RestApiDeps,
  bridge: TerminalStateBridge | undefined,
  reporter?: HookReporter,
  origin?: HookOrigin
): Promise<'ok' | 'unknown' | 'bad' | 'denied' | 'unavailable'> {
  const parsed = PayloadSchema.safeParse(body)
  if (!parsed.success) return 'bad'

  // All field extraction the benign notify.sh no longer does happens HERE.
  const hook = resolveHookIdentity(parsed.data)
  if (!hook) return 'bad'

  const type = mapEventType(hook.hookEvent, hook.agentId)
  if (!type) return 'unknown'

  // A warm agent boots with the id of a task created later, if ever. Until a terminal
  // adopts it, the pool still holds it and its hooks are the pool's, not the task's.
  const warmAgent = hook.taskId ? unadoptedWarmAgent(hook.taskId) : null

  // A hub with login: nothing below runs unless the reporter may touch the task (or,
  // for an unadopted warm agent, the pool's agent) this event names (T-18). The
  // desktop app's hub skips the check.
  if (
    getAuthGate() &&
    !(await hookReporterMayTouch(
      deps.db,
      reporter,
      { taskId: hook.taskId, ...(origin?.warmId ? { warmId: origin.warmId } : {}) },
      hook.hookEvent
    ))
  ) {
    return 'denied'
  }

  if (warmAgent) {
    // Its task has no terminal yet (and may have no row), so there is no lifecycle
    // to report, no prompt to capture and no state machine to drive. The one thing
    // to keep is the conversation the agent booted into: confirm it on the pooled
    // session (write-once, exact match against the id minted at boot). Adoption binds
    // that session to the task, which makes the conversation the task's resume target.
    if (CONVERSATION_ID_CAPTURE_EVENT[hook.agentId] === hook.hookEvent && hook.sessionId) {
      try {
        await deps.agentSessionLedger?.confirmSessionConversation(warmAgent.computerId, {
          sessionId: warmAgent.sessionId,
          observedConversationId: hook.sessionId
        })
      } catch {
        /* best-effort — pool conversation capture never blocks the hook */
      }
    }
    return 'ok'
  }

  if (origin?.warmId) {
    // A warm agent the pool no longer holds — dropped before the kill whose
    // SessionEnd this is, or forgotten by a hub restart. Its task id is the pool's,
    // never a task's: a cold agent may already run under it (a claim that missed),
    // and these hooks must not drive that one. Nothing to do.
    recordDiagnosticEvent({
      level: 'info',
      source: 'pty',
      event: 'agent_hook.warm_released',
      taskId: hook.taskId,
      message: hook.hookEvent,
      payload: { warmId: origin.warmId, computerId: reporter?.computerId ?? null }
    })
    return 'ok'
  }

  const event: AgentLifecycleEvent = {
    agentId: hook.agentId,
    hookEvent: hook.hookEvent,
    sessionId: hook.sessionId,
    cwd: hook.cwd,
    raw: sanitizeAgentHook(hook).raw,
    taskId: hook.taskId,
    type,
    timestamp: Date.now()
  }
  deps.agentLifecycle?.emit('event', event)

  // Capture the user's prompt text (UserPromptSubmit) for the agent-terminal
  // "messages" sidebar, on the computer that keeps the task's prompt history (the
  // hub keeps none: robustness plan §9, v207). The capture self-gates to
  // capture-capable modes + the UserPromptSubmit event (once per turn → off the
  // per-tool hot path). A host without computers keeps no prompt history.
  if (hook.taskId && deps.captureAgentPrompt) {
    try {
      await deps.captureAgentPrompt(hook, reporter?.computerId)
    } catch {
      return 'unavailable'
    }
  }

  if (hook.taskId && hook.hookEvent === 'UserPromptSubmit')
    agentPromptsEvents.emit('agent-prompts:changed', hook.taskId)

  // Resumability proof (v158) — this is the moment `--resume <id>` starts
  // working, so it is the moment the id may be handed out as a resume target.
  // Keyed by CONVERSATION id, not task: it marks the conversation itself, whichever
  // task holds it. Fire-and-forget: a DB hiccup must never block the ack, and the
  // next turn re-attempts.
  // The computer running this agent holds its session ledger (robustness plan §9).
  const ledgerComputer =
    hook.taskId && deps.agentSessionLedger
      ? await deps.agentSessionLedger
          .computerFor(
            { taskId: hook.taskId, mode: hook.mode, ...(hook.tabId ? { tabId: hook.tabId } : {}) },
            reporter?.computerId ?? null
          )
          .catch(() => null)
      : null
  if (
    ledgerComputer &&
    hook.sessionId &&
    TURN_PROOF_EVENTS.has(hook.hookEvent) &&
    !firstTurnMarked.has(hook.sessionId)
  ) {
    const provenId = hook.sessionId
    firstTurnMarked.add(provenId)
    void deps.agentSessionLedger!.markSessionFirstTurn(ledgerComputer, provenId).catch(() => {
      // Let a later turn retry rather than leaving the session unresumable.
      firstTurnMarked.delete(provenId)
    })
  }

  // PRIMARY resume-id capture — persist the CLI session id into
  // provider_config[mode].conversationId for the capture agents. Gated to
  // one event per agent (see CONVERSATION_ID_CAPTURE_EVENT) so this stays off
  // the per-tool hot path. `hook.sessionId` already folded in raw.session_id /
  // raw.conversationId fallbacks during identity resolution.
  if (CONVERSATION_ID_CAPTURE_EVENT[hook.agentId] === hook.hookEvent) {
    const cliSessionId = hook.sessionId
    if (hook.taskId && cliSessionId && ledgerComputer) {
      // Awaited: a single indexed SELECT + UPDATE on local SQLite is sub-ms,
      // and the capture event is low-frequency (repeats short-circuit in the
      // helper) — keeping it deterministic beats a fire-and-forget race.
      const recordedTab = await persistConversationId(
        deps,
        ledgerComputer,
        hook.mode,
        hook.taskId,
        cliSessionId,
        hook.source,
        hook.spawnToken,
        hook.tabId
      )
      // Mirror onto the live PTY session for the idle-close gate: the tab of the
      // spawn that reported it (the ledger's answer), else the hook's own.
      const ptySessionId = bridge?.findSession(
        hook.taskId,
        hook.mode as AgentId,
        recordedTab ?? hook.tabId
      )
      if (ptySessionId) bridge?.noteConversationId?.(ptySessionId, cliSessionId)
    }
  }

  // Drive the PTY state machine from the hook signal — the source of truth
  // for hook-driven agents (replaces adapter output detection / bullet-glyph
  // regex). gemini/opencode still rely on adapter detection.
  // Hook-driven is a property of the AGENT; the PTY is found by its MODE.
  if (bridge && isHookDrivenMode(hook.agentId) && hook.taskId) {
    const sessionId = bridge.findSession(hook.taskId, hook.mode as AgentId, hook.tabId)
    if (sessionId) {
      const newState = hookToTerminalState(hook.agentId, sessionId, hook.hookEvent, hook.raw)
      const subagentId = subagentIdOf(hook.raw)
      const agentType = (hook.raw as { agent_type?: unknown } | undefined)?.agent_type
      recordDiagnosticEvent({
        level: 'info',
        source: 'pty',
        event: 'pty.hook_received',
        sessionId,
        taskId: hook.taskId,
        message: hook.hookEvent,
        // Include raw payload (truncated) so we can see stop_hook_active,
        // tool_name, tool_response, transcript_path, etc. `releaseChannel` makes
        // a future cross-release-channel notify.sh clobber visible in Diagnostics.
        payload: {
          agentId: hook.agentId,
          mode: hook.mode,
          releaseChannel: hook.releaseChannel ?? 'unknown',
          mappedState: newState ?? 'mark-active',
          // WHO fired this hook — the main loop or a background subagent — plus
          // the live tree. Surfaced because diagnosing the subagent-masks-a-
          // pending-question bug otherwise required cross-checking the agent's
          // own transcript to tell the two apart.
          subagent: subagentId ? { id: subagentId, type: agentType ?? 'unknown' } : false,
          agentTree: agentTrees.get(sessionId)
            ? {
                mainWorking: agentTrees.get(sessionId)!.mainWorking,
                awaitingUser: agentTrees.get(sessionId)!.awaitingUser,
                activeSubagents: agentTrees.get(sessionId)!.subagents.size
              }
            : undefined,
          raw: '[computer-local lifecycle payload]'
        }
      })
      if (newState) {
        bridge.transition(sessionId, newState, hook.hookEvent)
      } else {
        // PostToolUse / SubagentStop / PreCompact / SessionStart: no state
        // change but the agent is alive — refresh the silence-timer clock so
        // the fail-safe doesn't flip running→idle mid-turn.
        bridge.markActive(sessionId)
      }

      // Claude background work: a separate fact from the state above (see
      // agent-tree.ts). Jobs are only tracked when something can probe their
      // liveness — a count nothing could ever clear would stick forever. Published
      // after every claude hook (the PTY side drops unchanged values): a subagent
      // starting or stopping changes it as much as a job does.
      if (hook.agentId === 'claude-code') {
        if (bridge.probeBackgroundJobs && hook.hookEvent === 'PostToolUse') {
          applyBackgroundJobHook(treeFor(sessionId), hook.hookEvent, hook.raw)
        }
        syncBackgroundJobs(sessionId, bridge)
      }
      // SessionEnd evicted the tree (and its jobs) above; the PTY may live on
      // (`/clear`), so its published count must not outlive the tree.
      if (hook.hookEvent === 'SessionEnd') bridge.noteBackgroundJobs?.(sessionId, 0, [])

      // What the agent waits on the user for (permission / elicitation / helper
      // prompts / last notification) — data only, see agent-tree.ts. Published
      // after every claude hook (the PTY side drops unchanged snapshots); after
      // SessionEnd the tree is gone, so this publishes "nothing".
      if (hook.agentId === 'claude-code') {
        const tree = agentTrees.get(sessionId)
        bridge.noteWaitingOn?.(sessionId, tree ? waitingOnOf(tree) : undefined)
      }

      // Feed the idle-close gate the authoritative "blocked on user" signal —
      // distinguishes a paused-mid-interaction agent (don't hibernate) from a
      // completed turn (both report 'idle').
      const awaiting = hookToAwaitingUser(hook.agentId, sessionId, hook.hookEvent)
      if (awaiting !== null) bridge.noteAwaitingInput?.(sessionId, awaiting)
    }
  }

  return 'ok'
}

/**
 * Receives agent lifecycle pings from the bundled `notify.sh` hook script.
 *
 * Auth: NONE. The hook ALWAYS posts to loopback — either the local sidecar's
 * 127.0.0.1 port, or (for a computer-routed pty) the COMPUTER's OWN loopback, which
 * relays to the hub over its already-authenticated ws channel. So the agent env
 * carries no per-agent bearer and the route trusts loopback, exactly as the
 * local path always has. Blast radius is renderer-side status updates + a chime.
 * On a hub with login the bearer gate does apply, and the event is reported as the
 * signed-in caller: it may only touch that caller's task (T-18).
 *
 * The actual work is `processAgentHook` (shared with the hub's ws-relay
 * consumer); this is a thin Express wrapper mapping its result to a status code.
 */
export const AGENT_HOOK_PATH = '/api/agent-hook'
/** Above the 100 KB default — SessionStart payloads can carry the full tool list. */
export const AGENT_HOOK_BODY_LIMIT = '1mb'

export function registerAgentHookRoute(
  app: Express,
  deps: RestApiDeps,
  bridgeOverride?: TerminalStateBridge
): void {
  // Tests override; the host injects via deps. Absent (standalone server until
  // the pty runtime lands there): conversation-id capture + diagnostics still
  // run, state transitions are skipped.
  const bridge = bridgeOverride ?? deps.terminalStateBridge
  // createMcpRestApp's app-wide parser already applies this limit to the path; this
  // one serves an app that mounts the route without it (it is a no-op on a parsed body).
  const jsonParser = jsonBodyParser({ limit: AGENT_HOOK_BODY_LIMIT })

  app.post(AGENT_HOOK_PATH, jsonParser, async (req, res) => {
    // On a hub with login the bearer gate bound the caller: the event is reported as
    // them (agent-hook-owner.ts). Absent on the desktop app's hub, where nothing checks.
    const principal = restPrincipalOf(req)
    const reporter: HookReporter = { userId: principal?.userId ?? null, computerId: null }
    const result = await processAgentHook(req.body, deps, bridge, reporter)
    if (result === 'unavailable') {
      res.status(503).json({ ok: false, error: 'Prompt storage computer unavailable' })
      return
    }
    if (result === 'denied') {
      res.status(404).json({ ok: false, error: 'Not found' })
      return
    }
    if (result === 'bad') {
      res.status(400).json({ ok: false, error: 'unresolvable agent-hook envelope' })
      return
    }
    if (result === 'unknown') {
      // Unknown event → drop silently. Never default to Stop.
      res.status(204).end()
      return
    }
    // Report enforcement (agent-stop-gate.ts): the report-before-you-stop block and the
    // mid-turn nudge. Either is HOOK OUTPUT for the agent, marked by its content type:
    // notify.sh (v5+) prints only that, so the plain `{ ok: true }` below stays what
    // every other answer — and every older script — gets.
    const hook = resolveHookIdentity(req.body)
    let output: object | null = null
    if (hook) {
      localTurnClock.observe(hook)
      const now = localNow()
      if (isGatedStop(hook)) {
        output = await decideAgentStop(hook, deps, localTurnClock.ageMs(hook), { reporter, now })
      } else if (isGatedNudge(hook) && localTurnClock.nudgeDue(hook)) {
        // Claimed before the await, so concurrent tool hooks of the turn do not ask too.
        const turnAgeMs = localTurnClock.ageMs(hook)
        localTurnClock.deferNudge(hook, NUDGE_CLAIM_MS)
        const nudge = await decideAgentNudge(hook, deps, turnAgeMs, {
          reporter,
          now
        })
        localTurnClock.deferNudge(hook, nudge.recheckInMs)
        output = nudge.output
      }
    }
    if (output) {
      res
        .status(200)
        .set('Content-Type', AGENT_HOOK_OUTPUT_CONTENT_TYPE)
        .send(JSON.stringify(output))
      return
    }
    res.json({ ok: true })
  })
}
