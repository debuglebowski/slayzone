import type { SlayzoneDb } from '@slayzone/platform'

/**
 * Agent state history (`task_agent_states`, migration v234): each state an agent tab
 * held — `running`, `idle`, `background`, … — from when it began until it ended (null:
 * it still holds it). The hub writes one change per transition of its state machine
 * (`recordAgentState`), so a Timeline can show when each task's agent ran over the past
 * days, where the live board only knows the state right now.
 *
 * A row's span ends when the next state begins, when the agent exits (`dead`: no new
 * row), or when the hub restarts (`closeOpenAgentStates`: a restarted hub knows nothing
 * of what its last run saw; adopted agents start fresh rows with their next change).
 * Rows that ended over {@link AGENT_STATE_RETENTION_DAYS} days ago are pruned off the
 * hot path (`pruneAgentStates`, at boot and daily).
 *
 * The history moves with its task to another hub (`TASK_MOVE_TABLES`); a copy starts
 * without it (its agent never ran), like its sessions.
 */

/** Days a finished span is kept. The Timeline shows at most 7. */
export const AGENT_STATE_RETENTION_DAYS = 30

/** States a session can hold that are kept as spans; `dead` only ends the open one. */
const NOT_A_SPAN = new Set(['dead', 'hibernated'])

/** `<taskId>:<tabId>` (or a bare `<taskId>`: its main tab, whose id is the task's). */
export function agentStateSessionParts(sessionId: string): { taskId: string; tabId: string } {
  const at = sessionId.indexOf(':')
  const taskId = at === -1 ? sessionId : sessionId.slice(0, at)
  const tabId = at === -1 ? sessionId : sessionId.slice(at + 1)
  return { taskId, tabId: tabId || taskId }
}

/**
 * One state change of the agent in `sessionId`: the tab's open span ends at `at` and,
 * unless the agent exited, a span of `state` begins. One transaction; a task that does
 * not exist (or was erased) records nothing.
 */
export async function recordAgentState(
  db: SlayzoneDb,
  sessionId: string,
  state: string,
  at: string = new Date().toISOString()
): Promise<void> {
  const { taskId, tabId } = agentStateSessionParts(sessionId)
  if (!taskId) return
  const ops = [
    {
      type: 'run' as const,
      sql: `UPDATE task_agent_states SET ended_at = ?
             WHERE task_id = ? AND tab_id = ? AND ended_at IS NULL`,
      params: [at, taskId, tabId]
    }
  ]
  if (!NOT_A_SPAN.has(state))
    ops.push({
      type: 'run' as const,
      sql: `INSERT INTO task_agent_states (id, task_id, tab_id, state, started_at)
            SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM tasks WHERE id = ?)`,
      params: [crypto.randomUUID(), taskId, tabId, state, at, taskId]
    })
  await db.batchTxn(ops)
}

/** Running, in the background or starting are one state to a row's time: working. */
const stateClass = (state: string): string =>
  state === 'background' || state === 'starting' ? 'running' : state

/**
 * `tasks.agent_state_at`: when the task's main agent entered its current state (epoch
 * ms `now`), stamped as `sessionId`, if it is the main tab, enters another one (running,
 * background and starting are one). Returns whether it stamped; the task's row changed.
 */
export async function stampAgentStateAt(
  db: SlayzoneDb,
  sessionId: string,
  newState: string,
  oldState: string,
  now: number
): Promise<boolean> {
  const { taskId, tabId } = agentStateSessionParts(sessionId)
  if (!taskId) return false
  if (stateClass(newState) === stateClass(oldState)) return false
  const res = await db.run(
    'UPDATE tasks SET agent_state_at = ? WHERE id = ? AND COALESCE(main_agent_tab_id, id) = ?',
    [now, taskId, tabId]
  )
  return res.changes > 0
}

/**
 * End every span still open that began before `at`: at hub boot, what the previous run
 * knew of live agents is over (spans begun after `at` are this run's own).
 */
export async function closeOpenAgentStates(db: SlayzoneDb, at: string): Promise<number> {
  const res = await db.run(
    'UPDATE task_agent_states SET ended_at = ? WHERE ended_at IS NULL AND started_at < ?',
    [at, at]
  )
  return res.changes
}

/** Drop spans that ended more than `days` days before `now`. Returns how many. */
export async function pruneAgentStates(
  db: SlayzoneDb,
  now: number = Date.now(),
  days: number = AGENT_STATE_RETENTION_DAYS
): Promise<number> {
  const cutoff = new Date(now - days * 86_400_000).toISOString()
  const res = await db.run(
    'DELETE FROM task_agent_states WHERE ended_at IS NOT NULL AND ended_at < ?',
    [cutoff]
  )
  return res.changes
}

/** One span, as the Timeline reads it. */
export interface AgentStateRow {
  taskId: string
  tabId: string
  state: string
  startedAt: string
  endedAt: string | null
}

/** Spans of live tasks that overlap `since` → now, oldest first (the newest `limit`). */
export async function listAgentStates(
  db: SlayzoneDb,
  opts: { since: string; projectId?: string | null; limit?: number }
): Promise<AgentStateRow[]> {
  const params: unknown[] = [opts.since]
  if (opts.projectId) params.push(opts.projectId)
  params.push(Math.min(Math.max(opts.limit ?? 20_000, 1), 50_000))
  const rows = await db.all<AgentStateRow>(
    `SELECT s.task_id AS taskId, s.tab_id AS tabId, s.state, s.started_at AS startedAt,
            s.ended_at AS endedAt
       FROM task_agent_states s JOIN tasks t ON t.id = s.task_id
      WHERE (s.ended_at IS NULL OR s.ended_at > ?)
        AND t.deleted_at IS NULL AND t.archived_at IS NULL
        ${opts.projectId ? 'AND t.project_id = ?' : ''}
      ORDER BY s.started_at DESC, s.id DESC
      LIMIT ?`,
    params
  )
  return rows.reverse()
}
