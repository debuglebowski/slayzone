// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import {
  setTaskHoverPrefetcher,
  TASK_HOVER_INTENT_MS,
  useTaskHoverPrefetch
} from './taskHoverPrefetch'

describe('useTaskHoverPrefetch', () => {
  const prefetch = vi.fn()
  let unset: () => void
  beforeEach(() => {
    vi.useFakeTimers()
    prefetch.mockReset()
    unset = setTaskHoverPrefetcher(prefetch)
  })
  afterEach(() => {
    unset()
    vi.useRealTimers()
  })

  it('a pointer that rests on the task prefetches its page once', () => {
    const { result } = renderHook(() => useTaskHoverPrefetch('t1'))
    result.current.onPointerEnter()
    vi.advanceTimersByTime(TASK_HOVER_INTENT_MS)
    expect(prefetch).toHaveBeenCalledWith('t1')
    expect(prefetch).toHaveBeenCalledTimes(1)
  })

  it('a pointer passing over it does not', () => {
    const { result } = renderHook(() => useTaskHoverPrefetch('t1'))
    result.current.onPointerEnter()
    vi.advanceTimersByTime(TASK_HOVER_INTENT_MS - 1)
    result.current.onPointerLeave()
    vi.advanceTimersByTime(TASK_HOVER_INTENT_MS)
    expect(prefetch).not.toHaveBeenCalled()
  })

  it('an unmount cancels a pending prefetch', () => {
    const { result, unmount } = renderHook(() => useTaskHoverPrefetch('t1'))
    result.current.onPointerEnter()
    unmount()
    vi.advanceTimersByTime(TASK_HOVER_INTENT_MS)
    expect(prefetch).not.toHaveBeenCalled()
  })

  it('does nothing while no prefetcher is set (no app shell)', () => {
    unset()
    const { result } = renderHook(() => useTaskHoverPrefetch('t1'))
    result.current.onPointerEnter()
    expect(() => vi.advanceTimersByTime(TASK_HOVER_INTENT_MS)).not.toThrow()
    expect(prefetch).not.toHaveBeenCalled()
  })
})
