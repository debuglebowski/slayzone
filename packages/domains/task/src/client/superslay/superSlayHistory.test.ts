import { expect, test, vi } from 'vitest'
import type { Task } from '@slayzone/task-contracts'
import { boardTaskUndo, taskUndoLog } from '../taskUndo'
import {
  logSuperSlayChange,
  redoSuperSlay,
  setSuperSlayHistoryHost,
  undoSuperSlay
} from './superSlayHistory'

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
      superslay: {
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
vi.mock('./superSlayStore', () => ({
  getSuperSlayState: mocks.state,
  setSuperSlayState: vi.fn(),
  subscribeSuperSlay: mocks.subscribe
}))
vi.mock('./superSlayHistoryHub', () => ({ hubKeepsSuperSlayHistory: async () => true }))
vi.mock('./superSlayToast', () => ({ showSuperSlayToast: vi.fn() }))

test('board undo saves the SuperSlay row, and SuperSlay undo reaches the board entry', async () => {
  const boardUndo = vi.fn()
  boardTaskUndo.push({
    label: 'Board edit',
    tasks: [{ taskId: 'other', hubId: 'hub' }],
    undo: boardUndo,
    redo: vi.fn()
  })
  mocks.session('session')
  const show = vi.fn()
  setSuperSlayHistoryHost({
    getTask: () => mocks.task as Task,
    show
  })
  const id = logSuperSlayChange(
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
  await undoSuperSlay()
  expect(boardUndo).toHaveBeenCalledOnce()

  await redoSuperSlay()
  expect(taskUndoLog.target('redo')?.id).toBe(id)
  mocks.session(null)
  expect(taskUndoLog.target('redo')).toBeUndefined()
  expect(taskUndoLog.target('undo')?.label).toBe('Board edit')
  setSuperSlayHistoryHost(null)
})
