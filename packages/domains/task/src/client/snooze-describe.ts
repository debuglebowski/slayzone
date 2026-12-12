import { isTaskSnoozed, type SnoozeFields } from '@slayzone/task-contracts'
import { formatSnoozeAt } from '@slayzone/task-contracts/snooze-time'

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

/**
 * A task's snooze in words; null when it is not snoozed (`isTaskSnoozed`). `short`
 * fits a badge: the time left. `until` follows "Snoozed": "until Fri 08:00"; `long` is
 * the sentence.
 */
export function describeSnooze(
  task: SnoozeFields,
  now: Date = new Date()
): { short: string; until: string; long: string } | null {
  if (!isTaskSnoozed(task, now.getTime()) || !task.snoozed_until) return null
  const short = formatSnoozeTimeLeft(task.snoozed_until, now)
  const until = `until ${formatSnoozeAt(new Date(task.snoozed_until), now)}`
  return { short, until, long: `Snoozed ${until}` }
}
