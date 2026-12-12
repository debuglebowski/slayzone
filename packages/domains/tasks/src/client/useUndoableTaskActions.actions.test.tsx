// @vitest-environment jsdom
// Undo of a named action (Acknowledge, Blocked, Snooze) restores every field the hub
// wrote with it, read from the tasks as written; archive's undo unarchives.
import { expect, test, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import type { Task } from '@slayzone/task-contracts'
import type { UndoableAction } from '@slayzone/ui'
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

function setup() {
  const pushed: UndoableAction[] = []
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
        tasks: [before],
        setTasks: vi.fn(),
        updateTask,
        archiveTask,
        archiveTasks: vi.fn(async (ids: string[]) => ids),
        deleteTask: vi.fn(async () => undefined),
        bulkDelete: vi.fn(async () => []),
        contextMenuUpdate,
        bulkContextMenuUpdate
      },
      { push: (a) => pushed.push(a), undo: async () => undefined }
    )
  )
  return { result, pushed, contextMenuUpdate, updateTask, archiveTask }
}

const BLOCK: TaskEdit = { action: { kind: 'blocked', blocked: true } }
const restore = { is_blocked: false, acknowledged: false, needs_attention: true }

test('undoing a block restores what the hub changed with it', async () => {
  const { result, pushed, contextMenuUpdate } = setup()
  await act(() => result.current.contextMenuUpdate('t1', BLOCK))
  expect(pushed[0].label).toBe('Blocked "Ship it"')
  await act(() => pushed[0].undo())
  expect(contextMenuUpdate).toHaveBeenLastCalledWith('t1', restore, { replay: true })
  await act(async () => pushed[0].redo?.())
  expect(contextMenuUpdate).toHaveBeenLastCalledWith('t1', BLOCK, { replay: true })
})

test('bulk: each task restores from its own written row', async () => {
  const { result, pushed, contextMenuUpdate } = setup()
  await act(() => result.current.bulkContextMenuUpdate(['t1'], BLOCK))
  expect(pushed[0].label).toBe('Blocked 1 tasks')
  await act(() => pushed[0].undo())
  expect(contextMenuUpdate).toHaveBeenLastCalledWith('t1', restore, { replay: true })
})

test('plain fields still restore just the fields written', async () => {
  const { result, pushed, contextMenuUpdate } = setup()
  await act(() => result.current.contextMenuUpdate('t1', { priority: 1 }))
  expect(contextMenuUpdate).toHaveBeenLastCalledWith('t1', { priority: 1 }, undefined)
  await act(() => pushed[0].undo())
  expect(contextMenuUpdate).toHaveBeenLastCalledWith(
    't1',
    { priority: undefined },
    { replay: true }
  )
})

test('undoing an archive unarchives the task and puts it back on the board', async () => {
  const { result, pushed, archiveTask, updateTask } = setup()
  await act(() => result.current.archiveTask('t1'))
  expect(archiveTask).toHaveBeenCalledWith('t1')
  await act(() => pushed[0].undo())
  expect(unarchiveTasks).toHaveBeenCalledWith(['t1'])
  expect(updateTask).toHaveBeenCalledWith({ id: 't1' })
})
