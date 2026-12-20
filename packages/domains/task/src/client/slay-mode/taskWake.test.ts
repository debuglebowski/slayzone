// @vitest-environment jsdom
// Unsnooze / Unblock from Slay Mode's queue: written on the task's own hub, as a change
// its history can undo (Unblock's links with it).
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BlockerWait, Task } from '@slayzone/task-contracts'

const client = {
  tags: {
    getForTask: { query: vi.fn(async (): Promise<Array<{ id: string }>> => []) },
    setForTask: { mutate: vi.fn(async (_input: unknown) => undefined) }
  },
  task: {
    updateMany: { mutate: vi.fn(async (_input: unknown): Promise<Task[]> => []) },
    getBlockerWaits: { query: vi.fn(async (): Promise<BlockerWait[]> => []) },
    setBlockerWaits: { mutate: vi.fn(async () => undefined) }
  }
}
const getClientForTask = vi.fn(() => client)
vi.mock('../trpc', () => ({ getClientForTask }))
// The named actions (`taskActions.ts`): each answers the task as the hub wrote it.
const snoozeTasks = vi.fn(async (_ids: string[], _until: string | null): Promise<Task[]> => [])
const setTasksBlocked = vi.fn(
  async (_ids: string[], _change: unknown, _opts?: unknown): Promise<Task[]> => []
)
vi.mock('../taskActions', async (original) => ({
  ...(await original<object>()),
  snoozeTasks,
  setTasksBlocked
}))

const { unblockTask, unsnoozeTask } = await import('./taskWake')
const { applyQueueAction, snoozeQueueTasks } = await import('./queueTaskActions')

afterEach(() => vi.clearAllMocks())

const task = (over: Partial<Task>): Task =>
  ({
    id: 't1',
    acknowledged: true,
    needs_attention: false,
    is_blocked: false,
    blocked_comment: null,
    blocked_until: null,
    snoozed_until: null,
    status: 'in_progress',
    ...over
  }) as Task

const done = { kind: 'category', category: 'completed' } as const

describe('queue actions', () => {
  const board = { tasks: [], projects: [] }
  it('keeps task-specific tags, skips existing assignments and rechecks them before undo', async () => {
    const tasks = ['a', 'b'].map((id) => task({ id }))
    client.tags.getForTask.query
      .mockResolvedValueOnce([{ id: 'personal' }])
      .mockResolvedValueOnce([{ id: 'shared' }])
    const changes = await applyQueueAction(
      tasks,
      { kind: 'edit', field: 'tags', initial: [], value: ['shared'] },
      board
    )
    expect(changes.map((c) => c.taskId)).toEqual(['a', 'b'])
    expect(client.tags.setForTask.mutate).toHaveBeenCalledOnce()
    expect(client.tags.setForTask.mutate).toHaveBeenCalledWith({
      taskId: 'a',
      tagIds: ['personal', 'shared']
    })
    client.tags.getForTask.query.mockResolvedValueOnce([{ id: 'shared' }, { id: 'other' }])
    expect(await changes[0].extra?.holds?.('undo')).toBe(false)
    await changes[0].extra?.undo()
    expect(client.tags.setForTask.mutate).toHaveBeenLastCalledWith({
      taskId: 'a',
      tagIds: ['personal']
    })
  })
  it('blocks with the same reason and records the hub acknowledgement for undo', async () => {
    const tasks = ['a', 'b'].map((id) => task({ id, acknowledged: false }))
    setTasksBlocked.mockResolvedValueOnce(
      tasks.map((t) => ({ ...t, acknowledged: true, is_blocked: true, blocked_comment: 'Review' }))
    )
    const changes = await applyQueueAction(tasks, { kind: 'block', comment: 'Review' }, board)
    expect(setTasksBlocked).toHaveBeenCalledWith(
      ['a', 'b'],
      { blocked: true, comment: 'Review' },
      { client }
    )
    expect(changes).toHaveLength(2)
    expect(changes[1]).toMatchObject({
      kind: 'block',
      before: { isBlocked: false, blockedComment: null, acknowledged: false },
      after: { isBlocked: true, blockedComment: 'Review', acknowledged: true }
    })
  })

  it('writes Done in a batch and preserves individual previous statuses', async () => {
    const tasks = [task({ id: 'a', status: 'todo' }), task({ id: 'b' })]
    client.task.updateMany.mutate.mockResolvedValueOnce(
      tasks.map((t) => ({ ...t, status: 'done' }))
    )
    const changes = await applyQueueAction(tasks, { kind: 'done' }, board)
    expect(client.task.updateMany.mutate).toHaveBeenCalledWith({
      ids: ['a', 'b'],
      updates: { status: 'done' }
    })
    expect(changes.map((c) => c.before.status)).toEqual(['todo', 'in_progress'])
    expect(changes.every((c) => c.kind === 'done')).toBe(true)
  })
})

describe('snoozeQueueTasks', () => {
  it('batches by hub, recording only landed changes with their original attention flags', async () => {
    const until = '2099-01-01T10:00:00Z'
    const chosen = ['a', 'b', 'c'].map((id) =>
      task({ id, needs_attention: true, acknowledged: false })
    )
    const remote = { ...client }
    getClientForTask
      .mockReturnValueOnce(client)
      .mockReturnValueOnce(remote)
      .mockReturnValueOnce(client)
    snoozeTasks
      .mockResolvedValueOnce(['c', 'a'].map((id) => task({ id, snoozed_until: until })))
      .mockRejectedValueOnce(new Error('offline'))
    const changes = await snoozeQueueTasks(chosen, until)
    expect(snoozeTasks).toHaveBeenCalledTimes(2)
    expect(snoozeTasks).toHaveBeenCalledWith(['a', 'c'], until, { client })
    expect(snoozeTasks).toHaveBeenCalledWith(['b'], until, { client: remote })
    expect(changes.map((c) => c.taskId)).toEqual(['a', 'c'])
    expect(changes[0]).toMatchObject({
      kind: 'snooze',
      payload: { until },
      before: { snoozedUntil: null, needsAttention: true, acknowledged: false },
      after: { snoozedUntil: until, needsAttention: false, acknowledged: true }
    })
  })
})

describe('unsnoozeTask', () => {
  it('ends the snooze (the Snooze action, on its own hub); undo puts its time back with the wake', async () => {
    // The hub wakes it: unread, unacknowledged.
    snoozeTasks.mockResolvedValueOnce([
      task({ snoozed_until: null, acknowledged: false, needs_attention: true })
    ])
    const change = await unsnoozeTask(task({ snoozed_until: '2099-01-01T00:00:00Z' }))
    expect(snoozeTasks).toHaveBeenCalledWith(['t1'], null)
    expect(change).toMatchObject({
      kind: 'unsnooze',
      taskId: 't1',
      after: { snoozedUntil: null, acknowledged: false, needsAttention: true },
      before: { snoozedUntil: '2099-01-01T00:00:00Z', acknowledged: true, needsAttention: false }
    })
  })

  it('rejects when the task is gone', async () => {
    await expect(unsnoozeTask(task({ snoozed_until: '2099-01-01T00:00:00Z' }))).rejects.toThrow()
  })
})

describe('unblockTask', () => {
  it('drops the links still blocking, clears the fields, needs you again; undo writes the links back', async () => {
    client.task.getBlockerWaits.query.mockResolvedValueOnce([
      { blockerTaskId: 'a', state: done, metAt: null },
      { blockerTaskId: 'b', state: done, metAt: 5 }
    ])
    // The hub's unblock rule: note and time go with the flag; it asks for you again.
    setTasksBlocked.mockResolvedValueOnce([
      task({ is_blocked: false, acknowledged: false, needs_attention: true })
    ])
    const change = await unblockTask(
      task({ is_blocked: true, blocked_comment: 'why', blocked_until: '2099-01-01T00:00:00Z' })
    )
    expect(client.task.setBlockerWaits.mutate).toHaveBeenCalledWith({
      taskId: 't1',
      blockers: [],
      refuseMet: false
    })
    expect(setTasksBlocked).toHaveBeenCalledWith(['t1'], { blocked: false }, { client })
    expect(change.after).toEqual({
      isBlocked: false,
      blockedComment: null,
      blockedUntil: null,
      acknowledged: false,
      needsAttention: true
    })
    expect(change.before).toEqual({
      isBlocked: true,
      blockedComment: 'why',
      blockedUntil: '2099-01-01T00:00:00Z',
      acknowledged: true,
      needsAttention: false
    })
    await change.extra?.undo()
    expect(client.task.setBlockerWaits.mutate).toHaveBeenLastCalledWith({
      taskId: 't1',
      blockers: [{ blockerTaskId: 'a', state: done }],
      refuseMet: false
    })
  })

  it('blocked by hand only: no link writes, no extra', async () => {
    setTasksBlocked.mockResolvedValueOnce([task({ is_blocked: false })])
    const change = await unblockTask(task({ is_blocked: true }))
    expect(client.task.setBlockerWaits.mutate).not.toHaveBeenCalled()
    expect(change.extra).toBeUndefined()
  })
})
