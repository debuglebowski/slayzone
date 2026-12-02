// @vitest-environment jsdom
/**
 * The space builder's undo / redo: every change to the spaces while it is open is a
 * step (quick runs of changes are one), undo and redo put the spaces back exactly, and
 * putting them back is not itself a step.
 */
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultSpaces, useTabStore } from '@slayzone/tabs-state'
import { useSpacesHistory } from './useSpacesHistory'

const store = useTabStore
const spaces = () => store.getState().spaces
const nameOf = (id: string) => spaces().find((s) => s.id === id)?.name

beforeEach(() => {
  // Not loaded: nothing is saved while these run. The builder edits spaces while they are on.
  store.setState({ ...store.getInitialState(), spacesEnabled: true })
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 1, 12, 0, 0))
})
afterEach(() => vi.useRealTimers())

/** Change the spaces, as the builder does, `ms` after the previous change. */
function change(edit: () => void, ms = 1_000): void {
  vi.advanceTimersByTime(ms)
  act(edit)
}

describe('useSpacesHistory', () => {
  it('undo puts the spaces back as they were; redo brings the change back', () => {
    const { result } = renderHook(() => useSpacesHistory())
    expect(result.current).toMatchObject({ canUndo: false, canRedo: false })
    const before = spaces()
    change(() => store.getState().renameSpace('today', 'Morning'))
    change(() => store.getState().removeBlock('agents', 'agents:running'))
    const after = spaces()
    expect(result.current).toMatchObject({ canUndo: true, canRedo: false })

    act(() => result.current.undo())
    expect(spaces().find((s) => s.id === 'agents')?.blocks).toHaveLength(3)
    expect(nameOf('today')).toBe('Morning')
    act(() => result.current.undo())
    expect(spaces()).toEqual(before)
    expect(result.current).toMatchObject({ canUndo: false, canRedo: true })

    act(() => result.current.redo())
    act(() => result.current.redo())
    expect(spaces()).toEqual(after)
    expect(result.current).toMatchObject({ canUndo: true, canRedo: false })
  })

  it('changes in quick succession (typing a name) are one step', () => {
    const { result } = renderHook(() => useSpacesHistory())
    change(() => store.getState().renameSpace('today', 'M'))
    change(() => store.getState().renameSpace('today', 'Mo'), 100)
    change(() => store.getState().renameSpace('today', 'Mor'), 100)
    act(() => result.current.undo())
    expect(nameOf('today')).toBe('Today')
    expect(result.current.canUndo).toBe(false)
  })

  it('a new change after an undo drops what could have been redone', () => {
    const { result } = renderHook(() => useSpacesHistory())
    change(() => store.getState().renameSpace('today', 'Morning'))
    act(() => result.current.undo())
    expect(result.current.canRedo).toBe(true)
    // Right after the undo: still its own step, not merged into the undo.
    change(() => store.getState().setSpaceIcon('today', 'star'), 10)
    expect(result.current).toMatchObject({ canUndo: true, canRedo: false })
    act(() => result.current.undo())
    expect(spaces()).toEqual(defaultSpaces())
  })

  it('changes made outside the builder count too; showing another space does not', () => {
    const { result } = renderHook(() => useSpacesHistory())
    change(() => store.getState().applySpace('agents'))
    expect(result.current.canUndo).toBe(false)
    change(() => store.getState().updateActiveProjectsBlock({ projects: 'all' }))
    expect(result.current.canUndo).toBe(false) // Agents has no Projects block: no change
    change(() => store.getState().applySpace('today'))
    change(() => store.getState().updateActiveProjectsBlock({ projects: 'all' }))
    expect(result.current.canUndo).toBe(true)
    act(() => result.current.undo())
    expect(spaces()).toEqual(defaultSpaces())
  })

  it('undoing a deleted space brings it back; the shown space stays valid', () => {
    const { result } = renderHook(() => useSpacesHistory())
    change(() => store.getState().applySpace('agents'))
    change(() => store.getState().deleteSpace('agents'))
    expect(store.getState().activeSpaceId).toBe('today')
    act(() => result.current.undo())
    expect(spaces()).toEqual(defaultSpaces())
    expect(store.getState().activeSpaceId).toBe('today')
    act(() => result.current.redo())
    expect(spaces().some((s) => s.id === 'agents')).toBe(false)
  })

  it('opening the builder starts a fresh history', () => {
    const first = renderHook(() => useSpacesHistory())
    change(() => store.getState().renameSpace('today', 'Morning'))
    expect(first.result.current.canUndo).toBe(true)
    first.unmount()
    // Closed: changes are no longer recorded anywhere.
    change(() => store.getState().renameSpace('today', 'Evening'))
    const second = renderHook(() => useSpacesHistory())
    expect(second.result.current).toMatchObject({ canUndo: false, canRedo: false })
  })
})
