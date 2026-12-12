import { describe, expect, it, vi } from 'vitest'
import { createTaskUndoLog, type TaskUndoAction } from './taskUndo'

const action = (label: string): TaskUndoAction => ({
  label,
  tasks: [{ taskId: label, hubId: undefined }],
  undo: vi.fn(),
  redo: vi.fn()
})

describe('task undo log', () => {
  it('orders board and SuperSlay actions together and publishes session undo state', async () => {
    const log = createTaskUndoLog()
    const board = action('board')
    const superSlay = action('SuperSlay')
    const boardId = log.push(board)
    const sessionId = 'session'
    const id = log.push(superSlay, { sessionId, kind: 'done', taskId: 'SuperSlay' })
    log.event(sessionId, 'show', 'next', { via: 'auto' })

    expect(await log.step('undo', boardId)).toMatchObject({ status: 'different' })
    expect(await log.step('undo')).toMatchObject({ status: 'applied', id })
    expect(superSlay.undo).toHaveBeenCalledOnce()
    expect(log.sessionEvents(sessionId)[0]).toMatchObject({ id, undo: 'undone' })
    expect(await log.step('undo', boardId)).toMatchObject({ status: 'applied', id: boardId })
    expect(await log.step('redo')).toMatchObject({ status: 'applied', id: boardId })
    expect(await log.step('redo', id)).toMatchObject({ status: 'applied', id })
    expect(log.sessionEvents(sessionId)[0]).toMatchObject({ id, undo: null })
  })

  it('expires only the ending session and finalizes redo on a new action from either surface', async () => {
    const log = createTaskUndoLog()
    const sessionId = 'session'
    const id = log.push(action('SuperSlay'), { sessionId, kind: 'done', taskId: 'SuperSlay' })
    await log.step('undo', id)
    const boardId = log.push(action('board'))
    expect(log.sessionEvents(sessionId)[0]).toMatchObject({ id, undo: 'final' })
    expect(await log.step('redo')).toMatchObject({ status: 'empty' })
    log.push(action('last'), { sessionId, kind: 'block', taskId: 'last' })
    log.expireSession(sessionId)

    expect(log.sessionEvents(sessionId)).toEqual([])
    expect(await log.step('undo')).toMatchObject({ status: 'applied', id: boardId })
    expect(await log.step('undo')).toMatchObject({ status: 'empty' })
  })

  it('serializes replay and keeps failed actions retryable', async () => {
    const log = createTaskUndoLog()
    const earlier = action('earlier')
    const latest = action('latest')
    const undo = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(undefined)
    log.push(earlier)
    const id = log.push({ ...latest, undo })

    const first = log.step('undo')
    const second = log.step('undo')
    expect(await first).toMatchObject({ status: 'failed', id })
    expect(await second).toMatchObject({ status: 'applied', id })
    expect(undo).toHaveBeenCalledTimes(2)
    expect(earlier.undo).not.toHaveBeenCalled()
  })

  it('keeps a redo that lands during a new action reflected in history', async () => {
    const log = createTaskUndoLog()
    let land = (): void => undefined
    const redo = vi.fn(() => new Promise<void>((resolve) => (land = resolve)))
    const sessionId = 'session'
    const id = log.push(
      { ...action('SuperSlay'), redo },
      { sessionId, kind: 'done', taskId: 'SuperSlay' }
    )
    await log.step('undo', id)
    const redoing = log.step('redo', id)
    await vi.waitFor(() => expect(redo).toHaveBeenCalledOnce())
    const latest = log.push(action('board'))
    land()

    expect(await redoing).toMatchObject({ status: 'applied', id })
    expect(log.sessionEvents(sessionId)[0]).toMatchObject({ undo: null })
    expect(log.target('undo')?.id).toBe(latest)
    expect(log.target('redo')).toBeUndefined()
    await log.step('undo')
    expect(log.target('undo')?.id).toBe(id)
  })

  it('keeps twenty board actions without truncating the SuperSlay session', async () => {
    const log = createTaskUndoLog()
    const first = log.push(action('first board edit'))
    const sessionId = 'session'
    const id = log.push(action('SuperSlay'), { sessionId, kind: 'done', taskId: 'SuperSlay' })
    for (let i = 0; i < 20; i++) log.push(action(`board ${i}`))
    for (let i = 0; i < 20; i++) await log.step('undo')

    expect(log.target('undo')?.id).toBe(id)
    expect(await log.step('undo', first)).toMatchObject({ status: 'different' })
    expect(await log.step('undo', id)).toMatchObject({ status: 'applied' })
    expect(log.target('undo')).toBeUndefined()
  })
})
