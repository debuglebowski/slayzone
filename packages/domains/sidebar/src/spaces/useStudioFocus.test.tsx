// @vitest-environment jsdom
/**
 * A block asked to be picked in the Spaces studio (a Views block's Edit…) is picked as
 * the studio opens, or at once when it is already open — and the ask is used up.
 */
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTabStore } from '@slayzone/tabs-state'
import { useStudioFocus } from './useStudioFocus'

const store = useTabStore
beforeEach(() => store.setState(store.getInitialState()))
afterEach(cleanup)

describe('useStudioFocus', () => {
  it('asked before the studio opens: picked on open, the ask cleared', () => {
    store.getState().focusStudioBlock('today', 'today:views')
    const select = vi.fn()
    renderHook(() => useStudioFocus(select))
    expect(select).toHaveBeenCalledWith({ kind: 'block', spaceId: 'today', blockId: 'today:views' })
    expect(store.getState().studioFocus).toBeNull()
  })

  it('asked while it is open: picked at once', () => {
    const select = vi.fn()
    renderHook(() => useStudioFocus(select))
    expect(select).not.toHaveBeenCalled()
    act(() => store.getState().focusStudioBlock('views', 'views:views'))
    expect(select).toHaveBeenCalledWith({ kind: 'block', spaceId: 'views', blockId: 'views:views' })
    expect(store.getState().studioFocus).toBeNull()
  })
})
