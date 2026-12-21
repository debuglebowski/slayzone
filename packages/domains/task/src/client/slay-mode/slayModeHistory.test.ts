import { expect, test, vi } from 'vitest'
import type { Task } from '@slayzone/task-contracts'
import { boardTaskUndo, taskUndoLog } from '../taskUndo'
import {
  logSlayModeChange,
  logSlayModeBatch,
  redoSlayMode,
  setSlayModeHistoryHost,
  undoSlayMode
} from './slayModeHistory'

const mocks = vi.hoisted(() => {
  let session: { id: string; startedAt: number; extendedMs: number; tally: null } | null = null
  let notify = (): void => undefined
  const task = { id: 'task', status: 'done' }
  const queue = new Map<string, { id: string; snoozed_until: string | null }>()
  const write = vi.fn(
    async ({
      id,
      status,
      snoozedUntil
    }: {
      id: string
      status?: string
      snoozedUntil?: string | null
    }) => {
      if (status !== undefined) task.status = status
      if (snoozedUntil !== undefined) queue.get(id)!.snoozed_until = snoozedUntil
      return queue.get(id) ?? task
    }
  )
  const setUndo = vi.fn(async (_input: unknown) => undefined)
  const historyWrite = vi.fn(async () => undefined)
  const client = {
    task: {
      get: { query: async ({ id }: { id: string }) => queue.get(id) ?? task },
      update: { mutate: write }
    },
    history: {
      slayMode: {
        startSession: { mutate: historyWrite },
        updateSession: { mutate: historyWrite },
        addEvents: { mutate: historyWrite },
        setUndo: { mutate: setUndo }
      }
    }
  }
  return {
    client,
    queue,
    task,
    write,
    setUndo,
    subscribe: (listener: () => void) => {
      notify = listener
    },
    state: () => ({ session, currentId: null }),
    session: (id: string | null) => {
      session = id ? { id, startedAt: Date.now(), extendedMs: 0, tally: null } : null
      notify()
    }
  }
})

vi.mock('@slayzone/transport/client', () => ({ getHubIdForTask: () => 'hub' }))
vi.mock('@slayzone/tabs-state', () => ({ untally: vi.fn() }))
vi.mock('../trpc', () => ({
  getClientForTask: () => mocks.client,
  getTrpcClient: () => mocks.client
}))
vi.mock('./slayModeStore', () => ({
  getSlayModeState: mocks.state,
  setSlayModeState: vi.fn(),
  subscribeSlayMode: mocks.subscribe
}))
vi.mock('./slayModeHistoryHub', () => ({
  hubKeepsSlayModeHistory: async () => true,
  hubKeepsSlayModeEditAndQueue: async () => true,
  hubKeepsSlayModeBackToTodo: async () => true,
  hubKeepsSlayModeTriage: async () => true
}))
vi.mock('./slayModeToast', () => ({ showSlayModeToast: vi.fn() }))

test('one undo/redo for a queue snooze, checking the whole group before writing', async () => {
  const until = '2099-01-01T10:00:00Z'
  const { queue: rows, write } = mocks
  write.mockClear()
  for (const id of ['a', 'b']) rows.set(id, { id, snoozed_until: until })
  mocks.session('bulk')
  const show = vi.fn()
  setSlayModeHistoryHost({ getTask: (id) => rows.get(id) as Task, show })
  const changes = ['a', 'b'].map((taskId) => ({
    taskId,
    kind: 'snooze' as const,
    before: { snoozedUntil: null },
    after: { snoozedUntil: until },
    payload: { until }
  }))
  const id = logSlayModeBatch(changes, 'bulk')
  expect(taskUndoLog.sessionEvents('bulk')).toMatchObject([
    { id, kind: 'snooze', payload: { count: 2, until } }
  ])
  // Retry a failed undo without writing the successful half twice.
  write.mockRejectedValueOnce(new Error('offline'))
  await undoSlayMode()
  expect([...rows.values()].map((t) => t.snoozed_until)).toEqual([until, null])
  expect(taskUndoLog.target('undo')?.id).toBe(id)
  await undoSlayMode()
  expect([...rows.values()].map((t) => t.snoozed_until)).toEqual([null, null])
  expect(write).toHaveBeenCalledTimes(3)
  await redoSlayMode()
  expect([...rows.values()].map((t) => t.snoozed_until)).toEqual([until, until])
  rows.get('b')!.snoozed_until = '2100-01-01T00:00:00Z'
  await undoSlayMode()
  expect(rows.get('a')!.snoozed_until).toBe(until)
  expect(write).toHaveBeenCalledTimes(5)
  expect(show).not.toHaveBeenCalled()
  mocks.session(null)
  setSlayModeHistoryHost(null)
  rows.clear()
})

test('board undo saves the Slay Mode row, and Slay Mode undo reaches the board entry', async () => {
  const boardUndo = vi.fn()
  boardTaskUndo.push({
    label: 'Board edit',
    tasks: [{ taskId: 'other', hubId: 'hub' }],
    undo: boardUndo,
    redo: vi.fn()
  })
  mocks.session('session')
  const show = vi.fn()
  setSlayModeHistoryHost({
    getTask: () => mocks.task as Task,
    show
  })
  const id = logSlayModeChange(
    { kind: 'done', taskId: 'task', before: { status: 'todo' }, after: { status: 'done' } },
    'Task',
    'session'
  )

  expect(await boardTaskUndo.undo()).toBe('Done · Task')
  expect(mocks.task.status).toBe('todo')
  expect(taskUndoLog.sessionEvents('session')).toMatchObject([{ id, undo: 'undone' }])
  await vi.waitFor(() =>
    expect(mocks.setUndo).toHaveBeenCalledWith({
      updates: [{ id, undo: 'undone', undoneAt: expect.any(Number) }]
    })
  )
  expect(show).toHaveBeenCalledWith('task')
  await undoSlayMode()
  expect(boardUndo).toHaveBeenCalledOnce()

  await redoSlayMode()
  expect(taskUndoLog.target('redo')?.id).toBe(id)
  mocks.session(null)
  expect(taskUndoLog.target('redo')).toBeUndefined()
  expect(taskUndoLog.target('undo')?.label).toBe('Board edit')
  setSlayModeHistoryHost(null)
})

test('a redo moves on, as the action did: the task is not shown again', async () => {
  mocks.session('redo')
  const show = vi.fn()
  setSlayModeHistoryHost({ getTask: () => mocks.task as Task, show })
  mocks.task.status = 'todo'
  logSlayModeChange(
    {
      kind: 'back-to-todo',
      taskId: 'task',
      before: { status: 'in_progress' },
      after: { status: 'todo' }
    },
    'Task',
    'redo'
  )
  await undoSlayMode()
  expect(mocks.task.status).toBe('in_progress')
  expect(show).toHaveBeenCalledOnce()
  await redoSlayMode()
  expect(mocks.task.status).toBe('todo')
  expect(show).toHaveBeenCalledOnce()
  mocks.session(null)
  setSlayModeHistoryHost(null)
})
