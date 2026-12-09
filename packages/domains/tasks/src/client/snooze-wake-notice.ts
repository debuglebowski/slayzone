import { timeOf, type Task } from '@slayzone/task-contracts'

/**
 * A snooze cleared within this long of (or after) running out was the hub waking the
 * task, not the user — room for the hub's clock being a little ahead of this one.
 */
const CLOCK_SKEW_MS = 60_000

type SnoozeRow = Pick<Task, 'id' | 'title' | 'snoozed_until'>

/**
 * Which tasks the hub just woke from their snooze (`snooze-wake.ts` in @slayzone/task):
 * a snooze `seen` before that had run out (give or take {@link CLOCK_SKEW_MS}) and is
 * now cleared. One unsnoozed by hand before it ran out is not one. Returns them and the
 * snoozes to remember for next time (`seen`: task id → `snoozed_until`).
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
    const before = seen.get(task.id)
    if (before !== undefined && timeOf(before) <= now + CLOCK_SKEW_MS) woken.push(task)
  }
  return { woken, seen: next }
}
