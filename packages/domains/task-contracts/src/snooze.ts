import { timeOf } from './triage'
import type { Task } from './types'

/**
 * Snooze and the agent statuses — the ONE rule every surface follows.
 *
 * While a task is snoozed (`snoozed_until` ahead of now) it is just snoozed: NEITHER
 * unread (the dot, `needs_attention`) NOR unacknowledged (Needs you). Both are masked,
 * not erased: the hub keeps maintaining the stored flags, nothing reads them until the
 * task wakes. A blocker (a question or permission prompt) does not pull a snoozed task
 * into Needs you either — the user asked not to be bothered until then.
 *
 * Waking — the snooze runs out (the hub's scheduler, `snooze-wake.ts` in
 * `@slayzone/task`) or the user unsnoozes it — gives the task BOTH: unread, stamped now,
 * and unacknowledged ({@link snoozeWakePatch}), so it lands in Needs you with its dot.
 * Both wakes are one write, the hub's `updateTask` clearing a snooze the task had
 * ({@link wakesFromSnooze}).
 */

/** Whether `task` is snoozed at `now` (epoch ms; default: the clock). */
export function isTaskSnoozed(
  task: Pick<Task, 'snoozed_until'>,
  now: number = Date.now()
): boolean {
  return !!task.snoozed_until && timeOf(task.snoozed_until) > now
}

/** Whether `task` shows as unread: its `needs_attention`, masked while it is snoozed. */
export function isUnread(
  task: Pick<Task, 'needs_attention' | 'snoozed_until'>,
  now: number = Date.now()
): boolean {
  return !!task.needs_attention && !isTaskSnoozed(task, now)
}

/** The row a task wakes to (`now`: epoch ms): unread from now, unacknowledged, not snoozed. */
export function snoozeWakePatch(now: number): {
  snoozed_until: null
  needs_attention: true
  needs_attention_at: number
  acknowledged: false
} {
  return {
    snoozed_until: null,
    needs_attention: true,
    needs_attention_at: now,
    acknowledged: false
  }
}

/**
 * Whether a write of `snoozed_until` (`next`; undefined: not written) wakes a task whose
 * value was `before`: it clears a snooze the task had — running or already run out (not
 * woken yet). A new date (re-snoozing) is no wake. A write that also closes the task
 * (done, canceled) is not one either; the caller rules that out.
 */
export function wakesFromSnooze(before: string | null, next: string | null | undefined): boolean {
  return !!before && next === null
}

/**
 * Of the snoozed `rows`, the ones due at `now` (`snoozed_until` reached), and when the
 * nearest one still ahead is due (epoch ms; null: none).
 */
export function nextSnoozeWake(
  rows: ReadonlyArray<{ id: string; snoozed_until: string }>,
  now: number
): { due: string[]; nextAt: number | null } {
  const due: string[] = []
  let nextAt: number | null = null
  for (const row of rows) {
    const at = timeOf(row.snoozed_until)
    if (at <= now) due.push(row.id)
    else if (nextAt === null || at < nextAt) nextAt = at
  }
  return { due, nextAt }
}
