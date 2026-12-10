import { timeOf, type SnoozeWokeBy, type Task } from '@slayzone/task-contracts'

/**
 * A snooze cleared within this long of (or after) running out was the hub waking the
 * task, not the user — room for the hub's clock being a little ahead of this one.
 */
const CLOCK_SKEW_MS = 60_000

type SnoozeRow = Pick<Task, 'id' | 'title' | 'snoozed_until'> &
  Partial<Pick<Task, 'snooze_wake_on' | 'snooze_woke_by'>>

/** A snooze as last seen: its time, and whether it waited on other tasks. */
export interface SeenSnooze {
  until: string | null
  waiting: boolean
}

/**
 * Which tasks the hub just woke from their snooze (`snooze-wake.ts` in @slayzone/task),
 * from snoozes `seen` before that are now cleared: a time that had run out (give or
 * take {@link CLOCK_SKEW_MS}), or a wait on other tasks the hub saw met (it records
 * why: `snooze_woke_by`). One unsnoozed by hand is not one. Returns them, with why for a
 * wait, and the snoozes to remember for next time (task id → snooze).
 */
export function snoozeWakeNotices<T extends SnoozeRow>(
  seen: ReadonlyMap<string, SeenSnooze>,
  tasks: readonly T[],
  now: number
): { woken: Array<{ task: T; wokeBy: SnoozeWokeBy | null }>; seen: Map<string, SeenSnooze> } {
  const woken: Array<{ task: T; wokeBy: SnoozeWokeBy | null }> = []
  const next = new Map<string, SeenSnooze>()
  for (const task of tasks) {
    if (task.snoozed_until || task.snooze_wake_on) {
      next.set(task.id, { until: task.snoozed_until, waiting: !!task.snooze_wake_on })
      continue
    }
    const before = seen.get(task.id)
    if (!before) continue
    if (before.waiting && task.snooze_woke_by) woken.push({ task, wokeBy: task.snooze_woke_by })
    else if (before.until !== null && timeOf(before.until) <= now + CLOCK_SKEW_MS)
      woken.push({ task, wokeBy: null })
  }
  return { woken, seen: next }
}

/**
 * A wake notification's body: the task's title, and for a wait why it woke ("Alpha and
 * Beta got there", "a task was deleted or archived"). `titleOf`: a task's title, if known.
 */
export function snoozeWakeBody(
  task: { title: string },
  wokeBy: SnoozeWokeBy | null,
  titleOf: (taskId: string) => string | undefined
): string {
  if (!wokeBy) return task.title
  if (wokeBy.reason === 'time') return `${task.title} — time to look at it again`
  const names = wokeBy.taskIds.map((id) => titleOf(id) ?? 'a task')
  const who =
    names.length <= 2
      ? names.join(' and ')
      : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  const what =
    wokeBy.reason === 'gone'
      ? `${names.length > 1 ? 'were' : 'was'} deleted or archived`
      : 'got there'
  return `${task.title} — ${who} ${what}`
}

type UnblockRow = Pick<Task, 'id' | 'title'> & Partial<Pick<Task, 'unblocked_by'>>

/**
 * Which tasks the hub just unblocked (`blocker-wake.ts` in @slayzone/task: its last
 * blocker got where it waited for): a task seen before whose `unblocked_by` is newly
 * recorded. `seen` null = the first look, which says nothing (already unblocked is old
 * news). Returns them, and what to remember for next time (task id → `unblocked_by.at`).
 */
export function unblockNotices<T extends UnblockRow>(
  seen: ReadonlyMap<string, number | null> | null,
  tasks: readonly T[]
): {
  unblocked: Array<{ task: T; unblockedBy: SnoozeWokeBy }>
  seen: Map<string, number | null>
} {
  const unblocked: Array<{ task: T; unblockedBy: SnoozeWokeBy }> = []
  const next = new Map<string, number | null>()
  for (const task of tasks) {
    const at = task.unblocked_by?.at ?? null
    next.set(task.id, at)
    if (!seen || !task.unblocked_by || !seen.has(task.id)) continue
    if (seen.get(task.id) !== at) unblocked.push({ task, unblockedBy: task.unblocked_by })
  }
  return { unblocked, seen: next }
}
