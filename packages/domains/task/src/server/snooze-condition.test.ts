/**
 * Snooze until other tasks reach a state (snooze.ts in @slayzone/task-contracts has the
 * rule): `updateTask` stores and checks the condition; the hub's scheduler wakes the
 * task once the watched tasks get there, latching each watch met, and records why.
 * Run with: vitest (packages/shared/test-utils/vitest.harness.config.ts).
 */
import crypto from 'node:crypto'
import { afterAll, afterEach, describe, expect, test } from 'vitest'
import type { SnoozeWakeOn } from '@slayzone/task-contracts'
import type { TerminalState } from '@slayzone/terminal-contracts'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import { createTaskOp } from './ops/create.js'
import { updateTaskOp } from './ops/update.js'
import { createSnoozeWaker } from './snooze-wake.js'
import { setSnoozeAgentFacts } from './snooze-condition.js'

const NOOP_DEPS = { ipcMain: undefined, onMutation: undefined } as never

const h = await createTestHarness()
afterAll(() => h.cleanup())
afterEach(() => setSnoozeAgentFacts(null))

interface Row {
  snoozed_until: string | null
  snooze_wake_on: string | null
  snooze_woke_by: string | null
  needs_attention: number
  acknowledged: number
}
const rowOf = (id: string): Row =>
  h.db
    .prepare(
      `SELECT snoozed_until, snooze_wake_on, snooze_woke_by, needs_attention, acknowledged
         FROM tasks WHERE id = ?`
    )
    .get(id) as Row
const wakeOnOf = (id: string): SnoozeWakeOn | null => {
  const raw = rowOf(id).snooze_wake_on
  return raw ? (JSON.parse(raw) as SnoozeWakeOn) : null
}

const projectId = (() => {
  const id = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
    .run(id, 'P', '#000', '/tmp/p')
  return id
})()

/** A read, acknowledged task in `todo`. */
async function task(title = 't'): Promise<string> {
  const t = await createTaskOp(h.slayDb, { projectId, title, status: 'todo' }, NOOP_DEPS)
  h.db.prepare('UPDATE tasks SET needs_attention = 0, acknowledged = 1 WHERE id = ?').run(t!.id)
  return t!.id
}

const until = (
  match: 'all' | 'any',
  ...watches: Array<[string, SnoozeWakeOn['watches'][number]['state']]>
): SnoozeWakeOn => ({
  match,
  watches: watches.map(([taskId, state]) => ({ taskId, state }))
})
const done = { kind: 'status', status: 'done' } as const

const snooze = (id: string, wakeOn: SnoozeWakeOn | null, snoozedUntil?: string | null) =>
  updateTaskOp(
    h.slayDb,
    { id, snoozeWakeOn: wakeOn, ...(snoozedUntil !== undefined ? { snoozedUntil } : {}) },
    NOOP_DEPS
  )
const move = (id: string, status: string) => updateTaskOp(h.slayDb, { id, status }, NOOP_DEPS)

function waker() {
  const woken: string[][] = []
  const w = createSnoozeWaker({
    db: h.slayDb,
    onWoken: (ids) => woken.push([...ids]),
    setTimer: () => null,
    clearTimer: () => {}
  })
  return {
    woken,
    async look() {
      w.reschedule()
      await w.idle()
    },
    start: () => w.start()
  }
}

describe('updateTask: a snooze on other tasks', () => {
  test('is stored (no time limit) and the task reads as snoozed', async () => {
    const a = await task()
    const b = await task()
    const t = await snooze(b, until('all', [a, done]))
    expect(wakeOnOf(b)).toEqual(until('all', [a, done]))
    expect(rowOf(b).snoozed_until).toBeNull()
    expect(t?.snooze_wake_on).toEqual(until('all', [a, done]))
  })

  test('with a time limit, both are stored', async () => {
    const a = await task()
    const b = await task()
    await snooze(b, until('any', [a, done]), '2099-01-01T00:00:00.000Z')
    expect(rowOf(b).snoozed_until).toBe('2099-01-01T00:00:00.000Z')
    expect(wakeOnOf(b)?.match).toBe('any')
  })

  test('refuses waiting on itself, a missing task, an unknown column, or what is already so', async () => {
    const a = await task('Alpha')
    const b = await task()
    await expect(snooze(b, until('all', [b, done]))).rejects.toThrow(/itself/)
    await expect(snooze(b, until('all', ['nope', done]))).rejects.toThrow(/No task nope/)
    await expect(
      snooze(b, until('all', [a, { kind: 'status', status: 'nowhere' }]))
    ).rejects.toThrow(/Unknown status/)
    await move(a, 'done')
    await expect(snooze(b, until('all', [a, done]))).rejects.toThrow(/"Alpha" is in Done/)
    expect(rowOf(b).snooze_wake_on).toBeNull()
  })

  test('a watch already met is latched at once; the hub alone sets metAt', async () => {
    const a = await task()
    const c = await task()
    const b = await task()
    await move(a, 'done')
    const sent = until('all', [a, done], [c, done])
    sent.watches[1].metAt = 1
    await snooze(b, sent)
    const stored = wakeOnOf(b)!
    expect(stored.watches[0].metAt).toEqual(expect.any(Number))
    expect(stored.watches[1].metAt ?? null).toBeNull()
  })

  test('Unsnooze (snoozedUntil: null) ends it and wakes the task', async () => {
    const a = await task()
    const b = await task()
    await snooze(b, until('all', [a, done]))
    await updateTaskOp(h.slayDb, { id: b, snoozedUntil: null }, NOOP_DEPS)
    expect(rowOf(b)).toMatchObject({ snooze_wake_on: null, needs_attention: 1, acknowledged: 0 })
  })

  test('snoozing to a time replaces the condition (no wake)', async () => {
    const a = await task()
    const b = await task()
    await snooze(b, until('all', [a, done]))
    await updateTaskOp(h.slayDb, { id: b, snoozedUntil: '2099-01-01T00:00:00.000Z' }, NOOP_DEPS)
    expect(rowOf(b)).toMatchObject({ snooze_wake_on: null, needs_attention: 0, acknowledged: 1 })
  })

  test('closing the task clears its snooze', async () => {
    const a = await task()
    const b = await task()
    await snooze(b, until('all', [a, done]))
    await move(b, 'done')
    expect(rowOf(b).snooze_wake_on).toBeNull()
  })
})

describe('the hub wakes a task once the tasks it waits on get there', () => {
  test('a status reached: woken unread and unacknowledged, with why', async () => {
    const a = await task()
    const b = await task()
    await snooze(b, until('all', [a, done]))
    const w = waker()
    await w.look()
    expect(w.woken).toEqual([])
    await move(a, 'done')
    await w.look()
    expect(w.woken).toEqual([[b]])
    const row = rowOf(b)
    expect(row).toMatchObject({ snooze_wake_on: null, needs_attention: 1, acknowledged: 0 })
    expect(JSON.parse(row.snooze_woke_by!)).toEqual({
      at: expect.any(Number),
      reason: 'met',
      taskIds: [a]
    })
  })

  test('all: each one met is latched; it wakes when the last gets there', async () => {
    const a = await task()
    const c = await task()
    const b = await task()
    await snooze(b, until('all', [a, done], [c, done]))
    const w = waker()
    await move(a, 'done')
    await w.look()
    expect(w.woken).toEqual([[b]]) // latched: the row changed, clients hear of it
    expect(wakeOnOf(b)!.watches[0].metAt).toEqual(expect.any(Number))
    await move(a, 'todo') // moved back: still latched
    await move(c, 'done')
    await w.look()
    expect(rowOf(b).snooze_wake_on).toBeNull()
    expect(JSON.parse(rowOf(b).snooze_woke_by!).taskIds).toEqual([a, c])
  })

  test('any: the first one there wakes it', async () => {
    const a = await task()
    const c = await task()
    const b = await task()
    await snooze(b, until('any', [a, done], [c, done]))
    await move(c, 'done')
    await waker().look()
    expect(JSON.parse(rowOf(b).snooze_woke_by!)).toMatchObject({ reason: 'met', taskIds: [c] })
  })

  test('a watched task archived wakes it at once (it can never get there)', async () => {
    const a = await task()
    const b = await task()
    await snooze(b, until('all', [a, done]))
    h.db.prepare("UPDATE tasks SET archived_at = datetime('now') WHERE id = ?").run(a)
    await waker().look()
    expect(JSON.parse(rowOf(b).snooze_woke_by!)).toMatchObject({ reason: 'gone', taskIds: [a] })
  })

  test("an agent state: its main agent stops (the hub's agent facts)", async () => {
    const a = await task()
    const b = await task()
    const states = new Map<string, TerminalState>([[a, 'running']])
    setSnoozeAgentFacts({ mainState: (id) => states.get(id), blocked: () => false })
    await snooze(b, until('all', [a, { kind: 'agent', agent: 'stopped' }]))
    const w = waker()
    await w.look()
    expect(rowOf(b).snooze_wake_on).not.toBeNull()
    states.set(a, 'idle')
    await w.look()
    expect(rowOf(b).snooze_wake_on).toBeNull()
  })

  test('the time limit, reached first, wakes it as a timed snooze (no reason recorded)', async () => {
    const a = await task()
    const b = await task()
    await snooze(b, until('all', [a, done]), '2099-01-01T00:00:00.000Z')
    h.db.prepare("UPDATE tasks SET snoozed_until = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(b)
    await waker().start()
    expect(rowOf(b)).toMatchObject({
      snoozed_until: null,
      snooze_wake_on: null,
      needs_attention: 1
    })
    expect(rowOf(b).snooze_woke_by).toBeNull()
  })

  test('a new snooze drops why it last woke', async () => {
    const a = await task()
    const c = await task()
    const b = await task()
    await snooze(b, until('all', [a, done]))
    await move(a, 'done')
    await waker().look()
    expect(rowOf(b).snooze_woke_by).not.toBeNull()
    await snooze(b, until('all', [c, done]))
    expect(rowOf(b).snooze_woke_by).toBeNull()
  })
})
