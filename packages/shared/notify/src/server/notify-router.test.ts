import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TypedEmitter } from '@slayzone/platform/events'
import type { TasksChangedEvent } from '@slayzone/task-contracts'
import { notifyRouter } from './notify-router'
import { getBoardJournal, setNotifyEvents, type NotifyEventMap } from './notify-events'
import { runWithSecurityContext } from '@slayzone/platform/security-log'

type Obs = {
  subscribe: (o: { next: (v: TasksChangedEvent) => void }) => { unsubscribe: () => void }
}

describe('notify.onTasksChanged', () => {
  const ev = new TypedEmitter<NotifyEventMap>()
  beforeEach(() => {
    vi.useFakeTimers()
    setNotifyEvents(ev)
  })
  afterEach(() => vi.useRealTimers())

  async function listen(input?: { boardParts: true; revisions?: true; changeKinds?: true }) {
    const caller = notifyRouter.createCaller({} as never)
    const got: TasksChangedEvent[] = []
    const obs = (await caller.onTasksChanged(input)) as unknown as Obs
    const sub = obs.subscribe({ next: (v) => got.push(v) })
    return { got, stop: () => sub.unsubscribe() }
  }

  it('names the parts to a subscriber that asked for them', async () => {
    const l = await listen({ boardParts: true })
    ev.emit('tasks-changed', { taskIds: [], parts: ['tags'] })
    expect(l.got).toEqual([{ taskIds: [], parts: ['tags'] }])
    l.stop()
  })

  it('sends unknown scope for a named part to a subscriber that did not ask (older client)', async () => {
    const l = await listen()
    ev.emit('tasks-changed', { taskIds: ['a'], parts: ['projects'] })
    expect(l.got).toEqual([{ taskIds: null }])
    l.stop()
  })

  it('a rows-only change reads the same to both', async () => {
    const parts = await listen({ boardParts: true })
    const legacy = await listen()
    ev.emit('tasks-changed', { taskIds: ['a'] })
    expect(parts.got).toEqual([{ taskIds: ['a'] }])
    expect(legacy.got).toEqual([{ taskIds: ['a'] }])
    parts.stop()
    legacy.stop()
  })

  it('names no revision to a subscriber that did not ask', async () => {
    const l = await listen({ boardParts: true })
    ev.emit('tasks-changed', { taskIds: ['a'] })
    expect(l.got[0]).not.toHaveProperty('revision')
    l.stop()
  })

  it("carries the journal's revision to a subscriber that asked (`revisions`)", async () => {
    const l = await listen({ boardParts: true, revisions: true })
    ev.emit('tasks-changed', { taskIds: ['a'] })
    const journal = getBoardJournal()!
    expect(l.got).toEqual([{ taskIds: ['a'], revision: journal.revision }])
    ev.emit('tasks-changed', { taskIds: ['b'] })
    ev.emit('tasks-changed', undefined)
    await vi.advanceTimersByTimeAsync(250)
    expect(l.got[1]).toEqual({ taskIds: null, revision: journal.revision })
    l.stop()
  })

  it('never names a revision past a change still waiting in another bucket', async () => {
    const l = await listen({ boardParts: true, revisions: true })
    const journal = getBoardJournal()!
    const as = (actor: string, run: () => void) =>
      runWithSecurityContext({ actor, ip: null, route: null }, run)
    // Both buckets open (their first change went out at once).
    as('x', () => ev.emit('tasks-changed', { taskIds: ['x1'] }))
    as('y', () => ev.emit('tasks-changed', { taskIds: ['y1'] }))
    l.got.length = 0
    // y's next change waits in y's bucket; x's after it: x's delivery must not cover y's.
    as('y', () => ev.emit('tasks-changed', { taskIds: ['y2'] }))
    const yWaiting = journal.revision
    as('x', () => ev.emit('tasks-changed', { taskIds: ['x2'] }))
    await vi.advanceTimersByTimeAsync(250)
    const x = l.got.find((e) => e.taskIds?.includes('x2'))!
    const y = l.got.find((e) => e.taskIds?.includes('y2'))!
    expect((x as { revision: number }).revision).toBeLessThan(yWaiting)
    expect((y as { revision: number }).revision).toBe(journal.revision)
    l.stop()
  })

  it('records every change in one journal, however often the bus is set', () => {
    setNotifyEvents(ev)
    const journal = getBoardJournal()!
    const before = journal.revision
    ev.emit('tasks-changed', { taskIds: ['a'] })
    expect(journal.revision).toBe(before + 1)
  })

  it('names the change kinds to a subscriber that asked (`changeKinds`)', async () => {
    const l = await listen({ boardParts: true, changeKinds: true })
    ev.emit('tasks-changed', { taskIds: ['a'], kinds: ['artifacts'] })
    expect(l.got).toEqual([{ taskIds: ['a'], kinds: ['artifacts'] }])
    l.stop()
  })

  it('sends a change without kinds as such (any kind) to a subscriber that asked', async () => {
    const l = await listen({ boardParts: true, changeKinds: true })
    ev.emit('tasks-changed', { taskIds: ['a'] })
    expect(l.got).toEqual([{ taskIds: ['a'] }])
    l.stop()
  })

  it('names no kinds to a subscriber that did not ask (older client)', async () => {
    const l = await listen({ boardParts: true })
    ev.emit('tasks-changed', { taskIds: ['a'], kinds: ['reports'] })
    expect(l.got).toEqual([{ taskIds: ['a'] }])
    l.stop()
  })
})
