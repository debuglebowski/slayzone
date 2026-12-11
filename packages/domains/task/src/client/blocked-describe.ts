import {
  blockerWaitsUnmet,
  describeSnoozeWait,
  type BlockerWait,
  type Task
} from '@slayzone/task-contracts'
import { formatSnoozeTimeLeft, type SnoozeTaskLookup } from './snooze-describe'
import { formatSnoozeAt } from './snooze-time'

/** The task fields a block is made of. `blocked_until` absent: an older hub. */
export type BlockedFields = Pick<Task, 'is_blocked' | 'blocked_comment'> &
  Partial<Pick<Task, 'blocked_until'>>

/**
 * A blocked task's block in words, as `describeSnooze` words a snooze. `waits`: its
 * links to its blockers (`task.getBlockerWaits`); null: not known (yet). `short` fits a
 * badge: the time left until it lifts, else how many of several links cleared, else
 * null. `long` is the sentence: what it waits for (the links still blocking — all of
 * them must clear — or blocked by hand), when it lifts at the latest, and the note.
 */
export function describeBlocked(
  task: BlockedFields,
  waits: readonly BlockerWait[] | null,
  lookup: SnoozeTaskLookup,
  now: Date = new Date()
): { short: string | null; long: string } {
  const at = task.blocked_until ? new Date(task.blocked_until) : null
  const ahead = at && at.getTime() > now.getTime() ? at : null
  const unmet = waits ? blockerWaitsUnmet(waits) : []
  const onTasks = unmet.length > 0
  const short = ahead
    ? formatSnoozeTimeLeft(ahead.toISOString(), now)
    : waits && waits.length > 1 && onTasks
      ? `${waits.length - unmet.length}/${waits.length}`
      : null
  let what: string
  if (onTasks) {
    const wait = describeSnoozeWait(
      {
        match: 'all',
        watches: unmet.map((w) => ({ taskId: w.blockerTaskId, state: w.state, metAt: null }))
      },
      lookup
    )
    const limit = ahead ? `, or until ${formatSnoozeAt(ahead, now)} at the latest` : ''
    what = `Blocked until ${wait}${limit}`
  } else if (!task.is_blocked) {
    // Blocked by links not read here (yet, a hub too old to say, or not seen still blocking).
    what = 'Blocked on other tasks'
  } else {
    what = ahead ? `Blocked until ${formatSnoozeAt(ahead, now)}` : 'Blocked'
  }
  const note = task.blocked_comment?.trim()
  return { short, long: note ? `${what} — ${note}` : what }
}
