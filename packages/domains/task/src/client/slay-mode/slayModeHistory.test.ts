import { expect, test, vi } from 'vitest'
import type { Task } from '@slayzone/task-contracts'
import { boardTaskUndo, taskUndoLog } from '../taskUndo'
import {
  logSlayModeChange,
  redoSlayMode,
  setSlayModeHistoryHost,
  undoSlayMode
} from './slayModeHistory'

const mocks = vi.hoisted(() => {
  let session: { id: string; startedAt: number; extendedMs: number; tally: null } | null = null
  let notify = (): void => undefined
  const task = { id: 'task', status: 'done' }
  const write = vi.fn(async ({ status }: { status: string }) => {
    task.status = status
    return task
  })
  const setUndo = vi.fn(async (_input: unknown) => undefined)
  const historyWrite = vi.fn(async () => undefined)
  const client = {
    task: { get: { query: async () => task }, update: { mutate: write } },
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
vi.mock('./slayModeHistoryHub', () => ({ hubKeepsSlayModeHistory: async () => true }))
vi.mock('./slayModeToast', () => ({ showSlayModeToast: vi.fn() }))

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
