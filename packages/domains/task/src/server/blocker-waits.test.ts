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
import { getAllBlockedTaskIdsOp } from './ops/deps-get-all-blocked-ids.js'
import { getBlockerWaitsOp, setBlockerStateOp } from './ops/deps-blocker-waits.js'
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

/** A read, acknowledged task in `todo`. */
async function task(title = 't'): Promise<string> {
  const t = await createTaskOp(h.slayDb, { projectId, title, status: 'todo' }, NOOP_DEPS)
  h.db.prepare('UPDATE tasks SET needs_attention = 0, acknowledged = 1 WHERE id = ?').run(t!.id)
  return t!.id
}
const move = (id: string, status: string) => updateTaskOp(h.slayDb, { id, status }, NOOP_DEPS)
const unread = (id: string) =>
  h.db
    .prepare('SELECT needs_attention, acknowledged, unblocked_by FROM tasks WHERE id = ?')
    .get(id) as {
    needs_attention: number
    acknowledged: number
    unblocked_by: string | null
  }
const blocked = async (id: string) => (await getAllBlockedTaskIdsOp(h.slayDb)).includes(id)

function waker() {
  const changed: string[][] = []
  const w = createSnoozeWaker({
    db: h.slayDb,
    onWoken: (ids) => changed.push([...ids]),
    setTimer: () => null,
    clearTimer: () => {}
  })
  return {
    changed,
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
    expect(unread(b)).toMatchObject({ needs_attention: 1, acknowledged: 0 })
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
