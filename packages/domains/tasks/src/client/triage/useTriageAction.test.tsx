// @vitest-environment jsdom
/**
 * A triage action goes to the task's own hub as `task.triage`, only when that hub has
 * the 'task-triage' feature: an older hub has no `task.triage`, so it gets no call and
 * the user is told to update it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, renderHook } from '@testing-library/react'
import type { Task } from '@slayzone/task-contracts'

// A hub with 'triage-accept-to' accepts to the column asked for, else to its default.
const triage = vi.fn(async (input: { id: string; status?: string }) => ({
  id: input.id,
  title: 'T',
  status: input.status ?? 'backlog'
}))
const update = vi.fn(async (input: { id: string; status: string }) => ({
  id: input.id,
  title: 'T',
  status: input.status
}))
let hasTriage = true
let hasAcceptTo = true
const hubClient = { task: { triage: { mutate: triage }, update: { mutate: update } } }
vi.mock('@slayzone/transport/client', () => ({
  getClientForHub: () => hubClient,
  hubHasFeature: async (client: unknown, feature: string) =>
    client !== hubClient
      ? true
      : feature === 'task-triage'
        ? hasTriage
        : feature === 'triage-accept-to'
          ? hasAcceptTo
          : true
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
  hasAcceptTo = true
  triage.mockClear()
  update.mockClear()
  toast.mockClear()
  toast.error.mockClear()
})

describe('useTriageAction', () => {
  it('a hub with triage: task.triage, the new row on the board', async () => {
    const updateTask = vi.fn()
    const { result } = renderHook(() => useTriageAction({ hubIdOf: () => null, updateTask }))
    await result.current(task, { action: 'accept' })
    expect(triage).toHaveBeenCalledWith({ id: 't1', action: 'accept' })
    expect(updateTask).toHaveBeenCalledWith({ id: 't1', title: 'T', status: 'backlog' })
  })

  it('accept to a column: the hub takes it in one call', async () => {
    const updateTask = vi.fn()
    const { result } = renderHook(() => useTriageAction({ hubIdOf: () => null, updateTask }))
    await result.current(task, { action: 'accept', status: 'in_progress' })
    expect(triage).toHaveBeenCalledWith({ id: 't1', action: 'accept', status: 'in_progress' })
    expect(update).not.toHaveBeenCalled()
  })

  it('accept to a column on a hub without it: accepted, then moved there', async () => {
    hasAcceptTo = false
    const updateTask = vi.fn()
    const { result } = renderHook(() => useTriageAction({ hubIdOf: () => null, updateTask }))
    await result.current(task, { action: 'accept', status: 'in_progress' })
    expect(triage).toHaveBeenCalledWith({ id: 't1', action: 'accept' })
    expect(update).toHaveBeenCalledWith({ id: 't1', status: 'in_progress' })
    expect(updateTask).toHaveBeenLastCalledWith({ id: 't1', title: 'T', status: 'in_progress' })
  })

  it('returns the task as it landed; quiet: no toast of its own (Slay Mode toasts it)', async () => {
    const { result } = renderHook(() =>
      useTriageAction({ hubIdOf: () => null, updateTask: vi.fn() })
    )
    const landed = await result.current(task, { action: 'accept', status: 'todo' }, { quiet: true })
    expect(landed).toEqual({ id: 't1', title: 'T', status: 'todo' })
    expect(toast).not.toHaveBeenCalled()
    await result.current(task, { action: 'accept' })
    expect(toast).toHaveBeenCalledTimes(1)
  })

  it('an older hub: no call, the user is told to update it', async () => {
    hasTriage = false
    const updateTask = vi.fn()
    const { result } = renderHook(() => useTriageAction({ hubIdOf: () => null, updateTask }))
    expect(await result.current(task, { action: 'accept' })).toBeUndefined()
    expect(triage).not.toHaveBeenCalled()
    expect(updateTask).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/update/i))
  })
})
