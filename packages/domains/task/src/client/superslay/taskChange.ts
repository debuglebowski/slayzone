import type { Task, UpdateTaskInput } from '@slayzone/task-contracts'

/** The task fields an action writes, as `task.update` takes them. */
export type TaskChangePatch = Pick<
  UpdateTaskInput,
  | 'acknowledged'
  | 'needsAttention'
  | 'isBlocked'
  | 'blockedComment'
  | 'blockedUntil'
  | 'snoozedUntil'
  | 'snoozeWakeOn'
  | 'status'
>

/**
 * What an action changed on its task, once it landed: the fields before and after, so
 * SuperSlay's history can undo it (write `before` back) and redo it (`after`).
 */
export interface TaskChange {
  kind: 'acknowledge' | 'snooze' | 'unsnooze' | 'block' | 'unblock' | 'done'
  taskId: string
  before: TaskChangePatch
  after: TaskChangePatch
  /** What the history shows of it (`SuperSlayHistoryEntry.payload`). */
  payload?: Record<string, unknown>
  /** Other writes it made (Done: subtasks completed, the task unpinned), undone with it. */
  extra?: {
    undo: () => Promise<void>
    redo: () => Promise<void>
    /** Other tasks it completed: undone, they no longer count as done. */
    completedIds?: string[]
  }
}

type TaskFields = Pick<
  Task,
  | 'acknowledged'
  | 'needs_attention'
  | 'is_blocked'
  | 'blocked_comment'
  | 'blocked_until'
  | 'snoozed_until'
  | 'snooze_wake_on'
  | 'status'
>

/** Each patch field's value on `task` (the row's name for it). */
const READ: { readonly [K in keyof Required<TaskChangePatch>]: (t: TaskFields) => unknown } = {
  // A hub too old to send it: NOT unread, as the column was backfilled.
  acknowledged: (t) => t.acknowledged ?? !t.needs_attention,
  needsAttention: (t) => t.needs_attention,
  isBlocked: (t) => t.is_blocked,
  blockedComment: (t) => t.blocked_comment,
  blockedUntil: (t) => t.blocked_until ?? null,
  snoozedUntil: (t) => t.snoozed_until,
  snoozeWakeOn: (t) => t.snooze_wake_on ?? null,
  status: (t) => t.status
}

const keysOf = (patch: TaskChangePatch): Array<keyof TaskChangePatch> =>
  (Object.keys(patch) as Array<keyof TaskChangePatch>).filter((k) => k in READ)

/**
 * `task`'s values of the fields `after` writes: what writing them back restores. A
 * snooze writes its time and its wait together (`snoozeOfWrite`), so both are kept.
 */
export function taskPatchOf(task: TaskFields, after: TaskChangePatch): TaskChangePatch {
  const keys = keysOf(after)
  if (keys.includes('snoozedUntil') || keys.includes('snoozeWakeOn'))
    for (const k of ['snoozedUntil', 'snoozeWakeOn'] as const) if (!keys.includes(k)) keys.push(k)
  const out: Record<string, unknown> = {}
  for (const k of keys) out[k] = READ[k](task)
  return out as TaskChangePatch
}

/**
 * The fields that say an action is still in effect: what undo checks the task still
 * holds. The unread flag is left out — opening the task clears it by itself.
 */
const GUARDED: ReadonlyArray<keyof TaskChangePatch> = [
  'acknowledged',
  'isBlocked',
  'snoozedUntil',
  'snoozeWakeOn',
  'status'
]

const same = (a: unknown, b: unknown): boolean =>
  a === b || JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/**
 * Whether `task` still holds what `patch` wrote: false once something else changed it
 * (its agent's next turn cleared Acknowledge, it was moved on elsewhere) — undoing then
 * would overwrite that.
 */
export function taskHolds(task: TaskFields, patch: TaskChangePatch): boolean {
  return keysOf(patch)
    .filter((k) => GUARDED.includes(k))
    .every((k) => same(READ[k](task), patch[k]))
}
