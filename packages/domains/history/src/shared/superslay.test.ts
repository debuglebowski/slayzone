import { describe, expect, it } from 'vitest'
import {
  superSlayRedoTarget,
  superSlayUndoTarget,
  withSuperSlayEntry,
  withSuperSlayUndo,
  type SuperSlayHistoryEntry,
  type SuperSlayHistoryKind
} from './superslay'

let n = 0
const entry = (kind: SuperSlayHistoryKind, id = `e${++n}`): SuperSlayHistoryEntry => ({
  id,
  at: ++n,
  kind,
  taskId: 't',
  payload: null,
  undo: null,
  undoneAt: null
})

describe('SuperSlay undo/redo', () => {
  it('undo takes the newest action in effect, skipping what is not an action', () => {
    const list = [entry('acknowledge', 'a'), entry('done', 'b'), entry('show'), entry('slain')]
    expect(superSlayUndoTarget(list)?.id).toBe('b')
    const after = withSuperSlayUndo(list, 'b', 'undone', 10)
    expect(superSlayUndoTarget(after)?.id).toBe('a')
    expect(superSlayRedoTarget(after)?.id).toBe('b')
  })

  it('skips an action whose task changed since (stale)', () => {
    const list = withSuperSlayUndo(
      [entry('acknowledge', 'a'), entry('block', 'b')],
      'b',
      'stale',
      5
    )
    expect(superSlayUndoTarget(list)?.id).toBe('a')
    expect(superSlayRedoTarget(list)).toBeNull()
  })

  it('redo brings back the last undone first', () => {
    let list = [entry('acknowledge', 'a'), entry('snooze', 'b')]
    list = withSuperSlayUndo(list, 'b', 'undone', 10)
    list = withSuperSlayUndo(list, 'a', 'undone', 11)
    expect(superSlayRedoTarget(list)?.id).toBe('a')
    list = withSuperSlayUndo(list, 'a', null, 12)
    expect(superSlayRedoTarget(list)?.id).toBe('b')
    expect(superSlayUndoTarget(list)?.id).toBe('a')
  })

  it('a new action clears redo; what is not an action leaves it', () => {
    let list = withSuperSlayUndo([entry('done', 'a')], 'a', 'undone', 10)
    const shown = withSuperSlayEntry(list, entry('show'))
    expect(shown.finalized).toEqual([])
    expect(superSlayRedoTarget(shown.entries)?.id).toBe('a')
    const acted = withSuperSlayEntry(list, entry('acknowledge', 'c'))
    expect(acted.finalized.map((e) => [e.id, e.undo])).toEqual([['a', 'final']])
    list = acted.entries
    expect(superSlayRedoTarget(list)).toBeNull()
    expect(superSlayUndoTarget(list)?.id).toBe('c')
  })
})
