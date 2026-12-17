import { describe, expect, it } from 'vitest'
import { runWithSecurityContext } from '@slayzone/platform/security-log'
import { createBoardJournal } from './board-journal'

const asUser = <T>(actor: string, run: () => T): T =>
  runWithSecurityContext({ actor } as never, run) as T

describe('board journal', () => {
  it('counts every change and names what changed since a revision', () => {
    const j = createBoardJournal()
    expect(j.revision).toBe(0)
    j.record({ taskIds: ['a'] })
    const since = j.revision
    j.record({ taskIds: ['b', 'a'] })
    j.record({ taskIds: [], parts: ['tags'] })
    expect(j.revision).toBe(3)
    expect(j.changesSince(since, null)).toEqual({ taskIds: ['b', 'a'], parts: ['tags'] })
    expect(j.changesSince(j.revision, null)).toEqual({ taskIds: [], parts: [] })
  })

  it('each journal has its own epoch', () => {
    expect(createBoardJournal().epoch).not.toBe(createBoardJournal().epoch)
  })

  it('a change of unknown scope since then answers full', () => {
    const j = createBoardJournal()
    j.record({ taskIds: ['a'] })
    j.record(undefined)
    expect(j.changesSince(0, '')).toEqual({ full: 'unscoped' })
    expect(j.changesSince(2, '')).toEqual({ taskIds: [], parts: [] })
  })

  it("another user's unknown-scope change does not reach this user (as the live event)", () => {
    const j = createBoardJournal()
    asUser('u1', () => j.record(undefined))
    asUser('u1', () => j.record({ taskIds: [], parts: ['projects'] }))
    j.record({ taskIds: ['a'] })
    expect(j.changesSince(0, 'u2')).toEqual({ taskIds: ['a'], parts: [] })
    expect(j.changesSince(0, 'u1')).toEqual({ full: 'unscoped' })
    // A hub without login delivers every ping to everyone: every change counts.
    expect(j.changesSince(0, null)).toEqual({ full: 'unscoped' })
  })

  it('an access change answers full to the users it names only', () => {
    const j = createBoardJournal()
    j.noteAccessChanged(['b'])
    expect(j.changesSince(0, 'b')).toEqual({ full: 'access' })
    expect(j.changesSince(0, 'c')).toEqual({ taskIds: [], parts: [] })
    expect(j.changesSince(0, null)).toEqual({ full: 'access' })
  })

  it('a revision older than what it keeps, or ahead of it, answers full', () => {
    const j = createBoardJournal({ capacity: 3 })
    for (const id of ['a', 'b', 'c', 'd', 'e']) j.record({ taskIds: [id] })
    expect(j.changesSince(1, '')).toEqual({ full: 'too-old' })
    expect(j.changesSince(2, '')).toEqual({ taskIds: ['c', 'd', 'e'], parts: [] })
    expect(j.changesSince(9, '')).toEqual({ full: 'ahead' })
    expect(j.changesSince(-1, '')).toEqual({ full: 'too-old' })
  })

  it('reads up to a revision taken earlier (`upTo`)', () => {
    const j = createBoardJournal()
    j.record({ taskIds: ['a'] })
    const at = j.revision
    j.record({ taskIds: ['b'] })
    expect(j.changesSince(0, '', at)).toEqual({ taskIds: ['a'], parts: [] })
  })
})
