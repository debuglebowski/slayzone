/**
 * "Blocked by" that clears itself (blocker-wait.ts in @slayzone/task-contracts): a link
 * waits for a state of its blocker (default done); the hub's waker marks it met when
 * the blocker gets there, and when the task's last link clears makes the task unread,
 * recording why. Run with: vitest (packages/shared/test-utils/vitest.harness.config.ts).
 */
import crypto from 'node:crypto'
import { afterAll, afterEach, describe, expect, test } from 'vitest'
import type { TerminalState } from '@slayzone/terminal-contracts'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import { createTaskOp } from './ops/create.js'
import { updateTaskOp } from './ops/update.js'
import { addBlockerOp } from './ops/deps-add-blocker.js'
import { setBlockersOp } from './ops/deps-set-blockers.js'
import { removeBlockerOp } from './ops/deps-remove-blocker.js'
import { getAllBlockedTaskIdsOp } from './ops/deps-get-all-blocked-ids.js'
import {
  getBlockerWaitsOp,
  setBlockerStateOp,
  setBlockerWaitsOp
} from './ops/deps-blocker-waits.js'
import { createSnoozeWaker } from './snooze-wake.js'
import { setSnoozeAgentFacts } from './snooze-condition.js'

const NOOP_DEPS = { ipcMain: undefined, onMutation: undefined } as never

const h = await createTestHarness()
afterAll(() => h.cleanup())
afterEach(() => setSnoozeAgentFacts(null))

const projectId = (() => {
  const id = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
    .run(id, 'P', '#000', '/tmp/p')
  return id
})()

/** A read task in `todo`. */
async function task(title = 't'): Promise<string> {
  const t = await createTaskOp(h.slayDb, { projectId, title, status: 'todo' }, NOOP_DEPS)
  h.db.prepare('UPDATE tasks SET needs_attention = 0 WHERE id = ?').run(t!.id)
  return t!.id
}
const move = (id: string, status: string) => updateTaskOp(h.slayDb, { id, status }, NOOP_DEPS)
const unread = (id: string) =>
  h.db.prepare('SELECT needs_attention, unblocked_by FROM tasks WHERE id = ?').get(id) as {
    needs_attention: number
    unblocked_by: string | null
  }
const blocked = async (id: string) => (await getAllBlockedTaskIdsOp(h.slayDb)).includes(id)

function waker() {
  const changed: string[][] = []
  const timers: number[] = []
  const w = createSnoozeWaker({
    db: h.slayDb,
    onWoken: (ids) => changed.push([...ids]),
    setTimer: (_fn, ms) => {
      timers.push(ms)
      return null
    },
    clearTimer: () => {}
  })
  return {
    changed,
    timers,
    async look() {
      w.reschedule()
      await w.idle()
    }
  }
}

describe('blocker links', () => {
  test('a new link waits for the blocker to be done, unless told otherwise', async () => {
    const a = await task()
    const b = await task()
    const c = await task()
    await addBlockerOp(h.slayDb, b, a)
    await addBlockerOp(h.slayDb, b, c, {}, { kind: 'agent', agent: 'stopped' })
    const waits = await getBlockerWaitsOp(h.slayDb, b)
    expect(waits).toHaveLength(2)
    expect(waits).toEqual(
      expect.arrayContaining([
        { blockerTaskId: a, state: { kind: 'category', category: 'completed' }, metAt: null },
        { blockerTaskId: c, state: { kind: 'agent', agent: 'stopped' }, metAt: null }
      ])
    )
    expect(await blocked(b)).toBe(true)
  })

  test('a blocker already there: the link is met at once, and does not block', async () => {
    const a = await task()
    const b = await task()
    await move(a, 'done')
    await addBlockerOp(h.slayDb, b, a)
    expect((await getBlockerWaitsOp(h.slayDb, b))[0].metAt).toEqual(expect.any(Number))
    expect(await blocked(b)).toBe(false)
  })

  test('an unknown column is refused', async () => {
    const a = await task()
    const b = await task()
    await expect(
      addBlockerOp(h.slayDb, b, a, {}, { kind: 'status', status: 'nowhere' })
    ).rejects.toThrow(/Unknown status/)
  })

  test('changing what a link waits for re-arms it', async () => {
    const a = await task()
    const b = await task()
    await move(a, 'done')
    await addBlockerOp(h.slayDb, b, a)
    await setBlockerStateOp(h.slayDb, b, a, { kind: 'status', status: 'in_progress' })
    const [w] = await getBlockerWaitsOp(h.slayDb, b)
    expect(w).toEqual({
      blockerTaskId: a,
      state: { kind: 'status', status: 'in_progress' },
      metAt: null
    })
    expect(await blocked(b)).toBe(true)
  })

  test('set keeps the links it keeps as they are', async () => {
    const a = await task()
    const c = await task()
    const b = await task()
    await addBlockerOp(h.slayDb, b, a, {}, { kind: 'agent', agent: 'running' })
    await setBlockersOp(h.slayDb, b, [a, c])
    const waits = await getBlockerWaitsOp(h.slayDb, b)
    // Tasks made in the same ms order by random id: compare as a set.
    expect(new Map(waits.map((w) => [w.blockerTaskId, w.state.kind]))).toEqual(
      new Map([
        [a, 'agent'],
        [c, 'category']
      ])
    )
  })
})

describe('the hub clears blockers', () => {
  test('the last blocker done: unblocked, unread, and why', async () => {
    const a = await task('Alpha')
    const c = await task('Gamma')
    const b = await task()
    await addBlockerOp(h.slayDb, b, a)
    await addBlockerOp(h.slayDb, b, c)
    const w = waker()
    await move(a, 'done')
    await w.look()
    expect(await blocked(b)).toBe(true)
    expect(unread(b).needs_attention).toBe(0)
    await move(c, 'done')
    await w.look()
    expect(await blocked(b)).toBe(false)
    expect(unread(b)).toMatchObject({ needs_attention: 1 })
    expect(JSON.parse(unread(b).unblocked_by!)).toEqual({
      at: expect.any(Number),
      reason: 'met',
      taskIds: [c]
    })
    expect(w.changed.flat()).toContain(b)
  })

  test('met stays met: the blocker reopened does not block again', async () => {
    const a = await task()
    const b = await task()
    await addBlockerOp(h.slayDb, b, a)
    const w = waker()
    await move(a, 'done')
    await w.look()
    await move(a, 'todo')
    await w.look()
    expect(await blocked(b)).toBe(false)
  })

  test('still blocked by hand: the links clear, the task stays blocked and is not woken', async () => {
    const a = await task()
    const b = await task()
    await addBlockerOp(h.slayDb, b, a)
    await updateTaskOp(h.slayDb, { id: b, isBlocked: true }, NOOP_DEPS)
    const w = waker()
    await move(a, 'done')
    await w.look()
    expect(await blocked(b)).toBe(true)
    expect(unread(b).needs_attention).toBe(0)
  })

  test("a blocker's agent stopping clears it", async () => {
    const a = await task()
    const b = await task()
    await addBlockerOp(h.slayDb, b, a, {}, { kind: 'agent', agent: 'stopped' })
    let state: TerminalState | undefined = 'running'
    setSnoozeAgentFacts({ mainState: (id) => (id === a ? state : undefined), blocked: () => false })
    const w = waker()
    await w.look()
    expect(await blocked(b)).toBe(true)
    state = 'idle'
    await w.look()
    expect(await blocked(b)).toBe(false)
  })

  test('a blocker archived: cleared, the reason says so', async () => {
    const a = await task()
    const b = await task()
    await addBlockerOp(h.slayDb, b, a)
    h.db.prepare("UPDATE tasks SET archived_at = datetime('now') WHERE id = ?").run(a)
    const w = waker()
    await w.look()
    expect(await blocked(b)).toBe(false)
    expect(JSON.parse(unread(b).unblocked_by!).reason).toBe('gone')
  })

  test('a link from before blockers cleared themselves clears quietly', async () => {
    const a = await task()
    const b = await task()
    h.db.prepare('INSERT INTO task_dependencies (task_id, blocks_task_id) VALUES (?, ?)').run(a, b)
    await move(a, 'done')
    const w = waker()
    await w.look()
    expect(await blocked(b)).toBe(false)
    expect(unread(b)).toMatchObject({ needs_attention: 0, unblocked_by: null })
  })

  test('a new blocker clears the last reason', async () => {
    const a = await task()
    const c = await task()
    const b = await task()
    await addBlockerOp(h.slayDb, b, a)
    const w = waker()
    await move(a, 'done')
    await w.look()
    expect(unread(b).unblocked_by).not.toBeNull()
    await addBlockerOp(h.slayDb, b, c)
    expect(unread(b).unblocked_by).toBeNull()
  })
})

describe('the blocked popover writes the links', () => {
  test('the unmet links become exactly these; met ones stay as they are', async () => {
    const a = await task()
    const c = await task()
    const d = await task()
    const b = await task()
    await move(a, 'done')
    await addBlockerOp(h.slayDb, b, a)
    await addBlockerOp(h.slayDb, b, c)
    await setBlockerWaitsOp(h.slayDb, b, [
      { blockerTaskId: d, state: { kind: 'agent', agent: 'stopped' } }
    ])
    const waits = await getBlockerWaitsOp(h.slayDb, b)
    expect(new Map(waits.map((w) => [w.blockerTaskId, w.metAt === null]))).toEqual(
      new Map([
        [a, false],
        [d, true]
      ])
    )
    expect(await blocked(b)).toBe(true)
  })

  test('none: the unmet links go, the met ones stay', async () => {
    const a = await task()
    const c = await task()
    const b = await task()
    await move(a, 'done')
    await addBlockerOp(h.slayDb, b, a)
    await addBlockerOp(h.slayDb, b, c)
    await setBlockerWaitsOp(h.slayDb, b, [])
    expect((await getBlockerWaitsOp(h.slayDb, b)).map((w) => w.blockerTaskId)).toEqual([a])
    expect(await blocked(b)).toBe(false)
  })

  test('refused when every task picked is there already (it would never block)', async () => {
    const a = await task('Alpha')
    const b = await task()
    await move(a, 'done')
    await expect(
      setBlockerWaitsOp(h.slayDb, b, [{ blockerTaskId: a }], {}, { refuseMet: true })
    ).rejects.toThrow('Alpha is done already')
    expect(await getBlockerWaitsOp(h.slayDb, b)).toEqual([])
  })
})

describe('a block by hand that lifts at a time', () => {
  const state = (id: string) =>
    h.db
      .prepare(
        'SELECT is_blocked, blocked_comment, blocked_until, needs_attention, unblocked_by FROM tasks WHERE id = ?'
      )
      .get(id) as {
      is_blocked: number
      blocked_comment: string | null
      blocked_until: string | null
      needs_attention: number
      unblocked_by: string | null
    }
  const iso = (msFromNow: number) => new Date(Date.now() + msFromNow).toISOString()

  test('unblocking clears the time', async () => {
    const b = await task()
    await updateTaskOp(h.slayDb, { id: b, isBlocked: true, blockedUntil: iso(60_000) }, NOOP_DEPS)
    expect(state(b).blocked_until).not.toBeNull()
    await updateTaskOp(h.slayDb, { id: b, isBlocked: false }, NOOP_DEPS)
    expect(state(b).blocked_until).toBeNull()
  })

  test('not yet: still blocked, the waker waits for it', async () => {
    const b = await task()
    await updateTaskOp(
      h.slayDb,
      { id: b, isBlocked: true, blockedUntil: iso(3_600_000) },
      NOOP_DEPS
    )
    const w = waker()
    await w.look()
    expect(state(b).is_blocked).toBe(1)
    expect(w.timers.at(-1)).toBeGreaterThan(3_500_000)
    expect(w.timers.at(-1)).toBeLessThanOrEqual(3_600_000)
  })

  test('the time comes: unblocked, its note gone, unread, and why', async () => {
    const b = await task()
    await updateTaskOp(
      h.slayDb,
      { id: b, isBlocked: true, blockedComment: 'waiting on legal', blockedUntil: iso(60_000) },
      NOOP_DEPS
    )
    h.db.prepare('UPDATE tasks SET blocked_until = ? WHERE id = ?').run(iso(-1000), b)
    const w = waker()
    await w.look()
    expect(state(b)).toMatchObject({
      is_blocked: 0,
      blocked_comment: null,
      blocked_until: null,
      needs_attention: 1
    })
    expect(JSON.parse(state(b).unblocked_by!)).toEqual({
      at: expect.any(Number),
      reason: 'time',
      taskIds: []
    })
    expect(await blocked(b)).toBe(false)
    expect(w.changed.flat()).toContain(b)
  })

  test('the time comes while a link still blocks: the flag lifts, the task stays blocked', async () => {
    const a = await task()
    const b = await task()
    await addBlockerOp(h.slayDb, b, a)
    await updateTaskOp(h.slayDb, { id: b, isBlocked: true, blockedUntil: iso(60_000) }, NOOP_DEPS)
    h.db.prepare('UPDATE tasks SET blocked_until = ? WHERE id = ?').run(iso(-1000), b)
    const w = waker()
    await w.look()
    expect(state(b)).toMatchObject({ is_blocked: 0, blocked_until: null, needs_attention: 0 })
    expect(await blocked(b)).toBe(true)
  })

  test('blocked on tasks with a fallback time: the time comes, the waits drop, unblocked', async () => {
    const a = await task()
    const c = await task()
    const b = await task()
    await setBlockerWaitsOp(h.slayDb, b, [{ blockerTaskId: a }, { blockerTaskId: c }])
    await updateTaskOp(h.slayDb, { id: b, blockedUntil: iso(60_000) }, NOOP_DEPS)
    const w = waker()
    await w.look()
    expect(await blocked(b)).toBe(true)
    expect(state(b).needs_attention).toBe(0)
    h.db.prepare('UPDATE tasks SET blocked_until = ? WHERE id = ?').run(iso(-1000), b)
    await w.look()
    expect(state(b)).toMatchObject({ is_blocked: 0, blocked_until: null, needs_attention: 1 })
    expect(JSON.parse(state(b).unblocked_by!)).toMatchObject({ reason: 'time' })
    expect(await blocked(b)).toBe(false)
    expect(
      h.db.prepare('SELECT COUNT(*) AS n FROM task_dependencies WHERE blocks_task_id = ?').get(b)
    ).toEqual({ n: 0 })
  })

  test('blocked on tasks that get there first: the fallback time goes with the block', async () => {
    const a = await task()
    const b = await task()
    await setBlockerWaitsOp(h.slayDb, b, [{ blockerTaskId: a }])
    await updateTaskOp(h.slayDb, { id: b, blockedUntil: iso(60_000) }, NOOP_DEPS)
    await move(a, 'done')
    await waker().look()
    expect(state(b)).toMatchObject({ blocked_until: null, needs_attention: 1 })
  })
})

describe('unblocked by the hub: the note goes with the block', () => {
  test('the last link clears: the blocked note is cleared', async () => {
    const a = await task()
    const b = await task()
    await addBlockerOp(h.slayDb, b, a)
    await updateTaskOp(h.slayDb, { id: b, blockedComment: 'until Alpha ships' }, NOOP_DEPS)
    const w = waker()
    await move(a, 'done')
    await w.look()
    expect(unread(b).needs_attention).toBe(1)
    expect(
      (
        h.db.prepare('SELECT blocked_comment FROM tasks WHERE id = ?').get(b) as {
          blocked_comment: string | null
        }
      ).blocked_comment
    ).toBeNull()
  })
})

describe('blocking reads it, unblocking by hand asks for you again', () => {
  /** An unread task. */
  const waiting = async (): Promise<string> => {
    const id = await task()
    h.db.prepare('UPDATE tasks SET needs_attention = 1 WHERE id = ?').run(id)
    return id
  }

  test('a blocker added: read', async () => {
    const a = await task()
    const b = await waiting()
    await addBlockerOp(h.slayDb, b, a)
    expect(unread(b)).toMatchObject({ needs_attention: 0 })
  })

  test('a new task blocked by a link or by hand is touched: no longer new', async () => {
    const untouched = (id: string) =>
      (h.db.prepare('SELECT untouched FROM tasks WHERE id = ?').get(id) as { untouched: number })
        .untouched
    const a = await task()
    const b = await waiting()
    const c = await waiting()
    h.db.prepare('UPDATE tasks SET untouched = 1 WHERE id IN (?, ?)').run(b, c)
    await addBlockerOp(h.slayDb, b, a)
    await updateTaskOp(h.slayDb, { id: c, isBlocked: true }, NOOP_DEPS)
    expect([untouched(b), untouched(c)]).toEqual([0, 0])
  })

  test('a blocker already there blocks nothing: left as it was', async () => {
    const a = await task()
    const b = await waiting()
    await move(a, 'done')
    await addBlockerOp(h.slayDb, b, a)
    expect(unread(b)).toMatchObject({ needs_attention: 1 })
  })

  test('blocked by hand: read; unblocked by hand: unread again', async () => {
    const b = await waiting()
    await updateTaskOp(h.slayDb, { id: b, isBlocked: true }, NOOP_DEPS)
    expect(unread(b)).toMatchObject({ needs_attention: 0 })
    await updateTaskOp(h.slayDb, { id: b, isBlocked: false }, NOOP_DEPS)
    expect(unread(b)).toMatchObject({ needs_attention: 1 })
  })

  test('the last blocker removed: unread again; one of two: still blocked, still read', async () => {
    const a = await task()
    const c = await task()
    const b = await task()
    await setBlockersOp(h.slayDb, b, [a, c])
    await removeBlockerOp(h.slayDb, b, a)
    expect(unread(b)).toMatchObject({ needs_attention: 0 })
    await removeBlockerOp(h.slayDb, b, c)
    expect(unread(b)).toMatchObject({ needs_attention: 1 })
  })

  test('the flag lifted while a blocker still waits: still blocked, nothing changes', async () => {
    const a = await task()
    const b = await task()
    await addBlockerOp(h.slayDb, b, a)
    await updateTaskOp(h.slayDb, { id: b, isBlocked: true }, NOOP_DEPS)
    await updateTaskOp(h.slayDb, { id: b, isBlocked: false }, NOOP_DEPS)
    expect(unread(b)).toMatchObject({ needs_attention: 0 })
  })

  test('the popover clearing every wait: unread again', async () => {
    const a = await task()
    const b = await task()
    await setBlockerWaitsOp(h.slayDb, b, [{ blockerTaskId: a }])
    await setBlockerWaitsOp(h.slayDb, b, [])
    expect(unread(b)).toMatchObject({ needs_attention: 1 })
  })
})

describe('blocked until any blocker gets there', () => {
  const match = (id: string) =>
    (
      h.db.prepare('SELECT blocker_match FROM tasks WHERE id = ?').get(id) as {
        blocker_match: string | null
      }
    ).blocker_match

  test('the first one there unblocks; the others count as cleared', async () => {
    const a = await task()
    const c = await task()
    const b = await task()
    await setBlockerWaitsOp(
      h.slayDb,
      b,
      [{ blockerTaskId: a }, { blockerTaskId: c }],
      {},
      {
        match: 'any'
      }
    )
    expect(match(b)).toBe('any')
    const w = waker()
    await move(a, 'done')
    await w.look()
    expect(await blocked(b)).toBe(false)
    expect(unread(b).needs_attention).toBe(1)
    expect(JSON.parse(unread(b).unblocked_by!)).toMatchObject({ reason: 'met', taskIds: [a] })
    expect((await getBlockerWaitsOp(h.slayDb, b)).every((x) => x.metAt !== null)).toBe(true)
  })

  test('all (the default): one there is not enough', async () => {
    const a = await task()
    const c = await task()
    const b = await task()
    await setBlockerWaitsOp(h.slayDb, b, [{ blockerTaskId: a }, { blockerTaskId: c }])
    expect(match(b)).toBeNull()
    const w = waker()
    await move(a, 'done')
    await w.look()
    expect(await blocked(b)).toBe(true)
  })

  test('any, with one there already: refused (it would never block)', async () => {
    const a = await task()
    const c = await task()
    const b = await task()
    await move(a, 'done')
    await expect(
      setBlockerWaitsOp(
        h.slayDb,
        b,
        [{ blockerTaskId: a }, { blockerTaskId: c }],
        {},
        {
          match: 'any',
          refuseMet: true
        }
      )
    ).rejects.toThrow(/already/)
  })

  test('back to all: stored as the default', async () => {
    const a = await task()
    const b = await task()
    await setBlockerWaitsOp(h.slayDb, b, [{ blockerTaskId: a }], {}, { match: 'any' })
    await setBlockerWaitsOp(h.slayDb, b, [{ blockerTaskId: a }], {}, { match: 'all' })
    expect(match(b)).toBeNull()
  })
})
