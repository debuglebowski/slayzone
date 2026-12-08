import { describe, expect, it } from 'vitest'
import {
  addToEdits,
  applyRowEdits,
  arrangeRows,
  columnAfterDrop,
  columnValueOf,
  overlayRows,
  rankEdits,
  type RowEdits
} from './optimistic-rows'

interface Card {
  id: string
  project_id: string
  status: string
  priority: number
  order: number
}

const card = (id: string, over: Partial<Card> = {}): Card => ({
  id,
  project_id: 'proj',
  status: 'todo',
  priority: 3,
  order: 0,
  ...over
})

/** A minimal stand-in for a React state setter: updaters run in call order. */
function stateOf<T>(initial: T[]) {
  let value = initial
  return {
    get: () => value,
    set: (next: T[] | ((prev: T[]) => T[])) => {
      value = typeof next === 'function' ? next(value) : next
    }
  }
}

describe('applyRowEdits', () => {
  it('writes the named rows and reports what it overwrote', () => {
    const rows = [card('a', { order: 4 }), card('b', { order: 7 })]
    const replaced: RowEdits<Card> = new Map()
    const out = applyRowEdits(rows, new Map([['b', { order: 0, status: 'done' }]]), replaced)
    expect(out.map((r) => [r.id, r.order, r.status])).toEqual([
      ['a', 4, 'todo'],
      ['b', 0, 'done']
    ])
    expect(out[0]).toBe(rows[0])
    expect(replaced.get('b')).toEqual({ order: 7, status: 'todo' })
  })

  it('hands back the same array when no row is named', () => {
    const rows = [card('a')]
    expect(applyRowEdits(rows, new Map([['zz', { order: 1 }]]))).toBe(rows)
    expect(applyRowEdits(rows, new Map())).toBe(rows)
  })
})

describe('overlayRows', () => {
  it('undo restores only the fields it changed, keeping edits made in between', () => {
    const state = stateOf([card('a', { order: 2, priority: 1 })])
    const undo = overlayRows<Card>(state.set, new Map([['a', { order: 9 }]]))
    expect(state.get()[0].order).toBe(9)
    state.set((rows) => rows.map((r) => ({ ...r, priority: 5 })))
    undo()
    expect(state.get()[0]).toMatchObject({ order: 2, priority: 5 })
  })
})

describe('rankEdits / addToEdits', () => {
  it('ranks by list position and merges extra values', () => {
    const edits = rankEdits<Card>(['x', 'y'], 'order')
    addToEdits<Card>(edits, ['y', 'z'], { status: 'done' })
    expect([...edits]).toEqual([
      ['x', { order: 0 }],
      ['y', { order: 1, status: 'done' }],
      ['z', { status: 'done' }]
    ])
  })
})

describe('arrangeRows', () => {
  it('puts the listed rows first, skips unknown ids and repeats, keeps the rest in place', () => {
    const rows = ['a', 'b', 'c', 'd'].map((id) => card(id))
    const ids = arrangeRows(rows, ['c', 'ghost', 'a', 'c']).map((r) => r.id)
    expect(ids).toEqual(['c', 'a', 'b', 'd'])
  })
})

describe('columnValueOf', () => {
  it('maps status and priority columns, refuses the rest', () => {
    expect(columnValueOf('status', 'in_progress')).toEqual({ status: 'in_progress' })
    expect(columnValueOf('priority', 'p2')).toEqual({ priority: 2 })
    expect(columnValueOf('priority', 'later')).toBeNull()
    expect(columnValueOf('due_date', 'today')).toBeNull()
    expect(columnValueOf('none', 'all')).toBeNull()
  })
})

describe('columnAfterDrop', () => {
  const board = [
    card('t2', { order: 2 }),
    card('t0', { order: 0 }),
    card('t1', { order: 1 }),
    card('elsewhere', { project_id: 'other', order: 0 }),
    card('done', { status: 'done', order: 0 }),
    card('mover', { status: 'done', order: 1 })
  ]

  it('splices the incoming tasks in at the index, among the project column sorted by order', () => {
    expect(columnAfterDrop(board, 'proj', { status: 'todo' }, ['mover'], 1)).toEqual([
      't0',
      'mover',
      't1',
      't2'
    ])
  })

  it('clamps the index and keeps several incoming tasks together in their order', () => {
    expect(columnAfterDrop(board, 'proj', { status: 'todo' }, ['mover', 'done'], 99)).toEqual([
      't0',
      't1',
      't2',
      'mover',
      'done'
    ])
    expect(columnAfterDrop(board, 'proj', { status: 'todo' }, ['mover'], -3)[0]).toBe('mover')
  })

  it('leaves a moving task out of its own target column before placing it', () => {
    expect(columnAfterDrop(board, 'proj', { status: 'todo' }, ['t2'], 0)).toEqual([
      't2',
      't0',
      't1'
    ])
  })

  it('groups by priority too', () => {
    expect(columnAfterDrop(board, 'proj', { priority: 3 }, ['t1'], 0)).toEqual([
      't1',
      't0',
      'done',
      'mover',
      't2'
    ])
  })
})
