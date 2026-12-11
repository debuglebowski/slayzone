/**
 * The rules of a client's terminal-state view, as plain functions: which state each
 * agent session is in, given the hub's pushes (`pty.onStateChange` / `onExit` /
 * `onBackgroundJobs` / `onWaitingOn` / `onHibernated`) and its snapshots (`pty.sessionList` + the
 * persisted hibernated set). Each takes the current state and an event and returns
 * a PATCH (the changed fields only; `{}` = nothing changed), never mutating its input.
 *
 * DOM-free (`@slayzone/terminal/terminal-state`): desktop's zustand store
 * (`useTerminalStateStore`) applies these patches with `set`, the phone's agent list
 * with React state — one set of rules for both. The clock is a parameter (`now`), so
 * the rules are deterministic.
 */
import {
  backgroundWorkOf,
  isBackgroundWorkEmpty,
  isSessionBlocked,
  sameBackgroundWork,
  sessionBlocker,
  type AgentWaitingOn,
  type BackgroundServer,
  type BackgroundWork,
  type SessionWaiting,
  type TerminalState
} from '@slayzone/terminal-contracts'
import { taskIdFromSessionId } from './session-id'

/** A session as `pty.sessionList` reports it. */
export interface SessionInfoLite {
  sessionId: string
  state: TerminalState
  /** Claude background jobs still running; absent = none. */
  backgroundJobs?: number
  /** Those jobs listening on TCP (dev servers); absent = none. */
  backgroundServers?: readonly BackgroundServer[]
  /** Of the jobs, the Monitors; absent = none (or a hub too old to say). */
  backgroundMonitors?: number
  /** Background subagents still working; absent = none (or a hub too old to say). */
  backgroundSubagents?: number
  /** What the agent waits on the user for; absent = nothing. */
  waitingOn?: AgentWaitingOn
  /** Blocked on the user per the lifecycle hook; absent = not. */
  awaitingUser?: boolean
}

export interface TerminalStateData {
  /** sessionId -> state. Immutable updates only (selectors compare by `===`). */
  byId: Record<string, TerminalState>
  /** sessionIds the idle-close feature hibernated — the PTY is dead but the state
   *  shows 'hibernated' (💤) until reopen. Swallows the kill's 'dead'; skipped by
   *  reconcile. */
  hibernated: Record<string, true>
  /** sessionId -> time of the last push applied to it. Lets `reconcile` tell a
   *  fresher push apart from a `sessionList` snapshot dispatched before it landed. */
  lastPushedAt: Record<string, number>
  /** sessionId -> what runs beside the main loop (`BackgroundWork`: background jobs —
   *  dev servers and Monitors among them — and background subagents). Absent = none.
   *  A separate fact from `byId`: the row's background marker, not the dot. */
  workById: Record<string, BackgroundWork>
  /** sessionId -> what the session waits on the user for (`waitingOn` +
   *  `awaitingUser`, `pty.onWaitingOn`). Absent = nothing. A separate fact from
   *  `byId`; the agent group reads it as a blocker (`isSessionBlocked`). */
  waitingById: Record<string, SessionWaiting>
  /** sessionId -> when this client saw the session enter its current `byId` state
   *  (a push's time). Absent = unknown: hydrated, or a change adopted from a snapshot
   *  (the drift happened some time before). What "working for 1m 12s" reads. */
  sinceById: Record<string, number>
  /** sessionId -> a turn assumed started (`assumeTurnStarted`): a message sent from
   *  here, shown `running` until the agent reports the turn itself. Absent = none. */
  assumedById: Record<string, AssumedTurn>
}

/**
 * A turn this client assumed started (a message sent) before its agent said so: the
 * session reads `running` meanwhile. `prev`: the state before (undefined: none
 * known); `held`: the latest real state pushed since, not shown (an `idle` sent
 * before the message landed, a `starting` on the way to the turn); `until`: when the
 * assumption lapses without the agent's own `running`.
 */
export interface AssumedTurn {
  prev: TerminalState | undefined
  held?: TerminalState
  until: number
}

/**
 * How long a sent message's turn is assumed without the agent's own `running`: a
 * paused agent spawning, the workspace baseline and the write fit well inside.
 */
export const ASSUMED_TURN_MS = 15_000

/** Pushed while a turn is assumed: held back, not shown (see `AssumedTurn.held`). */
const HELD_STATES: ReadonlySet<TerminalState> = new Set(['idle', 'starting', 'background'])

export type TerminalStatePatch = Partial<TerminalStateData>

export const EMPTY_TERMINAL_STATE: TerminalStateData = {
  byId: {},
  hibernated: {},
  lastPushedAt: {},
  workById: {},
  waitingById: {},
  sinceById: {},
  assumedById: {}
}

// `background` (main agent done, its background subagents still working) is as
// alive as `running` — it must count for "active" AND be eligible for the
// reconcile Pass-2 sweep, or a background session that dropped its exit event
// would never converge to 'dead'.
export const ALIVE_STATES: ReadonlySet<TerminalState> = new Set(['running', 'background', 'idle'])

/** A session's state; one never heard of reads as 'starting'. */
export function sessionStateOf(s: TerminalStateData, sessionId: string): TerminalState {
  return s.byId[sessionId] ?? 'starting'
}

/** pty:state-change → adopt newState (swallow the kill's 'dead' while hibernated). */
export function applyStateChange(
  s: TerminalStateData,
  sessionId: string,
  newState: TerminalState,
  now: number
): TerminalStatePatch {
  const lastPushedAt = { ...s.lastPushedAt, [sessionId]: now }
  const assumed = s.assumedById[sessionId]
  if (assumed) {
    // A paused agent woken by the message: its kill's late 'dead' changes nothing.
    if (newState === 'dead' && s.hibernated[sessionId]) return { lastPushedAt }
    if (HELD_STATES.has(newState)) {
      const { [sessionId]: _h, ...hibernated } = s.hibernated
      return {
        assumedById: { ...s.assumedById, [sessionId]: { ...assumed, held: newState } },
        ...(s.hibernated[sessionId] ? { hibernated } : {}),
        lastPushedAt
      }
    }
    // The agent's own running confirms the turn; an error or a death ends it.
    const { [sessionId]: _a, ...assumedById } = s.assumedById
    const rest = applyStateChange({ ...s, assumedById }, sessionId, newState, now)
    return { assumedById, ...rest }
  }
  if (s.hibernated[sessionId]) {
    // The kill's own 'dead' must not clear 💤; any other transition means
    // a real reopen/respawn — drop the marker and flow through.
    if (newState === 'dead') return { lastPushedAt }
    const { [sessionId]: _omit, ...hibernated } = s.hibernated
    return {
      hibernated,
      byId: { ...s.byId, [sessionId]: newState },
      sinceById: { ...s.sinceById, [sessionId]: now },
      lastPushedAt
    }
  }
  if (s.byId[sessionId] === newState) return { lastPushedAt }
  return {
    byId: { ...s.byId, [sessionId]: newState },
    sinceById: { ...s.sinceById, [sessionId]: now },
    lastPushedAt
  }
}

/** pty:exit → 'dead' (preserve 'hibernated'). */
export function applyExit(
  s: TerminalStateData,
  sessionId: string,
  now: number
): TerminalStatePatch {
  const lastPushedAt = { ...s.lastPushedAt, [sessionId]: now }
  // A dead pty took its background work and pending questions with it.
  const { [sessionId]: _j, ...workById } = s.workById
  const { [sessionId]: _w, ...waitingById } = s.waitingById
  const jobs = {
    ...(sessionId in s.workById ? { workById } : {}),
    ...(sessionId in s.waitingById ? { waitingById } : {})
  }
  if (s.assumedById[sessionId]) {
    const { [sessionId]: _a, ...assumedById } = s.assumedById
    return { assumedById, ...applyExit({ ...s, assumedById }, sessionId, now) }
  }
  if (s.hibernated[sessionId]) return { lastPushedAt, ...jobs } // keep 'hibernated', not 'dead'
  if (s.byId[sessionId] === 'dead') return { lastPushedAt, ...jobs }
  return {
    byId: { ...s.byId, [sessionId]: 'dead' },
    sinceById: { ...s.sinceById, [sessionId]: now },
    lastPushedAt,
    ...jobs
  }
}

/** pty:background-jobs → adopt the session's background work (nothing: no entry). */
export function applyBackgroundJobs(
  s: TerminalStateData,
  sessionId: string,
  work: BackgroundWork,
  now: number
): TerminalStatePatch {
  const lastPushedAt = { ...s.lastPushedAt, [sessionId]: now }
  if (sameBackgroundWork(s.workById[sessionId], work)) return { lastPushedAt }
  if (!isBackgroundWorkEmpty(work))
    return {
      workById: { ...s.workById, [sessionId]: work },
      lastPushedAt
    }
  const { [sessionId]: _j, ...workById } = s.workById
  return { workById, lastPushedAt }
}

/** A session-list entry's background work. */
function listedWork(x: SessionInfoLite): BackgroundWork {
  return backgroundWorkOf({
    count: x.backgroundJobs ?? 0,
    servers: x.backgroundServers,
    monitors: x.backgroundMonitors,
    subagents: x.backgroundSubagents
  })
}

/** The pair as stored: only what is pending; null = nothing (no entry). */
function normalizeWaiting(w: SessionWaiting | undefined): SessionWaiting | null {
  if (!w) return null
  const out: SessionWaiting = {
    ...(w.waitingOn ? { waitingOn: w.waitingOn } : {}),
    ...(w.awaitingUser ? { awaitingUser: true } : {})
  }
  return out.waitingOn || out.awaitingUser ? out : null
}

const sameWaiting = (a: SessionWaiting | null | undefined, b: SessionWaiting | null): boolean =>
  JSON.stringify(a ?? null) === JSON.stringify(b)

/** pty:waiting-on → adopt the pair (each push is the full current value). */
export function applyWaiting(
  s: TerminalStateData,
  sessionId: string,
  waiting: SessionWaiting,
  now: number
): TerminalStatePatch {
  const lastPushedAt = { ...s.lastPushedAt, [sessionId]: now }
  const next = normalizeWaiting(waiting)
  if (sameWaiting(s.waitingById[sessionId], next)) return { lastPushedAt }
  if (next) return { waitingById: { ...s.waitingById, [sessionId]: next }, lastPushedAt }
  const { [sessionId]: _w, ...waitingById } = s.waitingById
  return { waitingById, lastPushedAt }
}

/** Pure: sorted, deduped task ids with a session blocked on the user (any tab). */
export function blockedTaskIds(waitingById: Readonly<Record<string, SessionWaiting>>): string[] {
  const seen = new Set<string>()
  for (const sid in waitingById)
    if (isSessionBlocked(waitingById[sid])) seen.add(taskIdFromSessionId(sid))
  return [...seen].sort()
}

/**
 * Pure: what blocks each task's sessions on the user, as `taskId:kind` pairs sorted by
 * task id (`sessionBlocker`); a question on any of its sessions beats a permission.
 */
export function taskBlockers(waitingById: Readonly<Record<string, SessionWaiting>>): string[] {
  const kinds = new Map<string, 'question' | 'permission'>()
  for (const sid in waitingById) {
    const kind = sessionBlocker(waitingById[sid])
    if (!kind) continue
    const tid = taskIdFromSessionId(sid)
    if (kinds.get(tid) !== 'question') kinds.set(tid, kind)
  }
  return [...kinds].sort(([a], [b]) => a.localeCompare(b)).map(([t, k]) => `${t}:${k}`)
}

/** pty:hibernated → 'hibernated'. */
export function applyHibernated(
  s: TerminalStateData,
  sessionId: string,
  now: number
): TerminalStatePatch {
  const { [sessionId]: _a, ...assumedById } = s.assumedById
  return {
    ...(s.assumedById[sessionId] ? { assumedById } : {}),
    hibernated: { ...s.hibernated, [sessionId]: true },
    byId: { ...s.byId, [sessionId]: 'hibernated' },
    ...(s.byId[sessionId] === 'hibernated'
      ? {}
      : { sinceById: { ...s.sinceById, [sessionId]: now } }),
    lastPushedAt: { ...s.lastPushedAt, [sessionId]: now }
  }
}

/** Forget a session entirely (its task's terminal state was reset). */
export function clearSession(s: TerminalStateData, sessionId: string): TerminalStatePatch {
  const { [sessionId]: _b, ...byId } = s.byId
  const { [sessionId]: _h, ...hibernated } = s.hibernated
  const { [sessionId]: _p, ...lastPushedAt } = s.lastPushedAt
  const { [sessionId]: _j, ...workById } = s.workById
  const { [sessionId]: _w, ...waitingById } = s.waitingById
  const { [sessionId]: _s, ...sinceById } = s.sinceById
  const { [sessionId]: _a, ...assumedById } = s.assumedById
  return { byId, hibernated, lastPushedAt, workById, waitingById, sinceById, assumedById }
}

/**
 * A message was sent to the session's agent: read it as working now, not once the
 * agent reports its turn (that report trails the send — the message is written to the
 * agent after its workspace baseline, and the state travels back through the hub).
 * Until the agent's own `running`, other pushes are held back (`AssumedTurn.held`);
 * an error, exit or pause ends it, and so do a failed send (`dropAssumedTurn`) and
 * no turn in time (`expireAssumedTurns`). Nothing to assume while it already runs, or
 * while it waits on the user (the message waits behind the question).
 */
export function assumeTurnStarted(
  s: TerminalStateData,
  sessionId: string,
  now: number,
  ttlMs: number = ASSUMED_TURN_MS
): TerminalStatePatch {
  const cur = s.byId[sessionId]
  const assumed = s.assumedById[sessionId]
  if (!assumed && cur === 'running') return {}
  if (isSessionBlocked(s.waitingById[sessionId])) return {}
  return {
    byId: { ...s.byId, [sessionId]: 'running' },
    ...(assumed ? {} : { sinceById: { ...s.sinceById, [sessionId]: now } }),
    assumedById: {
      ...s.assumedById,
      [sessionId]: assumed ? { ...assumed, until: now + ttlMs } : { prev: cur, until: now + ttlMs }
    }
  }
}

/** The assumed turn did not happen: back to the latest real state (`held`, else `prev`). */
export function dropAssumedTurn(s: TerminalStateData, sessionId: string): TerminalStatePatch {
  const assumed = s.assumedById[sessionId]
  if (!assumed) return {}
  const { [sessionId]: _a, ...assumedById } = s.assumedById
  const { [sessionId]: _s, ...sinceById } = s.sinceById
  const { [sessionId]: _b, ...byId } = s.byId
  const real = assumed.held ?? assumed.prev
  return {
    assumedById,
    sinceById,
    byId: real === undefined ? byId : { ...byId, [sessionId]: real }
  }
}

/** Every assumed turn whose time ran out by `now` without the agent's own `running`. */
export function expireAssumedTurns(s: TerminalStateData, now: number): TerminalStatePatch {
  let next = s
  for (const sid in s.assumedById)
    if (s.assumedById[sid].until <= now) next = { ...next, ...dropAssumedTurn(next, sid) }
  return next === s
    ? {}
    : { byId: next.byId, sinceById: next.sinceById, assumedById: next.assumedById }
}

/** Seed from the session list — fill-only, never overwrite a known value. */
export function hydrate(
  s: TerminalStateData,
  sessions: readonly SessionInfoLite[]
): TerminalStatePatch {
  const byId = { ...s.byId }
  const workById = { ...s.workById }
  const waitingById = { ...s.waitingById }
  let changed = false
  for (const entry of sessions) {
    const { sessionId, state, waitingOn, awaitingUser } = entry
    if (byId[sessionId] === undefined) {
      byId[sessionId] = state
      changed = true
    }
    const work = listedWork(entry)
    if (!isBackgroundWorkEmpty(work) && workById[sessionId] === undefined) {
      workById[sessionId] = work
      changed = true
    }
    const waiting = normalizeWaiting({ waitingOn, awaitingUser })
    if (waiting && waitingById[sessionId] === undefined) {
      waitingById[sessionId] = waiting
      changed = true
    }
  }
  return changed ? { byId, workById, waitingById } : {}
}

/**
 * Self-heal: converge to the authoritative session list.
 *
 * `hibernatedIds` (the persisted `terminal_tabs.agent_state = 'auto_stopped'` set) is
 * the authority for the 💤 state, which the live list can't carry (hibernating kills
 * the PTY → it vanishes from the list). Omit it to reconcile only liveness.
 *
 * `dispatchedAt` (taken before the `sessionList` fetch started) lets a session with
 * a push newer than the fetch keep its fresher value instead of being stomped by the
 * (now-stale) snapshot. Omit it for callers without a fetch-start time (the
 * freshness check is skipped).
 *
 * `complete: false`: the list lacks what a hub that did not answer holds, so a
 * session's absence says nothing — nothing is marked dead, no background work dropped;
 * the sessions it lists are still adopted.
 */
export function reconcile(
  s: TerminalStateData,
  sessions: readonly SessionInfoLite[],
  hibernatedIds?: readonly string[],
  dispatchedAt?: number,
  { complete = true }: { complete?: boolean } = {}
): TerminalStatePatch {
  // A push (state-change/exit) newer than the moment this reconcile's
  // fetch was dispatched carries information the fetch's snapshot
  // couldn't have seen — the snapshot is stale for that sid, so skip the
  // stomp instead of overwriting a fresher local value with a stale one
  // (was: fresh 'running' -> flickered to a stale 'idle' every 15s/focus
  // reconcile that happened to straddle a hook-driven transition).
  const isStale = (sid: string): boolean =>
    dispatchedAt !== undefined && (s.lastPushedAt[sid] ?? 0) > dispatchedAt
  const present = new Map(sessions.map((x) => [x.sessionId, x.state]))
  // `null` = caller passed no set → reconcile liveness only, preserving the
  // legacy local-marker behavior. A set (even empty) = DB is authoritative.
  const hibSet = hibernatedIds ? new Set(hibernatedIds) : null
  const byId = { ...s.byId }
  const hibernated = { ...s.hibernated }
  const assumedById = { ...s.assumedById }
  let changed = false

  // Pass 0 — adopt the DB hibernated set (authoritative). Wins over a stale
  // list entry (the killed PTY can linger ~100ms in session:list). A
  // genuine reopen clears the DB flag, so a sid still in the set is asleep.
  if (hibSet) {
    for (const sid of hibSet) {
      // A paused agent a message is waking: its flag clears once it runs again.
      if (assumedById[sid]) continue
      if (byId[sid] !== 'hibernated') {
        byId[sid] = 'hibernated'
        changed = true
      }
      if (!hibernated[sid]) {
        hibernated[sid] = true
        changed = true
      }
    }
  }

  // Pass 1 — adopt backend drift (dropped running->idle) + fill missing.
  // Never revive a locally-'dead' sid (a respawn re-creates via its own
  // IPC; avoids flicker on a list that raced ahead of a just-applied exit).
  // A hibernated sid (per DB authority, or locally when no set given) is
  // dead-on-backend by design — skip it so a stale list entry can't revive
  // it. When a set IS given and the sid dropped out of it but is alive in
  // the list, that's a cross-window reopen → clear the marker + flow through.
  for (const [sid, listState] of present) {
    // An assumed turn: the list confirms it (running) or is held back like a push.
    const assumed = assumedById[sid]
    if (assumed) {
      if (listState === 'running') {
        delete assumedById[sid]
        changed = true
      } else if (assumed.held !== listState) {
        assumedById[sid] = { ...assumed, held: listState }
        changed = true
      }
      continue
    }
    const lockedHibernated = hibSet ? hibSet.has(sid) : !!s.hibernated[sid]
    if (lockedHibernated) continue
    if (hibSet && hibernated[sid]) {
      delete hibernated[sid]
      changed = true
    }
    const cur = byId[sid]
    if (cur === undefined) {
      byId[sid] = listState
      changed = true
    } else if (cur !== listState && cur !== 'dead' && !isStale(sid)) {
      byId[sid] = listState
      changed = true
    }
  }

  // Pass 2 — a locally-alive sid absent from the list has exited (the
  // list excludes dead/ended/not-spawned), so a dropped pty:exit converges.
  // Skip hibernated: it's absent-but-asleep, not dead. (We never clear a
  // marker here — only positive alive evidence in Pass 1 clears it — so a
  // DB-write lag right after hibernate can't flicker 💤 off.)
  for (const sid of complete ? Object.keys(byId) : []) {
    if (hibernated[sid] || assumedById[sid]) continue
    if (ALIVE_STATES.has(byId[sid]) && !present.has(sid) && !isStale(sid)) {
      byId[sid] = 'dead'
      changed = true
    }
  }

  // Pass 3 — background work: the list is authoritative for every sid it
  // doesn't contradict a fresher push for (absent = none).
  const workById = { ...s.workById }
  const listedWorks = new Map(sessions.map((x) => [x.sessionId, listedWork(x)]))
  for (const sid of new Set([...(complete ? Object.keys(workById) : []), ...listedWorks.keys()])) {
    if (isStale(sid)) continue
    const want = listedWorks.get(sid)
    if (sameBackgroundWork(workById[sid], want)) continue
    if (want && !isBackgroundWorkEmpty(want)) workById[sid] = want
    else delete workById[sid]
    changed = true
  }

  // Pass 4 — what sessions wait on the user for: same authority as the job counts.
  const waitingById = { ...s.waitingById }
  const listedWaiting = new Map(
    sessions.map((x) => [
      x.sessionId,
      normalizeWaiting({ waitingOn: x.waitingOn, awaitingUser: x.awaitingUser })
    ])
  )
  for (const sid of new Set([
    ...(complete ? Object.keys(waitingById) : []),
    ...listedWaiting.keys()
  ])) {
    if (isStale(sid)) continue
    const want = listedWaiting.get(sid) ?? null
    if (sameWaiting(waitingById[sid], want)) continue
    if (want) waitingById[sid] = want
    else delete waitingById[sid]
    changed = true
  }

  // A state adopted from the snapshot began at some unknown time before it.
  let sinceById = s.sinceById
  for (const sid in byId) {
    if (byId[sid] === s.byId[sid] || !(sid in sinceById)) continue
    if (sinceById === s.sinceById) sinceById = { ...s.sinceById }
    delete sinceById[sid]
  }

  return changed
    ? {
        byId,
        hibernated,
        workById,
        waitingById,
        assumedById,
        ...(sinceById === s.sinceById ? {} : { sinceById })
      }
    : {}
}
