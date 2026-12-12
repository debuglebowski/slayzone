import type { SlayzoneDb } from '@slayzone/platform'
import { assertPathSafeId } from '@slayzone/platform/safe-path'
import type { Task } from '@slayzone/task-contracts'
import { taskEvents } from '../events.js'
import { buildTaskArchivedEvents } from '../history.js'
import { cleanupTaskFull, notifyTaskPaths, parseTasks, type OpDeps } from './shared.js'
// Loads the TxnRegistry augmentation that types this file's `db.namedTxn` calls.
import type {} from '../task-txns.js'

export interface ArchiveTasksDeps extends OpDeps {
  /** Closes the task's tab in every window of the hub. Absent: no window to close it in. */
  closeTaskTab?: (taskId: string) => void
}

/**
 * Archiving tasks — the one path every archive takes (single, bulk, a board column, the
 * CLI, MCP, an integration whose issue is gone): each task and its unarchived subtasks
 * leave the board, their agents and processes stop and their checkouts go
 * (`cleanupTaskFull`, artifacts kept), their tabs close, and each is recorded and
 * announced (`task:archived`, integration push). Returns the requested tasks as written.
 */
export async function archiveTasksOp(
  db: SlayzoneDb,
  input: { ids: string[] },
  deps: ArchiveTasksDeps
): Promise<Task[]> {
  const { ipcMain, onMutation } = deps
  const ids = [...new Set(input.ids)]
  if (ids.length === 0) return []
  // Every id becomes an artifact dir name in cleanupTaskFull: refuse the whole batch
  // before the first cleanup, not halfway through it.
  for (const id of ids) assertPathSafeId(id, 'taskId')
  const marks = ids.map(() => '?').join(',')
  // Subtasks not archived yet go with them (an archived one keeps its own archive time).
  const childIds = (
    await db.all<{ id: string }>(
      `SELECT id FROM tasks WHERE parent_id IN (${marks}) AND archived_at IS NULL`,
      ids
    )
  ).map((r) => r.id)
  const allIds = [...ids, ...childIds.filter((id) => !ids.includes(id))]
  const allMarks = allIds.map(() => '?').join(',')
  const existingTasks = parseTasks(
    await db.all<Record<string, unknown>>(`SELECT * FROM tasks WHERE id IN (${allMarks})`, allIds)
  )
  // Cleanup excludes in-batch siblings from the shared-worktree guard.
  for (const id of allIds) await cleanupTaskFull(db, id, allIds, { preserveArtifacts: true })
  await db.namedTxn('task:archive', {
    sql: `
      UPDATE tasks SET archived_at = datetime('now'), has_worktree = 0, has_base_dir = 0, updated_at = datetime('now')
      WHERE id IN (${allMarks})
    `,
    params: allIds,
    events: buildTaskArchivedEvents(existingTasks)
  })
  // Archived: no checkout any more, on the computer either (robustness plan §9, P0).
  // `worktree_computer_id` stays so the clear reaches the computer holding the
  // folders; without a folder it no longer decides where work runs.
  for (const id of allIds) await notifyTaskPaths(id, { op: 'clear' })
  // Every other user's personal workspace too (T-100): their worktrees went above.
  await db.run(
    `UPDATE task_workspaces SET has_worktree = 0, has_base_dir = 0
      WHERE task_id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(allIds)]
  )
  for (const task of existingTasks) {
    ipcMain?.emit('db:tasks:archive:done', null, task.id)
    taskEvents.emit('task:archived', { taskId: task.id, projectId: task.project_id })
    deps.closeTaskTab?.(task.id)
  }
  onMutation?.({ taskIds: allIds })
  const written = parseTasks(
    await db.all<Record<string, unknown>>(`SELECT * FROM tasks WHERE id IN (${marks})`, ids)
  )
  const byId = new Map(written.map((t) => [t.id, t]))
  return ids.flatMap((id) => byId.get(id) ?? [])
}

/** `archiveTasksOp` for several tasks, answering nothing (the tRPC `archiveMany`). */
export async function archiveManyTasksOp(
  db: SlayzoneDb,
  ids: string[],
  deps: ArchiveTasksDeps
): Promise<void> {
  await archiveTasksOp(db, { ids }, deps)
}
