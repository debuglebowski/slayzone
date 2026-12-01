import type { SlayzoneDb } from '@slayzone/platform'
import type { TaskReport } from '@slayzone/task-contracts'
import { listReports } from './reports'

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

/**
 * What the tasks `controllerId` controls reported after `since` (oldest first): what an
 * orchestrator waits for (`slay report wait --controlled`).
 */
export async function reportsOfControlled(
  db: SlayzoneDb,
  controllerId: string,
  since: string | undefined
): Promise<(TaskReport & { taskTitle: string })[]> {
  const ids = await controlledBy(db, controllerId)
  const out: (TaskReport & { taskTitle: string })[] = []
  for (const id of ids) {
    const title = await db.get<{ title: string }>('SELECT title FROM tasks WHERE id = ?', [id])
    for (const r of await listReports(db, id, { since }))
      out.push({ ...r, taskTitle: title?.title ?? '' })
  }
  return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}
