// @vitest-environment jsdom
// Undo of a named action (Acknowledge, Blocked, Snooze) restores every field the hub
// wrote with it, read from the tasks as written; archive's undo unarchives.
import { expect, test, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import type { Task } from '@slayzone/task-contracts'
import { createTaskUndoLog } from '@slayzone/task/client/taskUndo'
import type { TaskEdit } from './board-task-action'
import type { TaskUpdateOptions } from './useTasksData'

const unarchiveTasks = vi.fn(async (ids: string[]) => ids.map((id) => ({ id }) as Task))
vi.mock('./trpc', () => ({ useTRPCClient: () => ({}), getClientForHub: () => ({}) }))
vi.mock('@slayzone/transport/client', () => ({
  getHubIdForTask: () => undefined,
  useHubOwnershipStore: { getState: () => ({ noteTaskHub: vi.fn() }) }
}))
vi.mock('@slayzone/task/client', () => ({
  acknowledgeTasks: vi.fn(),
  setTasksBlocked: vi.fn(),
  snoozeTasks: vi.fn(),
  unarchiveTasks: (ids: string[]) => unarchiveTasks(ids)
}))
vi.mock('@slayzone/ui', () => ({ toast: vi.fn() }))
const { useUndoableTaskActions } = await import('./useUndoableTaskActions')

const before = {
  id: 't1',
  title: 'Ship it',
  is_blocked: false,
  blocked_comment: null,
  snoozed_until: null,
  acknowledged: false,
  needs_attention: true
} as unknown as Task
/** Blocking as the hub wrote it: blocked, and acknowledged along with it. */
const written = { ...before, is_blocked: true, acknowledged: true, needs_attention: false }

function setup(tasks = [before]) {
  const log = createTaskUndoLog()
  const contextMenuUpdate = vi.fn(
    async (_id: string, _edit: TaskEdit, opts?: TaskUpdateOptions) => {
      opts?.onWritten?.([written])
      return true
    }
  )
  const bulkContextMenuUpdate = vi.fn(
    async (ids: string[], _edit: TaskEdit, opts?: TaskUpdateOptions) => {
      opts?.onWritten?.([written])
      return ids
    }
  )
  const updateTask = vi.fn()
  const archiveTask = vi.fn(async () => undefined)
  const { result } = renderHook(() =>
    useUndoableTaskActions(
      {
        tasks,
        setTasks: vi.fn(),
        updateTask,
        archiveTask,
        archiveTasks: vi.fn(async (ids: string[]) => ids),
        deleteTask: vi.fn(async () => undefined),
        bulkDelete: vi.fn(async () => []),
        contextMenuUpdate,
        bulkContextMenuUpdate
      },
      { push: log.push, undo: async () => undefined }
    )
  )
  return { result, log, contextMenuUpdate, updateTask, archiveTask }
}

const BLOCK: TaskEdit = { action: { kind: 'blocked', blocked: true } }
const restore = { is_blocked: false, acknowledged: false, needs_attention: true }

test('undoing a block restores what the hub changed with it', async () => {
  const { result, log, contextMenuUpdate } = setup()
  await act(() => result.current.contextMenuUpdate('t1', BLOCK))
  expect(log.target('undo')?.label).toBe('Blocked "Ship it"')
  await act(async () => {
    await log.step('undo')
  })
  expect(contextMenuUpdate).toHaveBeenLastCalledWith('t1', restore, { replay: true })
  await act(async () => {
    await log.step('redo')
  })
  expect(contextMenuUpdate).toHaveBeenLastCalledWith('t1', BLOCK, { replay: true })
})

test('bulk: each task restores from its own written row', async () => {
  const { result, log, contextMenuUpdate } = setup()
  await act(() => result.current.bulkContextMenuUpdate(['t1'], BLOCK))
  expect(log.target('undo')?.label).toBe('Blocked 1 tasks')
  await act(async () => {
    await log.step('undo')
  })
  expect(contextMenuUpdate).toHaveBeenLastCalledWith('t1', restore, { replay: true })
})

test('plain fields still restore just the fields written', async () => {
  const { result, log, contextMenuUpdate } = setup()
  await act(() => result.current.contextMenuUpdate('t1', { priority: 1 }))
  expect(contextMenuUpdate).toHaveBeenLastCalledWith('t1', { priority: 1 }, undefined)
  await act(async () => {
    await log.step('undo')
  })
  expect(contextMenuUpdate).toHaveBeenLastCalledWith(
    't1',
    { priority: undefined },
    { replay: true }
  )
})

test('undoing an archive unarchives the task and puts it back on the board', async () => {
  const { result, log, archiveTask, updateTask } = setup()
  await act(() => result.current.archiveTask('t1'))
  expect(archiveTask).toHaveBeenCalledWith('t1')
  await act(async () => {
    await log.step('undo')
  })
  expect(unarchiveTasks).toHaveBeenCalledWith(['t1'])
  expect(updateTask).toHaveBeenCalledWith({ id: 't1' })
})

test('a bulk replay retries only the tasks whose restore failed', async () => {
  const { result, log, contextMenuUpdate } = setup([before, { ...before, id: 't2' }])
  await act(() => result.current.bulkContextMenuUpdate(['t1', 't2'], { priority: 1 }))
  contextMenuUpdate.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
  await act(async () => {
    expect(await log.step('undo')).toMatchObject({ status: 'failed' })
    expect(await log.step('undo')).toMatchObject({ status: 'applied' })
  })
  expect(contextMenuUpdate.mock.calls.map(([id]) => id)).toEqual(['t1', 't2', 't2'])
})
