import { describe, expect, it, vi } from 'vitest'
import type { Task } from '@slayzone/task-contracts'
import { triageFromQueue } from './triageFromQueue'

const task = {
  id: 't1',
  title: 'Fix login',
  status: 'inbox',
  snoozed_until: null
} as unknown as Task

const actionsLanding = (landed: Partial<Task> | undefined) => ({
  triage: vi.fn(async () => (landed ? ({ ...task, ...landed } as Task) : undefined)),
  undo: vi.fn(async () => undefined)
})

describe('triageFromQueue: a triage action from Slay Mode queue, as its history keeps it', () => {
  it('runs it quietly (Slay Mode toasts it) and returns an undoable change', async () => {
    const actions = actionsLanding({ status: 'todo' })
    const change = await triageFromQueue({
      task,
      request: { action: 'accept', status: 'todo' },
      label: 'Todo',
      actions,
      read: async () => ({ status: 'todo', snoozed_until: null })
    })
    expect(actions.triage).toHaveBeenCalledWith(
      task,
      { action: 'accept', status: 'todo' },
      { quiet: true }
    )
    expect(change).toMatchObject({
      kind: 'triage',
      taskId: 't1',
      before: {},
      after: {},
      payload: { action: 'accept', to: 'Todo' }
    })
    // Undo: only while it is where the action put it; then the triage undo.
    expect(await change?.extra?.holds?.('undo')).toBe(true)
    await change?.extra?.undo()
    expect(actions.undo).toHaveBeenCalledWith(task)
  })

  it('undo refuses once the task moved on; redo only while it is back in triage', async () => {
    let row = { status: 'in_progress', snoozed_until: null as string | null }
    const actions = actionsLanding({ status: 'todo' })
    const change = await triageFromQueue({
      task,
      request: { action: 'accept', status: 'todo' },
      label: 'Todo',
      actions,
      read: async () => row
    })
    expect(await change?.extra?.holds?.('undo')).toBe(false)
    row = { status: 'inbox', snoozed_until: null }
    expect(await change?.extra?.holds?.('redo')).toBe(true)
    await change?.extra?.redo()
    expect(actions.triage).toHaveBeenLastCalledWith(
      task,
      { action: 'accept', status: 'todo' },
      { quiet: true }
    )
  })

  it('a snooze keeps when it ends; the task gone: does not hold', async () => {
    const until = '2026-12-22T08:00:00.000Z'
    const actions = actionsLanding({ snoozed_until: until })
    const change = await triageFromQueue({
      task,
      request: { action: 'snooze', until },
      actions,
      read: async () => null
    })
    expect(change?.payload).toEqual({ action: 'snooze', until })
    expect(await change?.extra?.holds?.('undo')).toBe(false)
  })

  it('the hub did not do it (too old): no change', async () => {
    const change = await triageFromQueue({
      task,
      request: { action: 'decline' },
      actions: actionsLanding(undefined),
      read: async () => null
    })
    expect(change).toBeNull()
  })
})
