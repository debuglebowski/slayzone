import { describe, expect, it, vi } from 'vitest'
import type { TasksTrpcClient } from './trpc'
import {
  BoardRevisions,
  deltaPartsOf,
  deltaRowsOf,
  readBoardCatchUp,
  revisionOf,
  type BoardDelta
} from './board-revisions'

const delta = (over: Partial<BoardDelta> = {}): BoardDelta => ({
  epoch: 'e1',
  revision: 9,
  taskIds: ['a', 'gone'],
  parts: [],
  tasks: [{ id: 'a' } as never],
  taskTags: { a: ['t'] },
  blockedTaskIds: [],
  nextTaskIds: { a: null },
  ...over
})

function clientAnswering(answer: () => unknown) {
  const query = vi.fn(async () => answer())
  return {
    client: { task: { loadBoardChanges: { query } } } as unknown as TasksTrpcClient,
    query
  }
}

describe('revisionOf', () => {
  it('reads the revision a board is up to; none from a hub that keeps none', () => {
    expect(revisionOf({ epoch: 'e1', revision: 3 })).toEqual({ epoch: 'e1', revision: 3 })
    expect(revisionOf({ tasks: [] })).toBeNull()
    expect(revisionOf({ epoch: '', revision: 3 })).toBeNull()
    expect(revisionOf(undefined)).toBeNull()
  })
})

describe('BoardRevisions', () => {
  it('a landed board sets it; an event advances it, never back; another epoch never mixes', () => {
    const r = new BoardRevisions()
    expect(r.held('h')).toBeNull()
    r.landed('h', { epoch: 'e1', revision: 5 })
    r.advance('h', 7)
    r.advance('h', 6)
    r.advance('h', undefined)
    expect(r.held('h')).toEqual({ epoch: 'e1', revision: 7 })
    // A whole board is the truth, even one older than an event seen meanwhile.
    r.landed('h', { epoch: 'e1', revision: 4 })
    expect(r.held('h')).toEqual({ epoch: 'e1', revision: 4 })
    r.landed('h', { tasks: [] })
    expect(r.held('h')).toBeNull()
    r.advance('h', 9)
    expect(r.held('h')).toBeNull()
  })
})

describe('readBoardCatchUp', () => {
  it('asks for what changed since the held revision, as card rows without archived ones', async () => {
    const { client, query } = clientAnswering(() => delta())
    const out = await readBoardCatchUp(client, { epoch: 'e1', revision: 4 })
    expect(query).toHaveBeenCalledWith({
      epoch: 'e1',
      sinceRevision: 4,
      rows: 'card',
      archived: 'exclude'
    })
    expect(out).toEqual({ delta: delta() })
  })

  it('a whole board when none is held (older hub), the hub says so, or the read fails', async () => {
    const never = clientAnswering(() => delta())
    expect(await readBoardCatchUp(never.client, null)).toEqual({ full: 'reconnect' })
    expect(never.query).not.toHaveBeenCalled()
    const full = clientAnswering(() => ({ epoch: 'e2', revision: 0, full: true, reason: 'epoch' }))
    expect(await readBoardCatchUp(full.client, { epoch: 'e1', revision: 4 })).toEqual({
      full: 'reconnect:epoch'
    })
    const failed = clientAnswering(() => {
      throw new Error('down')
    })
    expect(await readBoardCatchUp(failed.client, { epoch: 'e1', revision: 4 })).toEqual({
      full: 'reconnect:delta-failed'
    })
  })
})

describe('a delta as a patch', () => {
  it('its rows patch like loadBoardRows; its lists like a parts reload', () => {
    expect(deltaRowsOf(delta())).toEqual({
      tasks: [{ id: 'a' }],
      taskTags: { a: ['t'] },
      blockedTaskIds: [],
      nextTaskIds: { a: null }
    })
    expect(deltaPartsOf(delta())).toEqual({})
    expect(
      deltaPartsOf(
        delta({
          parts: ['tags', 'projects'],
          tags: [{ id: 'tag' } as never],
          allTaskTags: { a: ['tag'] },
          projects: [{ id: 'p' } as never]
        })
      )
    ).toEqual({ tags: [{ id: 'tag' }], taskTags: { a: ['tag'] }, projects: [{ id: 'p' }] })
  })
})
