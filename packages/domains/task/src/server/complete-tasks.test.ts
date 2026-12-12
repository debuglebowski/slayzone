/**
 * Marking tasks done — the one path every entry point takes (`completeTasksOp`):
 * the project's done status (or a completed column the caller names), refused while
 * an agent is mid-reply unless forced, and the task's tab closed.
 * Run with: vitest (packages/shared/test-utils/vitest.harness.config.ts).
 */
import crypto from 'node:crypto'
import { afterAll, describe, expect, test } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import { createTaskOp } from './ops/create.js'
import {
  CompletionRefusedError,
  completeTasksOp,
  updateOrCompleteManyTasksOp,
  updateOrCompleteTaskOp
} from './ops/complete.js'

const NOOP_DEPS = { ipcMain: undefined, onMutation: undefined }

const h = await createTestHarness()
afterAll(() => h.cleanup())

/** A project whose completed columns are `shipped` (first) and `closed`. */
const customProject = (): string => {
  const pid = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path, columns_config) VALUES (?, ?, ?, ?, ?)')
    .run(
      pid,
      `C-${pid.slice(0, 4)}`,
      '#000',
      '/tmp/c',
      JSON.stringify([
        { id: 'queue', label: 'Queue', color: 'gray', position: 0, category: 'unstarted' },
        { id: 'doing', label: 'Doing', color: 'blue', position: 1, category: 'started' },
        { id: 'shipped', label: 'Shipped', color: 'green', position: 2, category: 'completed' },
        { id: 'closed', label: 'Closed', color: 'green', position: 3, category: 'completed' },
        { id: 'wontfix', label: 'Wontfix', color: 'slate', position: 4, category: 'canceled' }
      ])
    )
  return pid
}
const defaultProject = (): string => {
  const pid = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
    .run(pid, `P-${pid.slice(0, 4)}`, '#000', '/tmp/p')
  return pid
}
const newTask = async (projectId: string): Promise<string> =>
  (await createTaskOp(h.slayDb, { projectId, title: 't' }, NOOP_DEPS))!.id
const statusOf = (id: string): string =>
  (h.db.prepare('SELECT status FROM tasks WHERE id = ?').get(id) as { status: string }).status

describe('completeTasksOp', () => {
  test("moves each task to its own project's done status", async () => {
    const a = await newTask(defaultProject())
    const b = await newTask(customProject())
    const { tasks } = await completeTasksOp(h.slayDb, { ids: [a, b] }, NOOP_DEPS)
    expect(statusOf(a)).toBe('done')
    expect(statusOf(b)).toBe('shipped')
    expect(tasks.map((t) => t.status)).toEqual(['done', 'shipped'])
  })

  test('a completed column the caller names (a drag into it) is kept', async () => {
    const id = await newTask(customProject())
    await completeTasksOp(h.slayDb, { ids: [id], status: 'closed' }, NOOP_DEPS)
    expect(statusOf(id)).toBe('closed')
  })

  test('a named column that is not a completed one is refused, nothing written', async () => {
    const id = await newTask(customProject())
    await expect(
      completeTasksOp(h.slayDb, { ids: [id], status: 'doing' }, NOOP_DEPS)
    ).rejects.toThrow(/not a completed status/)
    expect(statusOf(id)).toBe('queue')
  })

  test('refused while an agent is mid-reply, nothing written; forced: done', async () => {
    const pid = defaultProject()
    const busy = await newTask(pid)
    const idle = await newTask(pid)
    const deps = {
      ...NOOP_DEPS,
      midReplySessionIds: async (taskId: string) => (taskId === busy ? [`${busy}:${busy}`] : [])
    }
    const refusal = await completeTasksOp(h.slayDb, { ids: [idle, busy] }, deps).catch(
      (e: unknown) => e
    )
    expect(refusal).toBeInstanceOf(CompletionRefusedError)
    expect((refusal as CompletionRefusedError).busy).toEqual([
      { taskId: busy, sessionIds: [`${busy}:${busy}`] }
    ])
    expect(statusOf(busy)).toBe('backlog')
    expect(statusOf(idle)).toBe('backlog')

    await completeTasksOp(h.slayDb, { ids: [idle, busy], force: true }, deps)
    expect(statusOf(busy)).toBe('done')
    expect(statusOf(idle)).toBe('done')
  })

  test("closes each task's tab, and says whether it could", async () => {
    const pid = defaultProject()
    const a = await newTask(pid)
    const b = await newTask(pid)
    const closed: string[] = []
    const r = await completeTasksOp(
      h.slayDb,
      { ids: [a, b] },
      { ...NOOP_DEPS, closeTaskTab: (id: string) => void closed.push(id) }
    )
    expect(closed).toEqual([a, b])
    expect(r.closed).toBe(true)

    const c = await newTask(pid)
    expect((await completeTasksOp(h.slayDb, { ids: [c] }, NOOP_DEPS)).closed).toBe(false)
  })

  test('close: false keeps the tab', async () => {
    const id = await newTask(defaultProject())
    const closed: string[] = []
    await completeTasksOp(
      h.slayDb,
      { ids: [id], close: false },
      { ...NOOP_DEPS, closeTaskTab: (t: string) => void closed.push(t) }
    )
    expect(closed).toEqual([])
    expect(statusOf(id)).toBe('done')
  })

  test('an unknown id is refused before anything is written', async () => {
    const id = await newTask(defaultProject())
    await expect(
      completeTasksOp(h.slayDb, { ids: [id, crypto.randomUUID()] }, NOOP_DEPS)
    ).rejects.toThrow(/Task not found/)
    expect(statusOf(id)).toBe('backlog')
  })
})

describe('updateOrCompleteTaskOp: an update into a completed column is a mark done', () => {
  test('completed status: guarded, tab closed, the rest of the update kept', async () => {
    const id = await newTask(customProject())
    const closed: string[] = []
    const deps = {
      ...NOOP_DEPS,
      closeTaskTab: (t: string) => void closed.push(t),
      midReplySessionIds: async () => ['s1']
    }
    await expect(updateOrCompleteTaskOp(h.slayDb, { id, status: 'closed' }, deps)).rejects.toThrow(
      CompletionRefusedError
    )
    expect(statusOf(id)).toBe('queue')

    const t = await updateOrCompleteTaskOp(
      h.slayDb,
      { id, status: 'closed', title: 'renamed' },
      deps,
      { force: true }
    )
    expect(t?.status).toBe('closed')
    expect(t?.title).toBe('renamed')
    expect(closed).toEqual([id])
  })

  test('any other status is a plain update: no guard, no close', async () => {
    const id = await newTask(customProject())
    const closed: string[] = []
    const t = await updateOrCompleteTaskOp(
      h.slayDb,
      { id, status: 'doing' },
      {
        ...NOOP_DEPS,
        closeTaskTab: (x: string) => void closed.push(x),
        midReplySessionIds: async () => ['s1']
      }
    )
    expect(t?.status).toBe('doing')
    expect(closed).toEqual([])
  })
})

describe('updateOrCompleteManyTasksOp', () => {
  test('closes the tabs of the tasks it completes, guards them first', async () => {
    const pid = customProject()
    const a = await newTask(pid)
    const b = await newTask(pid)
    await updateOrCompleteTaskOp(h.slayDb, { id: b, status: 'closed' }, NOOP_DEPS)
    const closed: string[] = []
    const deps = {
      ...NOOP_DEPS,
      closeTaskTab: (t: string) => void closed.push(t),
      midReplySessionIds: async (t: string) => (t === a ? ['s1'] : [])
    }
    await expect(
      updateOrCompleteManyTasksOp(h.slayDb, { ids: [a, b], updates: { status: 'closed' } }, deps)
    ).rejects.toThrow(CompletionRefusedError)
    expect(statusOf(a)).toBe('queue')

    await updateOrCompleteManyTasksOp(
      h.slayDb,
      { ids: [a, b], updates: { status: 'closed' } },
      deps,
      { force: true }
    )
    expect([statusOf(a), statusOf(b)]).toEqual(['closed', 'closed'])
    // b was already closed: not a new completion, its tab is left alone.
    expect(closed).toEqual([a])
  })

  test('a non-completed status closes nothing', async () => {
    const a = await newTask(customProject())
    const closed: string[] = []
    await updateOrCompleteManyTasksOp(
      h.slayDb,
      { ids: [a], updates: { status: 'doing' } },
      { ...NOOP_DEPS, closeTaskTab: (t: string) => void closed.push(t) }
    )
    expect(statusOf(a)).toBe('doing')
    expect(closed).toEqual([])
  })
})
