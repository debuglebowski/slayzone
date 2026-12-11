import { timeOf, type SnoozeWokeBy, type Task } from '@slayzone/task-contracts'

/**
 * A snooze cleared within this long of (or after) running out was the hub waking the
 * task, not the user — room for the hub's clock being a little ahead of this one.
 */
const CLOCK_SKEW_MS = 60_000

type SnoozeRow = Pick<Task, 'id' | 'title' | 'snoozed_until'>

/**
 * Which tasks the hub just woke from their snooze (`snooze-wake.ts` in @slayzone/task),
 * from snoozes `seen` before that are now cleared with their time run out (give or take
 * {@link CLOCK_SKEW_MS}). One unsnoozed by hand is not one. Returns them, and the
 * snoozes to remember for next time (task id → `snoozed_until`).
 */
export function snoozeWakeNotices<T extends SnoozeRow>(
  seen: ReadonlyMap<string, string>,
  tasks: readonly T[],
  now: number
): { woken: T[]; seen: Map<string, string> } {
  const woken: T[] = []
  const next = new Map<string, string>()
  for (const task of tasks) {
    if (task.snoozed_until) {
      next.set(task.id, task.snoozed_until)
      continue
    }
    const until = seen.get(task.id)
    if (until !== undefined && timeOf(until) <= now + CLOCK_SKEW_MS) woken.push(task)
  }
  return { woken, seen: next }
}

/**
 * An unblock notification's body: the task's title and why it was unblocked ("Alpha and
 * Beta got there", "a task was deleted or archived", its time ran out). `titleOf`: a
 * task's title, if known.
 */
export function unblockBody(
  task: { title: string },
  unblockedBy: SnoozeWokeBy,
  titleOf: (taskId: string) => string | undefined
): string {
  if (unblockedBy.reason === 'time') return `${task.title} — time to look at it again`
  const names = unblockedBy.taskIds.map((id) => titleOf(id) ?? 'a task')
  const who =
    names.length <= 2
      ? names.join(' and ')
      : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  const what =
    unblockedBy.reason === 'gone'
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
