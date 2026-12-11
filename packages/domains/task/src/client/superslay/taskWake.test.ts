// @vitest-environment jsdom
// Unsnooze / Unblock from SuperSlay's queue: written on the task's own hub, as a change
// its history can undo (Unblock's links with it).
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BlockerWait, Task } from '@slayzone/task-contracts'

const client = {
  task: {
    update: { mutate: vi.fn(async () => ({})) },
    getBlockerWaits: { query: vi.fn(async (): Promise<BlockerWait[]> => []) },
    setBlockerWaits: { mutate: vi.fn(async () => undefined) }
  }
}
const getClientForTask = vi.fn(() => client)
vi.mock('../trpc', () => ({ getClientForTask }))

const { unblockTask, unsnoozeTask } = await import('./taskWake')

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
    snooze_wake_on: null,
    status: 'in_progress',
    ...over
  }) as Task

const done = { kind: 'category', category: 'completed' } as const

describe('unsnoozeTask', () => {
  it("ends the snooze on the task's hub; undo puts time and wait back", async () => {
    const wakeOn = { match: 'any' as const, watches: [{ taskId: 'a', state: done }] }
    const change = await unsnoozeTask(
      task({ snoozed_until: '2099-01-01T00:00:00Z', snooze_wake_on: wakeOn })
    )
    expect(getClientForTask).toHaveBeenCalledWith('t1')
    expect(client.task.update.mutate).toHaveBeenCalledWith({ id: 't1', snoozedUntil: null })
    expect(change).toMatchObject({
      kind: 'unsnooze',
      taskId: 't1',
      after: { snoozedUntil: null },
      before: { snoozedUntil: '2099-01-01T00:00:00Z', snoozeWakeOn: wakeOn }
    })
  })
})

describe('unblockTask', () => {
  it('drops the links still blocking, clears the fields, needs you again; undo writes the links back', async () => {
    client.task.getBlockerWaits.query.mockResolvedValueOnce([
      { blockerTaskId: 'a', state: done, metAt: null },
      { blockerTaskId: 'b', state: done, metAt: 5 }
    ])
    const change = await unblockTask(
      task({ is_blocked: true, blocked_comment: 'why', blocked_until: '2099-01-01T00:00:00Z' })
    )
    expect(client.task.setBlockerWaits.mutate).toHaveBeenCalledWith({
      taskId: 't1',
      blockers: [],
      refuseMet: false
    })
    expect(client.task.update.mutate).toHaveBeenCalledWith({
      id: 't1',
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
    const change = await unblockTask(task({ is_blocked: true }))
    expect(client.task.setBlockerWaits.mutate).not.toHaveBeenCalled()
    expect(change.extra).toBeUndefined()
  })
})
