import type { SlayzoneDb } from '@slayzone/platform'

/**
 * "Controlled by" (docs/plans/spaces-and-views.md, phase 4): a task may be controlled by
 * another task — its orchestrator — and may control tasks itself. SlayZone stores the
 * link (`task_controls`, v233), refuses loops, and shows it; what an orchestrator does
 * with the tasks it controls is in its instructions.
 */

export interface TaskControl {
  taskId: string
  controllerId: string
}

export class ControlError extends Error {
  constructor(
    readonly status: 400 | 404 | 409,
    message: string
  ) {
    super(message)
    this.name = 'ControlError'
  }
}

/** Every link between live tasks. */
export async function listControls(db: SlayzoneDb): Promise<TaskControl[]> {
  return db.all<TaskControl>(
    `SELECT c.task_id AS taskId, c.controller_id AS controllerId
       FROM task_controls c
       JOIN tasks t ON t.id = c.task_id AND t.deleted_at IS NULL
       JOIN tasks o ON o.id = c.controller_id AND o.deleted_at IS NULL`
  )
}

export async function controllerOf(db: SlayzoneDb, taskId: string): Promise<string | null> {
  const row = await db.get<{ controller_id: string }>(
    'SELECT controller_id FROM task_controls WHERE task_id = ?',
    [taskId]
  )
  return row?.controller_id ?? null
}

/** The tasks `controllerId` controls directly. */
export async function controlledBy(db: SlayzoneDb, controllerId: string): Promise<string[]> {
  const rows = await db.all<{ task_id: string }>(
    'SELECT task_id FROM task_controls WHERE controller_id = ? ORDER BY created_at',
    [controllerId]
  )
  return rows.map((r) => r.task_id)
}

/**
 * Set (or clear, `controllerId` null) who controls `taskId`. Refuses a missing task and
 * a loop: the new controller may not be the task or anything it controls, however deep.
 */
export async function setController(
  db: SlayzoneDb,
  taskId: string,
  controllerId: string | null
): Promise<TaskControl | null> {
  const task = await db.get<{ id: string }>(
    'SELECT id FROM tasks WHERE id = ? AND deleted_at IS NULL',
    [taskId]
  )
  if (!task) throw new ControlError(404, 'No such task')
  if (controllerId === null) {
    await db.run('DELETE FROM task_controls WHERE task_id = ?', [taskId])
    return null
  }
  if (controllerId === taskId) throw new ControlError(409, 'A task cannot control itself')
  const controller = await db.get<{ id: string }>(
    'SELECT id FROM tasks WHERE id = ? AND deleted_at IS NULL',
    [controllerId]
  )
  if (!controller) throw new ControlError(404, 'No such controlling task')
  // Walk up from the new controller: reaching the task would close a loop.
  const loop = await db.get<{ id: string }>(
    `WITH RECURSIVE up(id) AS (
       SELECT ?
       UNION SELECT c.controller_id FROM task_controls c JOIN up ON c.task_id = up.id
     )
     SELECT id FROM up WHERE id = ?`,
    [controllerId, taskId]
  )
  if (loop) throw new ControlError(409, 'That would be a loop: the task already controls it')
  await db.run(
    `INSERT INTO task_controls (task_id, controller_id) VALUES (?, ?)
     ON CONFLICT(task_id) DO UPDATE SET controller_id = excluded.controller_id`,
    [taskId, controllerId]
  )
  return { taskId, controllerId }
}

/** A main agent of a controlled task that settled (`controlledSettles`). */
export interface ControlledSettle {
  taskId: string
  taskTitle: string
  /** `idle`: its turn ended; `error`: the turn failed; `dead`: the agent exited mid-turn. */
  state: 'idle' | 'error' | 'dead'
  /** When (ISO, this hub's clock): the settled span's start, or the exit. */
  at: string
}

/**
 * What an orchestrator waits for (`slay agent wait --controlled`): the main agents of
 * the tasks `controllerId` controls that settled after `since`, read from the agent
 * state history (`task_agent_states`, written by the hub on every transition), so a
 * turn that ended between two waits is still found by the next one. A main tab's span
 * of `idle` / `error` that began after `since` is a settle; a working span that ended
 * after `since` with nothing after it is an exit (`dead`; a hub restart ends open
 * spans the same way, so the caller confirms an exit against the live agent). The
 * latest per task, oldest first.
 */
export async function controlledSettles(
  db: SlayzoneDb,
  controllerId: string,
  since: string
): Promise<ControlledSettle[]> {
  const rows = await db.all<{ task_id: string; title: string; state: string; at: string }>(
    `WITH ev AS (
       SELECT s.task_id, t.title, s.state, s.started_at AS at, s.id
         FROM task_controls c
         JOIN tasks t ON t.id = c.task_id AND t.deleted_at IS NULL
         JOIN task_agent_states s ON s.task_id = c.task_id AND s.tab_id = c.task_id
        WHERE c.controller_id = ? AND s.started_at > ? AND s.state IN ('idle', 'error')
       UNION ALL
       SELECT s.task_id, t.title, 'dead', s.ended_at, s.id
         FROM task_controls c
         JOIN tasks t ON t.id = c.task_id AND t.deleted_at IS NULL
         JOIN task_agent_states s ON s.task_id = c.task_id AND s.tab_id = c.task_id
        WHERE c.controller_id = ? AND s.ended_at > ? AND s.state NOT IN ('idle', 'error')
          AND NOT EXISTS (
            SELECT 1 FROM task_agent_states n
             WHERE n.task_id = s.task_id AND n.tab_id = s.tab_id AND n.id <> s.id
               AND n.started_at >= s.ended_at
          )
     ), ranked AS (
       SELECT ev.*, ROW_NUMBER() OVER (PARTITION BY task_id ORDER BY at DESC, id DESC) AS n
         FROM ev
     )
     SELECT task_id, title, state, at FROM ranked WHERE n = 1 ORDER BY at, id`,
    [controllerId, since, controllerId, since]
  )
  return rows.map((r) => ({
    taskId: r.task_id,
    taskTitle: r.title,
    state: r.state as ControlledSettle['state'],
    at: r.at
  }))
}
