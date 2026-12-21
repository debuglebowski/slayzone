import type { TaskTrpcClient } from '../trpc'
import type { TaskUndoDirection, TaskUndoReplay } from '../taskUndo'
import type { Task, UpdateTaskInput } from '@slayzone/task-contracts'

/** The task fields an action writes, as `task.update` takes them. */
export type TaskChangePatch = Pick<
  UpdateTaskInput,
  | 'needsAttention'
  | 'isBlocked'
  | 'blockedComment'
  | 'blockedUntil'
  | 'snoozedUntil'
  | 'status'
  | 'priority'
  | 'taskSizeEstimate'
  | 'dueDate'
>

/** The task field an `edit` changed (Slay Mode's P X C # U). */
export type TaskEditField = 'priority' | 'size' | 'status' | 'tags' | 'due'

/** Each field's name, as Slay Mode shows it. */
export const TASK_EDIT_LABEL: Record<TaskEditField, string> = {
  priority: 'Priority',
  size: 'Size',
  status: 'Status',
  tags: 'Tags',
  due: 'Due date'
}

/** The field an edit's payload names; null: none it knows. */
export function editFieldOf(
  payload: Record<string, unknown> | null | undefined
): TaskEditField | null {
  const f = payload?.field
  return typeof f === 'string' && Object.hasOwn(TASK_EDIT_LABEL, f) ? (f as TaskEditField) : null
}

/**
 * What an action changed on its task, once it landed: the fields before and after, so
 * Slay Mode's history can undo it (write `before` back) and redo it (`after`).
 */
export interface TaskChange {
  /**
   * `edit`: a field set by hand (payload `{ field: TaskEditField, to }`, `to` shown).
   * `triage`: a task in triage sorted from the queue (payload `{ action, to?, until? }`;
   * `triageFromQueue`): the hub's triage writes it, `extra` replays it.
   */
  kind: 'back-to-todo' | 'snooze' | 'unsnooze' | 'block' | 'unblock' | 'done' | 'edit' | 'triage'
  taskId: string
  before: TaskChangePatch
  after: TaskChangePatch
  /** What the history shows of it (`SlayModeHistoryEntry.payload`). */
  payload?: Record<string, unknown>
  /** Other writes it made (Done: subtasks completed, the task unpinned), undone with it. */
  extra?: {
    /** Whether the related records still have the values this replay expects. */
    holds?: (which: 'undo' | 'redo') => Promise<boolean>
    undo: () => Promise<void>
    redo: () => Promise<void>
    /** Other tasks it completed: undone, they no longer count as done. */
    completedIds?: string[]
  }
}

type TaskFields = Pick<
  Task,
  | 'needs_attention'
  | 'is_blocked'
  | 'blocked_comment'
  | 'blocked_until'
  | 'snoozed_until'
  | 'status'
> &
  Partial<Pick<Task, 'priority' | 'task_size_estimate' | 'due_date'>>

/** Each patch field's value on `task` (the row's name for it). */
const READ: { readonly [K in keyof Required<TaskChangePatch>]: (t: TaskFields) => unknown } = {
  needsAttention: (t) => t.needs_attention,
  isBlocked: (t) => t.is_blocked,
  blockedComment: (t) => t.blocked_comment,
  blockedUntil: (t) => t.blocked_until ?? null,
  snoozedUntil: (t) => t.snoozed_until,
  status: (t) => t.status,
  priority: (t) => t.priority,
  taskSizeEstimate: (t) => t.task_size_estimate ?? null,
  dueDate: (t) => t.due_date ?? null
}

const same = (a: unknown, b: unknown): boolean =>
  a === b || JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** The row's column each patch field reads (`READ`). */
const COLUMN: { readonly [K in keyof Required<TaskChangePatch>]: keyof TaskFields } = {
  needsAttention: 'needs_attention',
  isBlocked: 'is_blocked',
  blockedComment: 'blocked_comment',
  blockedUntil: 'blocked_until',
  snoozedUntil: 'snoozed_until',
  status: 'status',
  priority: 'priority',
  taskSizeEstimate: 'task_size_estimate',
  dueDate: 'due_date'
}

const keysOf = (patch: TaskChangePatch): Array<keyof TaskChangePatch> =>
  (Object.keys(patch) as Array<keyof TaskChangePatch>).filter((k) => k in READ)

/** `task`'s values of the fields `after` writes: what writing them back restores. */
export function taskPatchOf(task: TaskFields, after: TaskChangePatch): TaskChangePatch {
  const keys = keysOf(after)
  const out: Record<string, unknown> = {}
  for (const k of keys) out[k] = READ[k](task)
  return out as TaskChangePatch
}

/**
 * What a write changed, as undo and redo need it: the fields written, plus any the hub
 * changed along with them (closing a task reads it; waking or unblocking one asks for
 * you again). `before`: `task`'s values; `after`: the written row's (`updated`).
 * No row back: the fields written alone.
 */
export function landedPatches(
  task: TaskFields,
  written: TaskChangePatch,
  updated: TaskFields | null | undefined
): { before: TaskChangePatch; after: TaskChangePatch } {
  const before: Record<string, unknown> = { ...taskPatchOf(task, written) }
  const after: Record<string, unknown> = { ...written }
  if (updated)
    for (const k of Object.keys(READ) as Array<keyof TaskChangePatch>) {
      // Written, or not in the row sent back (a hub too old to send it): nothing to add.
      if (k in written || updated[COLUMN[k]] === undefined) continue
      const was = READ[k](task)
      const now = READ[k](updated)
      if (same(was, now)) continue
      before[k] = was
      after[k] = now
    }
  return { before: before as TaskChangePatch, after: after as TaskChangePatch }
}

/**
 * The fields that say an action is still in effect: what undo checks the task still
 * holds. The unread flag is left out — opening the task clears it by itself.
 */
const GUARDED: ReadonlyArray<keyof TaskChangePatch> = [
  'isBlocked',
  'snoozedUntil',
  'status',
  'priority',
  'taskSizeEstimate',
  'dueDate'
]

/**
 * Whether `task` still holds what `patch` wrote: false once something else changed it
 * (its agent's next turn moved it to In progress, it was moved on elsewhere) — undoing then
 * would overwrite that.
 */
export function taskHolds(task: TaskFields, patch: TaskChangePatch): boolean {
  return keysOf(patch)
    .filter((k) => GUARDED.includes(k))
    .every((k) => same(READ[k](task), patch[k]))
}

export interface ReplayTaskChangeOptions {
  /** The task when its hub can't be read (offline): the board's copy. */
  getTask?: (taskId: string) => TaskFields | undefined
  /** Just before a replay writes (Slay Mode: a redo of the task shown moves on). */
  beforeWrite?: (which: TaskUndoDirection) => void
}

/**
 * Replays `change` one way: `undo` writes `before` back, `redo` writes `after` again —
 * only while the task still holds the other side (`taskHolds`) and its `extra` still
 * holds; then its `extra`. Stale when the task changed since or is gone. A write that
 * landed before its `extra` failed is not written again when the step is retried.
 */
export function replayTaskChange(
  client: TaskTrpcClient,
  change: TaskChange,
  options: ReplayTaskChangeOptions = {}
): (which: TaskUndoDirection) => Promise<TaskUndoReplay> {
  const { taskId, before, after, extra } = change
  let fieldsWritten: TaskUndoDirection | undefined
  return async (which) => {
    const to = which === 'undo' ? before : after
    const from = fieldsWritten === which ? to : which === 'undo' ? after : before
    const fresh = await client.task.get.query({ id: taskId }).catch(() => undefined)
    const task = fresh === undefined ? options.getTask?.(taskId) : fresh
    if (!task) {
      if (fresh === undefined) throw new Error('Couldn’t read the task')
      return { stale: 'the task is gone' }
    }
    if (!taskHolds(task, from) || (extra?.holds && !(await extra.holds(which))))
      return { stale: 'it changed since' }
    options.beforeWrite?.(which)
    if (fieldsWritten !== which) {
      // An edit of no field (tags): its `extra` is the write.
      if (Object.keys(to).length) await client.task.update.mutate({ id: taskId, ...to })
      fieldsWritten = which
    }
    await extra?.[which]()
    fieldsWritten = undefined
    return undefined
  }
}

type TagsEdit = { initial: readonly string[]; value: readonly string[] }

/** Toggle only the requested tags, keeping task-specific tags and concurrent edits. */
export async function changeTaskTags(
  taskId: string,
  edit: TagsEdit,
  client: TaskTrpcClient,
  onWrite?: (ids: string[]) => void
): Promise<TaskChange | null> {
  const add = edit.value.filter((id) => !edit.initial.includes(id))
  const remove = edit.initial.filter((id) => !edit.value.includes(id))
  if (!add.length && !remove.length) return null
  const read = async () => (await client.tags.getForTask.query({ taskId })).map((t) => t.id)
  const write = async (tagIds: string[]) => {
    await client.tags.setForTask.mutate({ taskId, tagIds })
    onWrite?.(tagIds)
  }
  const before = await read()
  const added = add.filter((id) => !before.includes(id))
  const removed = before.filter((id) => remove.includes(id))
  if (!added.length && !removed.length) return null
  const after = [...before.filter((id) => !removed.includes(id)), ...added]
  await write(after)
  return {
    kind: 'edit',
    taskId,
    before: {},
    after: {},
    payload: { field: 'tags', added: added.length, removed: removed.length },
    extra: {
      holds: async (which) => {
        const expected = which === 'undo' ? after : before
        const current = await read()
        return current.length === expected.length && current.every((id) => expected.includes(id))
      },
      undo: () => write(before),
      redo: () => write(after)
    }
  }
}
