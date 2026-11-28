import { describe, expect, it } from 'vitest'
import type { Task } from '@slayzone/task-contracts'
import { ArchivedRows, liveRowsOf } from './archived-rows'
import type { BoardRows } from './board-patch'

const t = (id: string, archived = false) =>
  ({ id, title: id, archived_at: archived ? '2026-01-01' : null }) as Task
const rows = (tasks: Task[], extra: Partial<BoardRows> = {}): BoardRows => ({
  tasks,
  taskTags: {},
  blockedTaskIds: [],
  ...extra
})

describe('liveRowsOf', () => {
  it('drops archived rows (a board without them patches them out)', () => {
    const r = rows([t('a'), t('b', true)], {
      taskTags: { a: ['x'], b: ['y'] },
      blockedTaskIds: ['b']
    })
    expect(liveRowsOf(r)).toEqual(rows([t('a')], { taskTags: { a: ['x'] }, blockedTaskIds: [] }))
  })
})

describe('ArchivedRows', () => {
  it('keeps the archived rows a patch names, with their tags and blocked flag', () => {
    const s = new ArchivedRows()
    const changed = s.stash(
      'h',
      ['a', 'b'],
      rows([t('a'), t('b', true)], { taskTags: { b: ['tag'] }, blockedTaskIds: ['b'] })
    )
    expect(changed).toBe(true)
    expect(s.entries('h')).toEqual([{ task: t('b', true), tags: ['tag'], blocked: true }])
  })

  it('forgets a named row that is live again or gone', () => {
    const s = new ArchivedRows()
    s.stash('h', ['a', 'b'], rows([t('a', true), t('b', true)]))
    expect(s.stash('h', ['a', 'b'], rows([t('a')]))).toBe(true)
    expect(s.entries('h')).toEqual([])
    expect(s.stash('h', ['zz'], rows([]))).toBe(false)
  })

  it('a stash that changes nothing reports no change', () => {
    const s = new ArchivedRows()
    const r = rows([t('a', true)])
    s.stash('h', ['a'], r)
    expect(s.stash('h', ['a'], r)).toBe(false)
  })

  it('keeps hubs apart; ids lists what a refresh must re-read', () => {
    const s = new ArchivedRows()
    s.put('h1', t('a', true))
    s.put('h2', t('b', true))
    expect(s.ids('h1')).toEqual(['a'])
    expect(s.entries('h2').map((e) => e.task.id)).toEqual(['b'])
    s.dropHub('h2')
    expect(s.ids('h2')).toEqual([])
  })
})
