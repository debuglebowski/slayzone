import type { SlayzoneDb } from '@slayzone/platform'
import { reportsOnlyRealTurns, type TerminalState } from '@slayzone/terminal-contracts'
import { parseColumnsConfig } from '@slayzone/projects-contracts'
import {
  agentGroup,
  heldScope,
  OUT_OF_NEEDS_YOU,
  statusStage,
  type AgentGroupFacts,
  type NeedsYouScope,
  type TaskStage
} from '@slayzone/task-contracts'
import type { BlockerEdge } from './agent-facts.js'
import { needsYouScopeOf } from './needs-you-scopes.js'
import { updateTask } from './ops/shared.js'

/**
 * Maintains a task's `needs_attention` (the UNREAD dot) in response to agent state and
 * blocker transitions. It does not decide the agent group — `agentGroup`
 * (`@slayzone/task-contracts`) does, from the main agent's state, the blockers, the
 * stage (done or open) and what the Needs you rules say of the task (`needsYouScopeOf`:
 * its owner's rules; snoozed and blocked tasks held, `heldScope`).
 *
 * THE RULE: every task that enters Needs you is marked unread. A stop of the main
 * agent or a blocker appearing that moves the task into Needs you sets the flag
 * (`entersNeedsYou`, by the shared `agentGroup`). One exception: a new task nobody
 * touched yet (`untouched`) has nothing to read. A comeback is no entry: a restart,
 * resume or respawn re-announcing a wait the task already had (a transition out of
 * dead / starting / hibernated, a blocker before the session was seen live) never
 * marks it again. Nor is a settle: a stop that ends no REAL TURN (below) — the
 * agent starting up at its prompt leaves the task where it stood before its agent
 * started (In progress with no agent already needs you), unmarked.
 *
 * A REAL TURN: the session has had user input, or its agent reports only real turns
 * (`reportsOnlyRealTurns`: claude, whose states come from its hooks / stream — a turn
 * it starts by itself, e.g. woken by a finished background job, and one after an app
 * restart count). Every other agent needs the user-input mark: without it a
 * `running → idle` may be the spawn/banner settle on auto-respawn (opening a task
 * with no live PTY auto-spawns one), not a turn.
 *
 * Unread besides (`needs_attention`, any session of the task):
 * - `running | background → idle | error` in a real turn: set the flag (the agent
 *   finished a turn), whatever the group.
 * - `* → running`: clear the flag (work resumed; transient idle blip should
 *   not leave a stale amber indicator behind).
 * - Renderer also clears it on opening the task, and on a rise while the task is the
 *   active tab (unless the user marked it unread). Reading never takes a task out of
 *   Needs you; the rules (and moving the task, snoozing, blocking it) do.
 *
 * `background` (main agent done, background subagents still working) counts as a
 * WORKING origin but is NOT a clearing destination:
 *   - Setting: a turn that ends while helpers run goes `running → background →
 *     idle`, so the final `→ idle` is the moment it truly settled. Without
 *     `background` in the origin set that turn would earn no amber cue at all.
 *   - Clearing: only the MAIN agent resuming (`→ running`) means "you no longer
 *     need to look at this". Background helper work must never erase the cue.
 *
 * Untouched (MAIN session only — `taskId` or `taskId:taskId`): the first real turn — its
 * start or its end — clears it, for good. A turn's running edge can come before its
 * input mark (a chat's first message: the CLI's own turn-started beats the outbox's), so
 * the end is where a user turn is sure to be seen.
 *
 * Snooze (MAIN session only): a message reaching the task's agent ends it, whoever sent
 * it (the user, another agent, an automation, the hub) — a real turn's start or, as
 * above, its end clears `snoozed_until`. Working, the task shows as running; its turn
 * ending puts it in Needs you, as the rules say (unread: the wake, `snooze.ts` in
 * @slayzone/task-contracts). A block stays: what it waits on is not the agent.
 *
 * Turn time estimates (MAIN session only): `* → running` in a real turn moves the next
 * turn's (`next_turn_time_estimate_minutes`, said for the wait now over) to the current
 * turn's: `current_turn_time_estimate_at` = now + those minutes (Slay Mode's "Next one
 * likely back in"). The main agent's turn ending clears `current_turn_time_estimate_at`
 * (only subagents left, `→ background`, keeps it).
 *
 * Returns true if either value changed, false otherwise.
 */
export interface AttentionGate {
  /** The session has had real user input (`hasSessionUserInput`). */
  hasUserInput: boolean
  /** The session's agent mode (`getSessionMode`); null/absent: unknown. */
  mode?: string | null
}

export async function handleAttentionTransition(
  db: SlayzoneDb,
  sessionId: string,
  newState: TerminalState,
  oldState: TerminalState,
  gate: AttentionGate,
  /** Any session of the task is blocked on the user (`AgentFacts.blocked`). */
  blocked = false
): Promise<boolean> {
  const realTurn = gate.hasUserInput || reportsOnlyRealTurns(gate.mode)
  const [taskId, tabId] = sessionId.split(':')
  if (!taskId) return false
  const row = await readAttentionRow(db, taskId)
  if (!row) return false
  const isMain = (tabId ?? taskId) === (row.main_agent_tab_id ?? taskId)

  if (newState === 'running') {
    const clearUnread = !!row.needs_attention
    const clearUntouched = isMain && realTurn && !!row.untouched
    const clearSnooze = isMain && realTurn && !!row.snoozed_until
    // The wait its next turn estimate was said for is over: that turn starts now.
    const nextTurn = isMain && realTurn ? row.next_turn_time_estimate_minutes : null
    if (!clearUnread && !clearUntouched && !clearSnooze && nextTurn == null) return false
    await updateTask(db, {
      id: taskId,
      // Working: not unread (a wake would mark it; its turn's end does).
      ...(clearUnread || clearSnooze ? { needsAttention: false } : {}),
      ...(clearSnooze ? { snoozedUntil: null } : {}),
      ...(clearUntouched ? { untouched: false } : {}),
      ...(nextTurn != null
        ? {
            nextTurnTimeEstimateMinutes: null,
            currentTurnTimeEstimateAt: Date.now() + nextTurn * 60_000
          }
        : {})
    })
    return true
  }

  // Only a working agent settling counts: a comeback (out of dead, starting,
  // hibernated, …) never marks.
  const working = oldState === 'running' || oldState === 'background'
  if (!working) return false
  // The turn ended (only subagents left is not the end yet: `→ background`).
  const turnEnded = newState === 'idle' || newState === 'error'
  const clearUntouched = isMain && realTurn && turnEnded && !!row.untouched
  // A turn whose running edge came before its input mark: its end clears the snooze.
  const clearSnooze = isMain && realTurn && turnEnded && !!row.snoozed_until
  // The turn its time estimate was for is over.
  const clearCurrentTurnEstimate = isMain && turnEnded && row.current_turn_time_estimate_at != null
  const untouched = !!row.untouched && !clearUntouched
  const stage = stageOf(row)
  let entered = false
  // A settle (no real turn: its agent starting up, a respawn) is no entry: the task
  // stands in Needs you after it as it did before its agent started.
  if (isMain && !untouched && realTurn) {
    // The task as it stands after this write: a turn ending clears its snooze.
    const scope = await scopeOf(db, taskId, clearSnooze ? { ...row, snoozed_until: null } : row)
    entered = entersNeedsYou(
      { mainState: oldState, blocked, scope, stage },
      { mainState: newState, blocked, scope, stage }
    )
  }
  // Unread: the task entered Needs you (the rule), or any agent of it ended a real turn.
  const setUnread = !row.needs_attention && (entered || (turnEnded && realTurn))
  if (!setUnread && !clearUntouched && !clearSnooze && !clearCurrentTurnEstimate) return false

  await updateTask(db, {
    id: taskId,
    // Woken (`updateTask`): unread. Already unread keeps its stamp.
    ...(setUnread || clearSnooze ? { needsAttention: true } : {}),
    ...(clearSnooze ? { snoozedUntil: null } : {}),
    ...(clearUntouched ? { untouched: false } : {}),
    ...(clearCurrentTurnEstimate ? { currentTurnTimeEstimateAt: null } : {})
  })
  return true
}

/**
 * A blocker appeared or went (`AgentFacts.noteWaiting`): a task it brings into Needs
 * you is marked unread. A comeback's blocker (`live: false` — a restart, resume or
 * respawn re-announcing the one it had) is not new: no mark. A new task nobody touched
 * yet has nothing to read where it stands: a blocker on it is news, so it counts as an
 * entry. True if it marked.
 */
export async function handleBlockerTransition(
  db: SlayzoneDb,
  edge: BlockerEdge,
  mainStateFor?: (taskId: string, tabId: string) => TerminalState | undefined
): Promise<boolean> {
  if (!edge.live || edge.before || !edge.after) return false
  const row = await readAttentionRow(db, edge.taskId)
  if (!row || row.needs_attention) return false
  const stage = stageOf(row)
  const mainState = mainStateFor
    ? mainStateFor(edge.taskId, row.main_agent_tab_id ?? edge.taskId)
    : edge.mainState
  const scope = await scopeOf(db, edge.taskId, row)
  const wasIn =
    !row.untouched && agentGroup({ mainState, blocked: false, scope, stage }) === 'needs-you'
  const isIn = agentGroup({ mainState, blocked: true, scope, stage }) === 'needs-you'
  if (wasIn || !isIn) return false
  await updateTask(db, { id: edge.taskId, needsAttention: true })
  return true
}

/** The task moves into Needs you from another group (`agentGroup`, the shared rule). */
function entersNeedsYou(before: AgentGroupFacts, after: AgentGroupFacts): boolean {
  return agentGroup(before) !== 'needs-you' && agentGroup(after) === 'needs-you'
}

/** What the rules say of the task, held while it is snoozed or blocked (`heldScope`). */
async function scopeOf(db: SlayzoneDb, taskId: string, row: AttentionRow): Promise<NeedsYouScope> {
  const scope = (await needsYouScopeOf(db, taskId)) ?? OUT_OF_NEEDS_YOU
  return heldScope(
    {
      snoozed_until: row.snoozed_until,
      is_blocked: !!row.is_blocked,
      blocked_now: !!row.blocked_now
    },
    scope
  )
}

interface AttentionRow {
  main_agent_tab_id: string | null
  needs_attention: number
  untouched: number
  is_blocked: number
  blocked_now: number
  snoozed_until: string | null
  next_turn_time_estimate_minutes: number | null
  current_turn_time_estimate_at: number | null
  status: string
  columns_config: string | null
}

async function readAttentionRow(db: SlayzoneDb, taskId: string): Promise<AttentionRow | undefined> {
  return (await db
    .prepare(
      `SELECT t.main_agent_tab_id, t.needs_attention, t.untouched, t.is_blocked, t.blocked_now, t.snoozed_until, t.next_turn_time_estimate_minutes, t.current_turn_time_estimate_at, t.status,
              p.columns_config
       FROM tasks t LEFT JOIN projects p ON p.id = t.project_id WHERE t.id = ?`
    )
    .get(taskId)) as AttentionRow | undefined
}

/**
 * Where a task row's status puts it (`taskStage`): done (a terminal column of its
 * project), in triage, or open.
 */
export function taskStageOfRow(row: { status: string; columns_config: string | null }): TaskStage {
  return statusStage(row.status, parseColumnsConfig(row.columns_config))
}

const stageOf = (row: AttentionRow): TaskStage => taskStageOfRow(row)
