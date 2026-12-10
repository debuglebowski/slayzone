import { describeSnoozeWait, isTaskSnoozed, type SnoozeFields } from '@slayzone/task-contracts'
import type { ColumnConfig } from '@slayzone/projects-contracts'
import { formatSnoozeAt } from './snooze-time'

/** Time left until `until` (ISO), shortest unit: `45m`, `3h`, `2d`. */
export function formatSnoozeTimeLeft(until: string, now: Date = new Date()): string {
  const ms = new Date(until).getTime() - now.getTime()
  if (ms <= 0) return '0m'
  const mins = Math.floor(ms / 60_000)
  if (mins < 60) return `${mins}m`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h`
  return `${Math.floor(hrs / 24)}d`
}

/** A watched task's title and its project's columns; undefined: not on this board. */
export type SnoozeTaskLookup = (
  taskId: string
) => { title: string; columns?: ColumnConfig[] | null } | undefined

/**
 * A task's snooze in words; null when it is not snoozed (`isTaskSnoozed`). `short`
 * fits a badge: the time left, else how many of the tasks it waits on (all of them) got
 * there, else "waiting". `until` follows "Snoozed": "until Alpha is done, or until Fri
 * 08:00 at the latest"; `long` is the sentence.
 */
export function describeSnooze(
  task: SnoozeFields,
  lookup: SnoozeTaskLookup,
  now: Date = new Date()
): { short: string; until: string; long: string } | null {
  if (!isTaskSnoozed(task, now.getTime())) return null
  const at = task.snoozed_until ? new Date(task.snoozed_until) : null
  const wakeOn = task.snooze_wake_on
  let short: string
  let until: string
  if (!wakeOn) {
    // Snoozed without a wait: the time is set and ahead (`isTaskSnoozed`).
    short = formatSnoozeTimeLeft(task.snoozed_until as string, now)
    until = `until ${formatSnoozeAt(at as Date, now)}`
  } else {
    const met = wakeOn.watches.filter((w) => w.metAt != null).length
    short = at
      ? formatSnoozeTimeLeft(at.toISOString(), now)
      : wakeOn.match === 'all' && wakeOn.watches.length > 1
        ? `${met}/${wakeOn.watches.length}`
        : 'waiting'
    const limit = at ? `, or until ${formatSnoozeAt(at, now)} at the latest` : ''
    until = `until ${describeSnoozeWait(wakeOn, lookup)}${limit}`
  }
  return { short, until, long: `Snoozed ${until}` }
}
