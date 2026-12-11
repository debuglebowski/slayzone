import type { SlayzoneDb } from '@slayzone/platform'
import { nextSnoozeWake } from '@slayzone/task-contracts'
import { updateTask } from './ops/shared.js'
import { clearMetBlockers, liftLapsedBlocks } from './blocker-wake.js'

/**
 * The hub wakes snoozed tasks as their snooze runs out — one authority, whether or not
 * any client is open (it was a timer in each desktop window: no window, no wake; two
 * windows, two). Waking is `updateTask` clearing the snooze, the same write as the user
 * unsnoozing the task, which also makes it unread and unacknowledged (`snooze.ts` in
 * @slayzone/task-contracts).
 *
 * Each look also clears "blocked by" links whose blockers got there, and lifts blocks
 * whose time came (`blocker-wake.ts`).
 *
 * `start` does whatever came due while the hub was down, then one timer waits for the
 * nearest time. `reschedule` looks again — on every task write (a snooze set, changed or
 * cleared; a blocker's status) and every agent state or blocker change (a blocker's
 * agent) — so each is picked up. Archived and deleted tasks are left as they are.
 */

/** The longest a Node timer waits (setTimeout fires at once beyond 2^31-1 ms). */
export const MAX_TIMER_MS = 2 ** 31 - 1

export interface SnoozeWaker {
  /** Wakes what already ran out, then waits for the nearest snooze. */
  start(): Promise<void>
  /** Looks again for the nearest snooze (a snooze may have changed). Coalesced. */
  reschedule(): void
  /** Resolves once the pending look (and any wakes it does) is done. */
  idle(): Promise<void>
  stop(): void
}

export interface SnoozeWakerDeps {
  db: SlayzoneDb
  /** Tasks just woken or unblocked (their rows changed): tell clients (`tasks-changed`). */
  onWoken: (taskIds: readonly string[]) => void
  /** Epoch ms; default the clock. */
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  /** A look or a wake failed (logged; the next look retries). */
  onError?: (err: unknown) => void
}

export function createSnoozeWaker(deps: SnoozeWakerDeps): SnoozeWaker {
  const now = deps.now ?? Date.now
  const setTimer =
    deps.setTimer ??
    ((fn: () => void, ms: number) => {
      const t = setTimeout(fn, ms)
      t.unref?.()
      return t
    })
  const clearTimer = deps.clearTimer ?? ((h: unknown) => clearTimeout(h as NodeJS.Timeout))
  let timer: unknown = null
  let stopped = false
  // One look at a time; a request during a look runs one more after it.
  let running: Promise<void> = Promise.resolve()
  let again = false
  let busy = false

  async function wake(id: string, until: string): Promise<boolean> {
    // Still the snooze we saw (not re-snoozed or cleared since)?
    const row = await deps.db.get<{ snoozed_until: string | null }>(
      'SELECT snoozed_until FROM tasks WHERE id = ? AND deleted_at IS NULL AND archived_at IS NULL',
      [id]
    )
    if (row?.snoozed_until !== until) return false
    await updateTask(deps.db, { id, snoozedUntil: null })
    return true
  }

  async function look(): Promise<void> {
    if (stopped) return
    const rows = await deps.db.all<{ id: string; snoozed_until: string }>(
      `SELECT id, snoozed_until FROM tasks
        WHERE snoozed_until IS NOT NULL AND deleted_at IS NULL AND archived_at IS NULL`
    )
    const t = now()
    const { due, nextAt } = nextSnoozeWake(rows, t)
    const until = new Map(rows.map((r) => [r.id, r.snoozed_until]))
    const woken: string[] = []
    for (const id of due) {
      try {
        if (await wake(id, until.get(id)!)) woken.push(id)
      } catch (err) {
        deps.onError?.(err)
      }
    }
    woken.push(...(await clearMetBlockers(deps.db, t, deps.onError)))
    const lifts = await liftLapsedBlocks(deps.db, t, deps.onError)
    woken.push(...lifts.changed)
    if (woken.length > 0) deps.onWoken([...new Set(woken)])
    if (stopped) return
    if (timer !== null) clearTimer(timer)
    const wakeAt =
      nextAt === null
        ? lifts.nextAt
        : lifts.nextAt === null
          ? nextAt
          : Math.min(nextAt, lifts.nextAt)
    timer =
      wakeAt === null
        ? null
        : setTimer(
            () => {
              timer = null
              schedule()
            },
            Math.min(Math.max(wakeAt - t, 0), MAX_TIMER_MS)
          )
  }

  function schedule(): void {
    if (stopped) return
    if (busy) {
      again = true
      return
    }
    busy = true
    running = (async () => {
      do {
        again = false
        await look().catch((err) => deps.onError?.(err))
      } while (again && !stopped)
      busy = false
    })()
  }

  return {
    async start() {
      stopped = false
      schedule()
      await running
    },
    reschedule: schedule,
    idle: () => running,
    stop() {
      stopped = true
      if (timer !== null) clearTimer(timer)
      timer = null
    }
  }
}
