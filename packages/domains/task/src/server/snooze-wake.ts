import type { SlayzoneDb } from '@slayzone/platform'
import {
  evaluateSnoozeWakeOn,
  nextSnoozeWake,
  parseSnoozeWakeOn,
  timeOf,
  type SnoozeWokeBy
} from '@slayzone/task-contracts'
import { updateTask } from './ops/shared.js'
import { clearMetBlockers, liftLapsedBlocks } from './blocker-wake.js'
import { readSnoozeWatchFacts } from './snooze-condition.js'

/**
 * The hub wakes snoozed tasks as their snooze runs out, or as the tasks they wait on get
 * there — one authority, whether or not any client is open (it was a timer in each
 * desktop window: no window, no wake; two windows, two). Waking is `updateTask` clearing
 * the snooze, the same write as the user unsnoozing the task, which also makes it unread
 * and unacknowledged (`snooze.ts` in @slayzone/task-contracts). A wake on other tasks
 * records why (`snooze_woke_by`): the desktop's notification says it.
 *
 * `start` wakes whatever ran out while the hub was down, then one timer waits for the
 * nearest snooze. `reschedule` looks again — on every task write (a snooze set, changed
 * or cleared; a watched task's status) and every agent state or blocker change (a
 * watched agent) — so each is picked up. A watch met is latched in the row (`metAt`).
 * Archived and deleted tasks are left as they are.
 *
 * Each look also clears "blocked by" links whose blockers got there, and lifts blocks by
 * hand whose time came (`blocker-wake.ts`): the same triggers, the same facts, one timer.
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
  /** Tasks just woken, or a watch of theirs latched (their rows changed): tell clients
   *  (`tasks-changed`). */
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

  /**
   * Wakes a task waiting on other tasks, recording why — if it still waits on exactly
   * what was looked at (`raw`: its stored condition).
   */
  async function wakeOnCondition(id: string, raw: string, by: SnoozeWokeBy): Promise<boolean> {
    const row = await deps.db.get<{ snooze_wake_on: string | null }>(
      'SELECT snooze_wake_on FROM tasks WHERE id = ? AND deleted_at IS NULL AND archived_at IS NULL',
      [id]
    )
    if (row?.snooze_wake_on !== raw) return false
    await updateTask(deps.db, { id, snoozedUntil: null })
    await deps.db.run(
      `UPDATE tasks SET snooze_woke_by = ?
        WHERE id = ? AND snoozed_until IS NULL AND snooze_wake_on IS NULL`,
      [JSON.stringify(by), id]
    )
    return true
  }

  /**
   * The snoozes waiting on other tasks (not run out by time: the timed path wakes
   * those): each looked at against its watched tasks now. Returns the tasks whose row
   * changed (woken, or a watch latched).
   */
  async function lookAtConditions(
    rows: ReadonlyArray<{ id: string; snoozed_until: string | null; snooze_wake_on: string }>,
    t: number
  ): Promise<string[]> {
    const waiting = rows
      .filter((r) => !r.snoozed_until || timeOf(r.snoozed_until) > t)
      .map((r) => ({
        id: r.id,
        raw: r.snooze_wake_on,
        wakeOn: parseSnoozeWakeOn(r.snooze_wake_on)
      }))
    if (waiting.length === 0) return []
    const facts = await readSnoozeWatchFacts(
      deps.db,
      waiting.flatMap((w) => w.wakeOn?.watches.map((watch) => watch.taskId) ?? []),
      t
    )
    const changed: string[] = []
    for (const { id, raw, wakeOn } of waiting) {
      try {
        // Unreadable: end it rather than leave the task hidden for good.
        const verdict = wakeOn
          ? evaluateSnoozeWakeOn(wakeOn, (watched) => facts.get(watched) ?? null, t)
          : { changed: false, wakeOn: null, wake: { reason: 'gone' as const, taskIds: [] } }
        if (verdict.wake) {
          if (await wakeOnCondition(id, raw, { at: t, ...verdict.wake })) changed.push(id)
        } else if (verdict.changed) {
          const latched = await deps.db.run(
            'UPDATE tasks SET snooze_wake_on = ? WHERE id = ? AND snooze_wake_on = ?',
            [JSON.stringify(verdict.wakeOn), id, raw]
          )
          if (latched.changes > 0) changed.push(id)
        }
      } catch (err) {
        deps.onError?.(err)
      }
    }
    return changed
  }

  async function look(): Promise<void> {
    if (stopped) return
    const rows = await deps.db.all<{
      id: string
      snoozed_until: string | null
      snooze_wake_on: string | null
    }>(
      `SELECT id, snoozed_until, snooze_wake_on FROM tasks
        WHERE (snoozed_until IS NOT NULL OR snooze_wake_on IS NOT NULL)
          AND deleted_at IS NULL AND archived_at IS NULL`
    )
    const t = now()
    const timed = rows.filter(
      (r): r is { id: string; snoozed_until: string; snooze_wake_on: string | null } =>
        r.snoozed_until !== null
    )
    const { due, nextAt } = nextSnoozeWake(timed, t)
    const until = new Map(timed.map((r) => [r.id, r.snoozed_until]))
    const woken: string[] = []
    for (const id of due) {
      try {
        if (await wake(id, until.get(id)!)) woken.push(id)
      } catch (err) {
        deps.onError?.(err)
      }
    }
    woken.push(
      ...(await lookAtConditions(
        rows.filter(
          (r): r is { id: string; snoozed_until: string | null; snooze_wake_on: string } =>
            r.snooze_wake_on !== null
        ),
        t
      ))
    )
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
