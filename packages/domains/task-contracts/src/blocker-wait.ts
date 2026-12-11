import type { ColumnConfig } from '@slayzone/workflow'
import {
  describeSnoozeWatchState,
  snoozeWatchStateSchema,
  type SnoozeWatchState,
  type SnoozeWokeBy
} from './snooze'

/**
 * "Blocked by" that clears itself: each link (`task_dependencies`) waits for its blocker
 * to reach a state — by default being done, or a column, a category, where its agent
 * stands (the snooze's states, `snooze.ts`). The hub (`snooze-wake.ts` in @slayzone/task)
 * marks a link met when its blocker gets there (`met_at`; it stays met), and when the
 * last one clears — and the task is not blocked by hand — makes the task unread and
 * unacknowledged, recording why (`tasks.unblocked_by`). Only links not yet met block.
 */

/** What a link waits for when none is chosen: the blocker being done. */
export const BLOCKER_DEFAULT_STATE: SnoozeWatchState = { kind: 'category', category: 'completed' }

/** A task's link to one of its blockers. */
export interface BlockerWait {
  blockerTaskId: string
  state: SnoozeWatchState
  /** When the hub saw the blocker get there (epoch ms); null: still blocking. */
  metAt: number | null
}

/**
 * When a task blocked on several tasks is unblocked: once all of them got there, or the
 * first one does (`tasks.blocker_match`; the hub then counts the rest as cleared).
 */
export type BlockerMatch = 'all' | 'any'

/** Why the hub cleared a task's last blocker (`tasks.unblocked_by`). */
export type TaskUnblockedBy = SnoozeWokeBy

/** A link's stored state (`task_dependencies.wait_state`); absent or unreadable: done. */
export function blockerStateOf(raw: unknown): SnoozeWatchState {
  if (raw === null || raw === undefined || raw === '') return BLOCKER_DEFAULT_STATE
  let value = raw
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw)
    } catch {
      return BLOCKER_DEFAULT_STATE
    }
  }
  const parsed = snoozeWatchStateSchema.safeParse(value)
  return parsed.success ? parsed.data : BLOCKER_DEFAULT_STATE
}

/** The links still blocking. */
export function blockerWaitsUnmet<T extends Pick<BlockerWait, 'metAt'>>(waits: readonly T[]): T[] {
  return waits.filter((w) => w.metAt === null)
}

/** A link's state in words, after the blocker's title: "is done", "agent stops". */
export function describeBlockerWait(
  state: SnoozeWatchState,
  columns?: ColumnConfig[] | null
): string {
  return describeSnoozeWatchState(state, columns)
}
