/**
 * The task actions taken by name — Back to Todo, Blocked, Snooze, Archive — one op each,
 * which every entry point calls (app, mobile, CLI, REST, MCP). What each does to the
 * rest of the task (attention, the note, the time a block lifts, the tab) is the op's.
 * Run with: vitest (packages/shared/test-utils/vitest.harness.config.ts).
 */
import crypto from 'node:crypto'
import { afterAll, describe, expect, test } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import { archiveTaskIfIdleOp, archiveTasksOp } from './ops/archive-many.js'
import { archiveTaskOp } from './ops/archive.js'
import { createTaskOp } from './ops/create.js'
import { configureTaskRuntimeAdapters, InvalidTaskUpdateError } from './ops/shared.js'
import {
  acknowledgeTasksOp,
  backToTodoTasksOp,
  setTasksBlockedOp,
  snoozeTasksOp
} from './ops/task-actions.js'

const NOOP_DEPS = { ipcMain: undefined, onMutation: undefined }

const h = await createTestHarness()
afterAll(() => h.cleanup())
const root = h.tmpDir()
configureTaskRuntimeAdapters({
  getDataRoot: () => root,
  killPtysByTaskId: () => {},
  removeTaskProcesses: () => {},
  worktreeRootForTask: async () => null
})

const project = (columns?: unknown): string => {
  const pid = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path, columns_config) VALUES (?, ?, ?, ?, ?)')
    .run(pid, `P-${pid.slice(0, 4)}`, '#000', '/tmp/p', columns ? JSON.stringify(columns) : null)
  return pid
}
const newTask = async (projectId: string, parentId?: string): Promise<string> =>
  (await createTaskOp(
    h.slayDb,
    { projectId, title: 't', ...(parentId ? { parentId } : {}) },
    NOOP_DEPS
  ))!.id
type Row = {
  status: string
  needs_attention: number
  untouched: number
  is_blocked: number
  blocked_comment: string | null
  blocked_until: string | null
  snoozed_until: string | null
  archived_at: string | null
}
const row = (id: string): Row =>
  h.db
    .prepare(
      'SELECT status, needs_attention, untouched, is_blocked, blocked_comment, blocked_until, snoozed_until, archived_at FROM tasks WHERE id = ?'
    )
    .get(id) as Row
const needsYou = (id: string) =>
  h.db.prepare('UPDATE tasks SET needs_attention = 1 WHERE id = ?').run(id)
const setStatus = (id: string, status: string) =>
  h.db.prepare('UPDATE tasks SET status = ? WHERE id = ?').run(status, id)
const ahead = (ms: number) => new Date(Date.now() + ms).toISOString()

describe('acknowledgeTasksOp (retired: an older app or CLI)', () => {
  test('only reads the task, for every id', async () => {
    const pid = project()
    const [a, b] = [await newTask(pid), await newTask(pid)]
    for (const id of [a, b]) {
      setStatus(id, 'in_progress')
      needsYou(id)
    }
    const tasks = await acknowledgeTasksOp(h.slayDb, { ids: [a, b, a] }, NOOP_DEPS)
    expect(tasks.map((t) => t.id).sort()).toEqual([a, b].sort())
    for (const id of [a, b])
      expect(row(id)).toMatchObject({ status: 'in_progress', needs_attention: 0, untouched: 0 })
  })
})

describe('backToTodoTasksOp', () => {
  test("moves each task to its project's Todo column, and reads it", async () => {
    const pid = project()
    const [a, b] = [await newTask(pid), await newTask(pid)]
    setStatus(a, 'in_progress')
    setStatus(b, 'review')
    needsYou(a)
    const tasks = await backToTodoTasksOp(h.slayDb, { ids: [a, b, a] }, NOOP_DEPS)
    expect(tasks.map((t) => t.id).sort()).toEqual([a, b].sort())
    for (const id of [a, b])
      expect(row(id)).toMatchObject({ status: 'todo', needs_attention: 0, untouched: 0 })
  })

  test('each project its own Todo: an unstarted column, else the backlog', async () => {
    const custom = project([
      { id: 'later', label: 'Later', color: 'gray', position: 0, category: 'backlog' },
      { id: 'queued', label: 'Queued', color: 'blue', position: 1, category: 'unstarted' },
      { id: 'doing', label: 'Doing', color: 'yellow', position: 2, category: 'started' },
      { id: 'shipped', label: 'Shipped', color: 'green', position: 3, category: 'completed' }
    ])
    const noTodo = project([
      { id: 'later', label: 'Later', color: 'gray', position: 0, category: 'backlog' },
      { id: 'doing', label: 'Doing', color: 'yellow', position: 1, category: 'started' },
      { id: 'shipped', label: 'Shipped', color: 'green', position: 2, category: 'completed' }
    ])
    const [a, b] = [await newTask(custom), await newTask(noTodo)]
    setStatus(a, 'doing')
    setStatus(b, 'doing')
    await backToTodoTasksOp(h.slayDb, { ids: [a, b] }, NOOP_DEPS)
    expect(row(a).status).toBe('queued')
    expect(row(b).status).toBe('later')
  })

  test('an unknown id is skipped, the rest still move', async () => {
    const id = await newTask(project())
    setStatus(id, 'in_progress')
    const tasks = await backToTodoTasksOp(h.slayDb, { ids: ['nope', id] }, NOOP_DEPS)
    expect(tasks.map((t) => t.id)).toEqual([id])
    expect(row(id).status).toBe('todo')
  })
})

describe('setTasksBlockedOp', () => {
  test('blocking writes note and time, and reads the task', async () => {
    const id = await newTask(project())
    needsYou(id)
    const until = ahead(3_600_000)
    await setTasksBlockedOp(
      h.slayDb,
      { ids: [id], blocked: true, comment: 'waiting on Bo', until },
      NOOP_DEPS
    )
    expect(row(id)).toMatchObject({
      is_blocked: 1,
      blocked_comment: 'waiting on Bo',
      blocked_until: until,
      needs_attention: 0,
      untouched: 0
    })
  })

  test('unblocking drops the note and the time, and asks for you again', async () => {
    const id = await newTask(project())
    await setTasksBlockedOp(
      h.slayDb,
      { ids: [id], blocked: true, comment: 'n', until: ahead(60_000) },
      NOOP_DEPS
    )
    await setTasksBlockedOp(h.slayDb, { ids: [id], blocked: false, comment: 'ignored' }, NOOP_DEPS)
    expect(row(id)).toMatchObject({
      is_blocked: 0,
      blocked_comment: null,
      blocked_until: null,
      needs_attention: 1
    })
  })

  test('blocking again without a note keeps the note', async () => {
    const id = await newTask(project())
    await setTasksBlockedOp(h.slayDb, { ids: [id], blocked: true, comment: 'keep' }, NOOP_DEPS)
    await setTasksBlockedOp(h.slayDb, { ids: [id], blocked: true }, NOOP_DEPS)
    expect(row(id).blocked_comment).toBe('keep')
  })

  test('a time that is no time is refused', async () => {
    const id = await newTask(project())
    await expect(
      setTasksBlockedOp(h.slayDb, { ids: [id], blocked: true, until: 'soon' }, NOOP_DEPS)
    ).rejects.toBeInstanceOf(InvalidTaskUpdateError)
    expect(row(id).is_blocked).toBe(0)
  })
})

describe('snoozeTasksOp', () => {
  test('snoozes until a time ahead', async () => {
    const id = await newTask(project())
    const until = ahead(3_600_000)
    await snoozeTasksOp(h.slayDb, { ids: [id], until }, NOOP_DEPS)
    expect(row(id).snoozed_until).toBe(until)
  })

  test('a past or invalid time is refused', async () => {
    const id = await newTask(project())
    await expect(
      snoozeTasksOp(
        h.slayDb,
        { ids: [id], until: new Date(Date.now() - 1000).toISOString() },
        NOOP_DEPS
      )
    ).rejects.toBeInstanceOf(InvalidTaskUpdateError)
    await expect(
      snoozeTasksOp(h.slayDb, { ids: [id], until: 'x' }, NOOP_DEPS)
    ).rejects.toBeInstanceOf(InvalidTaskUpdateError)
    expect(row(id).snoozed_until).toBeNull()
  })

  test('unsnooze wakes the task: Needs you', async () => {
    const id = await newTask(project())
    await snoozeTasksOp(h.slayDb, { ids: [id], until: ahead(3_600_000) }, NOOP_DEPS)
    h.db.prepare('UPDATE tasks SET needs_attention = 0 WHERE id = ?').run(id)
    await snoozeTasksOp(h.slayDb, { ids: [id], until: null }, NOOP_DEPS)
    expect(row(id)).toMatchObject({ snoozed_until: null, needs_attention: 1 })
  })
})

describe('archiveTasksOp', () => {
  test('archives each task and its open subtasks, and closes every tab', async () => {
    const pid = project()
    const parent = await newTask(pid)
    const child = await newTask(pid, parent)
    const other = await newTask(pid)
    const closed: string[] = []
    const tasks = await archiveTasksOp(
      h.slayDb,
      { ids: [parent, other] },
      { ...NOOP_DEPS, closeTaskTab: (id) => closed.push(id) }
    )
    expect(tasks.map((t) => t.id)).toEqual([parent, other])
    for (const id of [parent, child, other]) expect(row(id).archived_at).not.toBeNull()
    expect(closed.sort()).toEqual([parent, child, other].sort())
  })

  test('an already archived subtask keeps its archive time', async () => {
    const pid = project()
    const parent = await newTask(pid)
    const child = await newTask(pid, parent)
    h.db.prepare("UPDATE tasks SET archived_at = '2020-01-01 00:00:00' WHERE id = ?").run(child)
    await archiveTasksOp(h.slayDb, { ids: [parent] }, NOOP_DEPS)
    expect(row(child).archived_at).toBe('2020-01-01 00:00:00')
  })

  test('archiveTaskOp archives one task, closes its tab, answers it', async () => {
    const id = await newTask(project())
    const closed: string[] = []
    const task = await archiveTaskOp(h.slayDb, id, {
      ...NOOP_DEPS,
      closeTaskTab: (t) => closed.push(t)
    })
    expect(task?.id).toBe(id)
    expect(task?.archived_at).not.toBeNull()
    expect(closed).toEqual([id])
  })
})

describe('archiveTaskIfIdleOp (an issue closed on its provider)', () => {
  test('archives when no agent is mid-reply', async () => {
    const id = await newTask(project())
    const closed: string[] = []
    const out = await archiveTaskIfIdleOp(h.slayDb, id, {
      ...NOOP_DEPS,
      midReplySessionIds: async () => [],
      closeTaskTab: (t) => closed.push(t)
    })
    expect(out).toBe('archived')
    expect(row(id).archived_at).not.toBeNull()
    expect(closed).toEqual([id])
  })

  test("leaves the task while its agent, or a subtask's, is mid-reply", async () => {
    const pid = project()
    const parent = await newTask(pid)
    const child = await newTask(pid, parent)
    for (const busy of [parent, child]) {
      const out = await archiveTaskIfIdleOp(h.slayDb, parent, {
        ...NOOP_DEPS,
        midReplySessionIds: async (taskId) => (taskId === busy ? [`${busy}:${busy}`] : [])
      })
      expect(out).toBe('busy')
      expect(row(parent).archived_at).toBeNull()
      expect(row(child).archived_at).toBeNull()
    }
  })
})
