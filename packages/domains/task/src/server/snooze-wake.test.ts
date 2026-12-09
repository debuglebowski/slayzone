/**
 * Snooze waking on the hub (snooze.ts in @slayzone/task-contracts has the rule): a task
 * whose snooze is cleared — by the user, or by the hub's scheduler when it runs out —
 * wakes unread (stamped now) and unacknowledged, in one write.
 * Run with: vitest (packages/shared/test-utils/vitest.harness.config.ts).
 */
import crypto from 'node:crypto'
import { afterAll, describe, expect, test } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import { createTaskOp } from './ops/create.js'
import { updateTaskOp } from './ops/update.js'
import { createSnoozeWaker, MAX_TIMER_MS } from './snooze-wake.js'

const NOOP_DEPS = { ipcMain: undefined, onMutation: undefined } as never

const h = await createTestHarness()
afterAll(() => h.cleanup())

interface Row {
  snoozed_until: string | null
  needs_attention: number
  needs_attention_at: number | null
  acknowledged: number
}
const rowOf = (id: string): Row =>
  h.db
    .prepare(
      'SELECT snoozed_until, needs_attention, needs_attention_at, acknowledged FROM tasks WHERE id = ?'
    )
    .get(id) as Row

function project(): string {
  const id = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
    .run(id, `P-${id.slice(0, 4)}`, '#000', '/tmp/p')
  return id
}

/** A read, acknowledged task snoozed until `until` (its stored flags as `flags` say). */
async function snoozedTask(
  until: string,
  flags: {
    needs_attention?: number
    needs_attention_at?: number | null
    acknowledged?: number
  } = {}
): Promise<string> {
  const t = await createTaskOp(h.slayDb, { projectId: project(), title: 't' }, NOOP_DEPS)
  h.db
    .prepare(
      'UPDATE tasks SET snoozed_until = ?, needs_attention = ?, needs_attention_at = ?, acknowledged = ? WHERE id = ?'
    )
    .run(
      until,
      flags.needs_attention ?? 0,
      flags.needs_attention_at ?? null,
      flags.acknowledged ?? 1,
      t!.id
    )
  return t!.id
}

const FUTURE = '2099-01-01T00:00:00.000Z'
const PAST = '2020-01-01T00:00:00.000Z'

describe('updateTask: clearing a snooze wakes the task', () => {
  test('unsnoozed by hand: unread from now, unacknowledged, snooze cleared', async () => {
    const id = await snoozedTask(FUTURE)
    const before = Date.now()
    const t = await updateTaskOp(h.slayDb, { id, snoozedUntil: null }, NOOP_DEPS)
    const row = rowOf(id)
    expect(row.snoozed_until).toBeNull()
    expect(row.needs_attention).toBe(1)
    expect(row.acknowledged).toBe(0)
    expect(row.needs_attention_at).toBeGreaterThanOrEqual(before)
    expect(t?.needs_attention).toBe(true)
    expect(t?.acknowledged).toBe(false)
  })

  test('already unread before the snooze: stamped again, at the wake', async () => {
    const id = await snoozedTask(FUTURE, {
      needs_attention: 1,
      needs_attention_at: 1000
    })
    const before = Date.now()
    await updateTaskOp(h.slayDb, { id, snoozedUntil: null }, NOOP_DEPS)
    expect(rowOf(id).needs_attention_at).toBeGreaterThanOrEqual(before)
  })

  test('re-snoozing, an unrelated write, or a task never snoozed: no wake', async () => {
    const resnoozed = await snoozedTask(FUTURE)
    await updateTaskOp(
      h.slayDb,
      { id: resnoozed, snoozedUntil: '2099-06-01T00:00:00.000Z' },
      NOOP_DEPS
    )
    expect(rowOf(resnoozed)).toMatchObject({
      needs_attention: 0,
      acknowledged: 1
    })

    const renamed = await snoozedTask(FUTURE)
    await updateTaskOp(h.slayDb, { id: renamed, title: 'renamed' }, NOOP_DEPS)
    expect(rowOf(renamed)).toMatchObject({
      snoozed_until: FUTURE,
      needs_attention: 0
    })

    const never = await snoozedTask(FUTURE)
    h.db.prepare('UPDATE tasks SET snoozed_until = NULL WHERE id = ?').run(never)
    await updateTaskOp(h.slayDb, { id: never, snoozedUntil: null }, NOOP_DEPS)
    expect(rowOf(never)).toMatchObject({ needs_attention: 0, acknowledged: 1 })
  })

  test('closing a snoozed task clears the snooze without waking it', async () => {
    const id = await snoozedTask(FUTURE)
    await updateTaskOp(h.slayDb, { id, status: 'done' }, NOOP_DEPS)
    expect(rowOf(id)).toMatchObject({
      snoozed_until: null,
      needs_attention: 0,
      acknowledged: 1
    })
    const both = await snoozedTask(FUTURE)
    await updateTaskOp(h.slayDb, { id: both, status: 'done', snoozedUntil: null }, NOOP_DEPS)
    expect(rowOf(both)).toMatchObject({
      snoozed_until: null,
      needs_attention: 0,
      acknowledged: 1
    })
  })

  test("the caller's own flags win over the wake's", async () => {
    const id = await snoozedTask(FUTURE)
    await updateTaskOp(
      h.slayDb,
      { id, snoozedUntil: null, needsAttention: false, acknowledged: true },
      NOOP_DEPS
    )
    expect(rowOf(id)).toMatchObject({
      snoozed_until: null,
      needs_attention: 0,
      acknowledged: 1
    })
  })
})

/** Timers the test fires by hand. */
function manualTimers() {
  const pending = new Map<number, { fn: () => void; ms: number }>()
  let seq = 0
  return {
    pending,
    setTimer: (fn: () => void, ms: number) => {
      const handle = ++seq
      pending.set(handle, { fn, ms })
      return handle
    },
    clearTimer: (handle: unknown) => void pending.delete(handle as number),
    only(): { fn: () => void; ms: number } {
      expect(pending.size).toBe(1)
      return [...pending.values()][0]
    },
    /** Fires the one pending timer (gone once fired, like a real one). */
    fire(): void {
      const [[handle, { fn }]] = [...pending.entries()]
      pending.delete(handle)
      fn()
    }
  }
}

describe('createSnoozeWaker: the hub wakes snoozes as they run out', () => {
  test('on start: wakes what already ran out (a restart), then waits for the nearest', async () => {
    const now = Date.now()
    const expired = await snoozedTask(PAST)
    const soon = await snoozedTask(new Date(now + 60_000).toISOString())
    const woken: string[][] = []
    const timers = manualTimers()
    const waker = createSnoozeWaker({
      db: h.slayDb,
      onWoken: (ids) => woken.push([...ids]),
      now: () => now,
      ...timers
    })
    await waker.start()
    expect(woken.flat()).toContain(expired)
    expect(woken.flat()).not.toContain(soon)
    expect(rowOf(expired)).toMatchObject({
      snoozed_until: null,
      needs_attention: 1,
      acknowledged: 0
    })
    expect(rowOf(soon).snoozed_until).not.toBeNull()
    // Waits for the nearest snooze (other tests' snoozes are far later).
    expect(timers.only().ms).toBe(60_000)
    waker.stop()
    expect(timers.pending.size).toBe(0)
  })

  test('the timer firing wakes the task and waits for the next', async () => {
    let now = Date.now()
    const a = await snoozedTask(new Date(now + 1_000).toISOString())
    const b = await snoozedTask(new Date(now + 5_000).toISOString())
    const woken: string[] = []
    const timers = manualTimers()
    const waker = createSnoozeWaker({
      db: h.slayDb,
      onWoken: (ids) => woken.push(...ids),
      now: () => now,
      ...timers
    })
    await waker.start()
    expect(timers.only().ms).toBe(1_000)
    now += 1_000
    timers.fire()
    await waker.idle()
    expect(woken).toEqual([a])
    expect(rowOf(a)).toMatchObject({ needs_attention: 1, acknowledged: 0 })
    expect(rowOf(b).snoozed_until).not.toBeNull()
    expect(timers.only().ms).toBe(4_000)
    waker.stop()
  })

  test('a snooze changed after start: rescheduled for the new nearest', async () => {
    const now = Date.now()
    const timers = manualTimers()
    const waker = createSnoozeWaker({
      db: h.slayDb,
      onWoken: () => {},
      now: () => now,
      ...timers
    })
    await waker.start()
    const id = await snoozedTask(new Date(now + 500).toISOString())
    waker.reschedule()
    await waker.idle()
    expect(timers.only().ms).toBe(500)
    // Unsnoozed by hand before it ran out: nothing left to wait for from it.
    await updateTaskOp(h.slayDb, { id, snoozedUntil: null }, NOOP_DEPS)
    waker.reschedule()
    await waker.idle()
    expect(timers.only().ms).not.toBe(500)
    waker.stop()
  })

  test('a snooze far ahead: waits at most the longest timer, then looks again', async () => {
    const now = Date.parse('2098-12-01T00:00:00.000Z')
    const timers = manualTimers()
    const waker = createSnoozeWaker({
      db: h.slayDb,
      onWoken: () => {},
      now: () => now,
      ...timers
    })
    await waker.start()
    expect(timers.only().ms).toBe(MAX_TIMER_MS)
    waker.stop()
  })

  test('archived and deleted tasks are left snoozed', async () => {
    const archived = await snoozedTask(PAST)
    const deleted = await snoozedTask(PAST)
    h.db.prepare("UPDATE tasks SET archived_at = datetime('now') WHERE id = ?").run(archived)
    h.db.prepare("UPDATE tasks SET deleted_at = datetime('now') WHERE id = ?").run(deleted)
    const woken: string[] = []
    const timers = manualTimers()
    const waker = createSnoozeWaker({
      db: h.slayDb,
      onWoken: (ids) => woken.push(...ids),
      ...timers
    })
    await waker.start()
    expect(woken).not.toContain(archived)
    expect(woken).not.toContain(deleted)
    expect(rowOf(archived).snoozed_until).toBe(PAST)
    waker.stop()
  })
})
