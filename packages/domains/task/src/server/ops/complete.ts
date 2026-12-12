import type { SlayzoneDb } from '@slayzone/platform'
import type { Task, UpdateTaskInput } from '@slayzone/task-contracts'
import { getDoneStatus, isCompletedStatus } from '@slayzone/projects-contracts'
import { getProjectColumns, InvalidTaskUpdateError, type OpDeps } from './shared.js'
import { updateTaskOp } from './update.js'
import { updateManyTasksOp, type UpdateManyTasksInput } from './update-many.js'
import { CompleteTaskNotFoundError, CompletionRefusedError } from './complete-errors.js'

export { CompleteTaskNotFoundError, CompletionRefusedError }

/**
 * Marking tasks done. EVERY "mark done" entry point takes this path — the desktop's
 * ⌘⇧D, SuperSlay's Done, a status menu or a drag into a completed column, the CLI's
 * `slay tasks done`, MCP, the PR-merge watcher — so they cannot drift apart again:
 *
 *  - the status: the column the caller names, when it is one of the task's project's
 *    completed columns (a drag into it); else the project's done status
 *    (`getDoneStatus`, the completed CATEGORY — never a name match);
 *  - the mid-reply guard: completing stops every agent of the task (`updateTask` →
 *    `onReachedTerminal`), so a task with an agent producing a reply right now is
 *    refused (`CompletionRefusedError`) unless `force` — the whole batch, before
 *    anything is written;
 *  - the tab: each task's tab is closed (`closeTaskTab`, the hub's `close-task`
 *    menu event every window of the hub hears), unless `close: false`.
 */
export interface CompleteTasksInput {
  ids: string[]
  /** A completed column of the tasks' project(s); omitted: each project's done status. */
  status?: string
  /** Complete even while an agent of a task is mid-reply (it is stopped). */
  force?: boolean
  /** Close the tasks' tabs (default true). */
  close?: boolean
  /** Written with the status, on every task: why it moved (a merged PR: "Moved by PR #N"). */
  with?: Pick<UpdateTaskInput, 'prState' | 'statusCause'>
}

export interface CompleteTasksDeps extends Pick<OpDeps, 'ipcMain' | 'onMutation'> {
  /** Session ids of the task's agents that are mid-reply. Absent: this host runs no
   *  agents, so none can be. */
  midReplySessionIds?: (taskId: string) => Promise<string[]>
  /** Closes the task's tab in every window of the hub. Absent: no window to close it in. */
  closeTaskTab?: (taskId: string) => void
}

export interface CompleteTasksResult {
  /** The tasks as written, in the order asked. */
  tasks: Task[]
  /** A close was dispatched (there is a window to close it in): false when none is. */
  closed: boolean
}

export async function completeTasksOp(
  db: SlayzoneDb,
  input: CompleteTasksInput,
  deps: CompleteTasksDeps
): Promise<CompleteTasksResult> {
  const ids = [...new Set(input.ids)]
  // Everything checked before anything is written: one refusal leaves every task as it was.
  const plan: Array<{ id: string; status: string }> = []
  for (const id of ids) {
    const row = await db.get<{ project_id: string }>('SELECT project_id FROM tasks WHERE id = ?', [
      id
    ])
    if (!row) throw new CompleteTaskNotFoundError(`Task not found: ${id}`)
    const columns = await getProjectColumns(db, row.project_id)
    if (input.status !== undefined && !isCompletedStatus(input.status, columns))
      throw new InvalidTaskUpdateError(`"${input.status}" is not a completed status of the project`)
    plan.push({ id, status: input.status ?? getDoneStatus(columns) })
  }
  if (!input.force && deps.midReplySessionIds) {
    const busy: Array<{ taskId: string; sessionIds: string[] }> = []
    for (const { id } of plan) {
      const sessionIds = await deps.midReplySessionIds(id)
      if (sessionIds.length > 0) busy.push({ taskId: id, sessionIds })
    }
    if (busy.length > 0) throw new CompletionRefusedError(busy)
  }

  const tasks: Task[] = []
  for (const { id, status } of plan) {
    const updated = await updateTaskOp(db, { ...input.with, id, status }, deps)
    if (!updated) throw new CompleteTaskNotFoundError(`Task not found: ${id}`)
    tasks.push(updated)
  }
  const close = input.close !== false && !!deps.closeTaskTab
  if (close) for (const { id } of plan) deps.closeTaskTab?.(id)
  return { tasks, closed: close }
}

/**
 * A task update whose status is one of its project's completed columns is a "mark
 * done": it takes `completeTasksOp` (guard, agents stopped, tab closed), the rest of
 * the update first. Any other update is `updateTaskOp`. For the hosts' arbitrary-status
 * writers — REST PATCH, MCP `update_task`, the PR watcher — so a done they make is the
 * same done the app's buttons make.
 */
export async function updateOrCompleteTaskOp(
  db: SlayzoneDb,
  input: UpdateTaskInput,
  deps: CompleteTasksDeps,
  opts: { force?: boolean; close?: boolean } = {}
): Promise<Task | null> {
  const { status, prState, statusCause, ...rest } = input
  if (status === undefined) return updateTaskOp(db, input, deps)
  const row = await db.get<{ project_id: string; status: string }>(
    'SELECT project_id, status FROM tasks WHERE id = ?',
    [input.id]
  )
  if (!row) return updateTaskOp(db, input, deps)
  // A project change moves the task first: its completed columns are the new project's.
  const projectId = rest.projectId ?? row.project_id
  const columns = await getProjectColumns(db, projectId)
  if (!isCompletedStatus(status, columns) || status === row.status)
    return updateTaskOp(db, input, deps)
  if (!opts.force && deps.midReplySessionIds) {
    const sessionIds = await deps.midReplySessionIds(input.id)
    if (sessionIds.length > 0) throw new CompletionRefusedError([{ taskId: input.id, sessionIds }])
  }
  if (Object.keys(rest).some((k) => k !== 'id')) await updateTaskOp(db, rest, deps)
  const { tasks } = await completeTasksOp(
    db,
    { ids: [input.id], status, force: true, close: opts.close, with: { prState, statusCause } },
    deps
  )
  return tasks[0] ?? null
}

/**
 * `updateManyTasksOp` whose status write is a "mark done" for the tasks it moves into a
 * completed column of their project: guarded as `updateOrCompleteTaskOp` (the whole
 * batch, before anything is written), and their tabs closed. Bulk status moves, and
 * the Complete dialog's subtasks.
 */
export async function updateOrCompleteManyTasksOp(
  db: SlayzoneDb,
  data: UpdateManyTasksInput,
  deps: CompleteTasksDeps,
  opts: { force?: boolean; close?: boolean } = {}
): Promise<Task[]> {
  const status = data.updates.status
  if (status === undefined || data.ids.length === 0) return updateManyTasksOp(db, data, deps)
  // The tasks this write completes: a completed column of their (target) project, new to them.
  const completing: string[] = []
  for (const id of new Set(data.ids)) {
    const row = await db.get<{ project_id: string; status: string }>(
      'SELECT project_id, status FROM tasks WHERE id = ?',
      [id]
    )
    if (!row || row.status === status) continue
    const columns = await getProjectColumns(db, data.updates.projectId ?? row.project_id)
    if (isCompletedStatus(status, columns)) completing.push(id)
  }
  if (!opts.force && deps.midReplySessionIds) {
    const busy: Array<{ taskId: string; sessionIds: string[] }> = []
    for (const id of completing) {
      const sessionIds = await deps.midReplySessionIds(id)
      if (sessionIds.length > 0) busy.push({ taskId: id, sessionIds })
    }
    if (busy.length > 0) throw new CompletionRefusedError(busy)
  }
  const tasks = await updateManyTasksOp(db, data, deps)
  if (opts.close !== false && deps.closeTaskTab) {
    const written = new Map(tasks.map((t) => [t.id, t.status]))
    for (const id of completing) if (written.get(id) === status) deps.closeTaskTab(id)
  }
  return tasks
}
