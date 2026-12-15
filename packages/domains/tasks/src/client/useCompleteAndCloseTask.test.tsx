// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import { getDoneStatus, type Project } from '@slayzone/projects-contracts'
import type { Task } from '@slayzone/task-contracts'

const mutate = vi.fn()
const restore = vi.fn()
const ptyKillTask = vi.fn(async () => undefined)
const client = {
  task: { update: { mutate }, restore: { mutate: restore } },
  pty: { killTask: { mutate: ptyKillTask } }
}
const tabState = {
  tabs: [] as Array<{ type: string; taskId?: string }>,
  _taskLookup: { tasks: [] as Task[] },
  closeTab: vi.fn()
}

vi.mock('@slayzone/transport/client', () => ({
  getClientForHub: () => client,
  getHubIdForTask: () => undefined,
  useHubOwnershipStore: { getState: () => ({ noteTaskHub: vi.fn() }) },
  useTRPCClient: () => client
}))
vi.mock('./trpc', async () => await import('@slayzone/transport/client'))
vi.mock('@slayzone/tabs-state', () => ({
  useTabStore: Object.assign(() => undefined, {
    getState: () => tabState,
    setState: vi.fn()
  })
}))
const toast = Object.assign(vi.fn(), { error: vi.fn() })
vi.mock('@slayzone/ui', () => ({ toast }))
const completeSubtasks = vi.fn(async () => undefined)
const confirmTaskCompletion = vi.fn(async () => ({
  proceed: true,
  afterComplete: completeSubtasks
}))
vi.mock('@slayzone/task/client', () => ({ confirmTaskCompletion, isLinkable: () => false }))

const { useCompleteAndCloseTask } = await import('./useCompleteAndCloseTask')
const { useCloseTaskTab } = await import('./useCloseTaskTab')

const project = { id: 'p1', columns_config: null } as unknown as Project
const DONE = getDoneStatus(null)
const task = (over: Partial<Task> = {}): Task =>
  ({
    id: 't1',
    project_id: 'p1',
    title: 'T',
    status: 'in_progress',
    ...over
  }) as Task

/** A promise the test settles by hand — the hub write "in flight". */
function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function setup(t: Task = task()) {
  const updateTask = vi.fn()
  const closeTabByTaskId = vi.fn(async () => undefined)
  const openTask = vi.fn()
  const undo = { push: vi.fn(), undo: vi.fn() }
  const { result } = renderHook(() =>
    useCompleteAndCloseTask(
      {
        tasks: [t],
        projects: [project],
        updateTask,
        closeTabByTaskId,
        openTask
      },
      undo
    )
  )
  return {
    complete: result.current,
    updateTask,
    closeTabByTaskId,
    openTask,
    undo
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  tabState.tabs = [{ type: 'home' }, { type: 'task', taskId: 't1' }]
  tabState._taskLookup = { tasks: [] }
})
afterEach(cleanup)

describe('useCompleteAndCloseTask (⌘⇧D)', () => {
  it('flips the status and closes the tab at once, before the hub answers', async () => {
    const write = deferred<Task>()
    mutate.mockReturnValue(write.promise)
    const { complete, updateTask, closeTabByTaskId } = setup()

    void complete('t1')
    await vi.waitFor(() => expect(mutate).toHaveBeenCalled())

    // Same turn as the write: one render shows done + closed together, hub still pending.
    // Optimistic: a pending row, not the server's.
    expect(updateTask).toHaveBeenCalledWith(expect.objectContaining({ id: 't1', status: DONE }), {
      pending: true
    })
    expect(closeTabByTaskId).toHaveBeenCalledWith('t1', {
      after: expect.any(Promise)
    })
  })

  it('lands the server row and pushes undo once the write succeeds', async () => {
    const server = task({ status: DONE, updated_at: 'x' } as Partial<Task>)
    mutate.mockResolvedValue(server)
    const { complete, updateTask, undo } = setup()

    await act(() => complete('t1'))

    expect(updateTask).toHaveBeenLastCalledWith(server)
    expect(undo.push).toHaveBeenCalledOnce()
    expect(toast).toHaveBeenCalledWith('Completed "T"', expect.anything())
  })

  it('asks in the Complete dialog first, then completes the picked subtasks', async () => {
    mutate.mockResolvedValue(task({ status: DONE }))
    const { complete } = setup()

    await act(() => complete('t1'))

    expect(confirmTaskCompletion).toHaveBeenCalledWith(
      [{ taskId: 't1', status: DONE, title: 'T', columns: null, linkable: false }],
      { closesTab: true }
    )
    expect(completeSubtasks).toHaveBeenCalledOnce()
  })

  it('changes nothing when the dialog is cancelled', async () => {
    confirmTaskCompletion.mockResolvedValueOnce({ proceed: false, afterComplete: completeSubtasks })
    const { complete, updateTask, closeTabByTaskId } = setup()

    await act(() => complete('t1'))

    expect(mutate).not.toHaveBeenCalled()
    expect(updateTask).not.toHaveBeenCalled()
    expect(closeTabByTaskId).not.toHaveBeenCalled()
    expect(completeSubtasks).not.toHaveBeenCalled()
  })

  it("the toast's Undo button runs the same undo as ⌘Z", async () => {
    mutate.mockResolvedValue(task({ status: DONE }))
    const { complete, undo } = setup()

    await act(() => complete('t1'))

    const opts = toast.mock.calls[0][1] as { action: { label: string; onClick: () => void } }
    expect(opts.action.label).toBe('Undo')
    opts.action.onClick()
    expect(undo.undo).toHaveBeenCalledOnce()
  })

  it('rolls back status and reopens the tab when the write fails', async () => {
    const prev = task()
    mutate.mockRejectedValue(new Error('hub down'))
    const { complete, updateTask, openTask, undo } = setup(prev)

    await act(() => complete('t1'))

    expect(updateTask).toHaveBeenLastCalledWith(prev, { pending: true })
    expect(openTask).toHaveBeenCalledWith('t1')
    expect(undo.push).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalled()
  })

  it('does not reopen a tab that was not open', async () => {
    tabState.tabs = [{ type: 'home' }]
    mutate.mockRejectedValue(new Error('hub down'))
    const { complete, openTask } = setup()

    await act(() => complete('t1'))

    expect(openTask).not.toHaveBeenCalled()
  })
})

describe('undo of ⌘⇧D', () => {
  /** Complete `t`, then hand back the pushed undo action with the mocks reset. */
  async function completed(t: Task) {
    mutate.mockResolvedValue({ ...t, status: DONE })
    const s = setup(t)
    await act(() => s.complete('t1'))
    const action = s.undo.push.mock.calls[0][0] as { undo: () => Promise<void> }
    vi.clearAllMocks()
    return { ...s, action }
  }

  it('reverts the status and reopens the tab at once, before the hub answers', async () => {
    const { action, updateTask, openTask } = await completed(task())
    mutate.mockReturnValue(deferred<Task>().promise)

    void action.undo()

    expect(updateTask).toHaveBeenCalledWith(
      expect.objectContaining({ id: 't1', status: 'in_progress' }),
      { pending: true }
    )
    expect(openTask).toHaveBeenCalledWith('t1')
  })

  it('undoes completion of a scratch terminal without restoring or deleting it', async () => {
    const { action, openTask } = await completed(task({ is_temporary: true } as Partial<Task>))
    mutate.mockResolvedValue(task({ is_temporary: true } as Partial<Task>))
    await act(() => action.undo())
    expect(openTask).toHaveBeenCalledWith('t1')
    expect(restore).not.toHaveBeenCalled()
    expect(mutate).toHaveBeenCalledWith({ id: 't1', status: 'in_progress' })
  })

  it('re-completes and re-closes when the undo write fails', async () => {
    const { action, updateTask, closeTabByTaskId } = await completed(task())
    mutate.mockRejectedValue(new Error('hub down'))

    await expect(act(() => action.undo())).rejects.toThrow('hub down')

    expect(updateTask).toHaveBeenLastCalledWith(expect.objectContaining({ status: DONE }), {
      pending: true
    })
    expect(closeTabByTaskId).toHaveBeenCalledWith('t1')
    expect(toast.error).toHaveBeenCalled()
  })
})

describe('useCloseTaskTab', () => {
  function closer() {
    const { result } = renderHook(() => useCloseTaskTab())
    return result.current
  }
  const scratch = () => {
    tabState._taskLookup = { tasks: [task({ is_temporary: true } as Partial<Task>)] }
  }

  it('stops every process of a scratch terminal but keeps the task', async () => {
    scratch()
    const { closeTabByTaskId } = closer()
    await closeTabByTaskId('t1')
    expect(tabState.closeTab).toHaveBeenCalledWith(1)
    expect(ptyKillTask).toHaveBeenCalledWith({ taskId: 't1' })
    expect(restore).not.toHaveBeenCalled()
  })

  it('leaves a regular task running', async () => {
    tabState._taskLookup = { tasks: [task()] }
    const { closeTabByTaskId } = closer()
    await closeTabByTaskId('t1')
    expect(tabState.closeTab).toHaveBeenCalledWith(1)
    expect(ptyKillTask).not.toHaveBeenCalled()
  })

  it('closes at once but stops a scratch terminal only once the pending write lands', async () => {
    scratch()
    const write = deferred<unknown>()
    const { closeTabByTaskId } = closer()

    const closed = closeTabByTaskId('t1', { after: write.promise })
    expect(tabState.closeTab).toHaveBeenCalledWith(1)
    expect(ptyKillTask).not.toHaveBeenCalled()

    write.resolve(undefined)
    await closed
    expect(ptyKillTask).toHaveBeenCalledWith({ taskId: 't1' })
  })

  it('keeps a scratch terminal running when the pending write fails', async () => {
    scratch()
    const write = deferred<unknown>()
    const { closeTabByTaskId } = closer()

    const closed = closeTabByTaskId('t1', { after: write.promise })
    write.reject(new Error('hub down'))
    await expect(closed).rejects.toThrow('hub down')
    expect(ptyKillTask).not.toHaveBeenCalled()
  })
})
