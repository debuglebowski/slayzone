// @vitest-environment jsdom
/**
 * A triage action goes to the task's own hub as `task.triage`, only when that hub has
 * the 'task-triage' feature: an older hub has no `task.triage`, so it gets no call and
 * the user is told to update it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, renderHook } from '@testing-library/react'
import type { Task } from '@slayzone/task-contracts'

const triage = vi.fn(async (input: { id: string }) => ({ id: input.id, title: 'T' }))
let hasTriage = true
const hubClient = { task: { triage: { mutate: triage }, update: { mutate: vi.fn() } } }
vi.mock('@slayzone/transport/client', () => ({
  getClientForHub: () => hubClient,
  hubHasFeature: async (client: unknown, feature: string) =>
    client === hubClient && feature === 'task-triage' ? hasTriage : true
}))
const toast = Object.assign(vi.fn(), { error: vi.fn() })
vi.mock('@slayzone/ui', () => ({
  toast,
  useStableCallback: <T,>(fn: T) => fn
}))

const { useTriageAction } = await import('./useTriageAction')

const task = { id: 't1', title: 'T' } as Task

afterEach(() => {
  cleanup()
  hasTriage = true
  triage.mockClear()
  toast.mockClear()
  toast.error.mockClear()
})

describe('useTriageAction', () => {
  it('a hub with triage: task.triage, the new row on the board', async () => {
    const updateTask = vi.fn()
    const { result } = renderHook(() => useTriageAction({ hubIdOf: () => null, updateTask }))
    await result.current(task, { action: 'accept' })
    expect(triage).toHaveBeenCalledWith({ id: 't1', action: 'accept' })
    expect(updateTask).toHaveBeenCalledWith({ id: 't1', title: 'T' })
  })

  it('an older hub: no call, the user is told to update it', async () => {
    hasTriage = false
    const updateTask = vi.fn()
    const { result } = renderHook(() => useTriageAction({ hubIdOf: () => null, updateTask }))
    await result.current(task, { action: 'accept' })
    expect(triage).not.toHaveBeenCalled()
    expect(updateTask).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/update/i))
  })
})
