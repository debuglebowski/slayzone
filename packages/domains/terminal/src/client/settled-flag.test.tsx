// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useFlagAfter } from './settled-flag'

describe('useFlagAfter', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('a flag on for less than the delay never shows', () => {
    const { result, rerender } = renderHook(({ on }) => useFlagAfter(on, 300), {
      initialProps: { on: false }
    })
    rerender({ on: true })
    expect(result.current).toBe(false)
    act(() => vi.advanceTimersByTime(299))
    expect(result.current).toBe(false)
    rerender({ on: false })
    act(() => vi.advanceTimersByTime(1000))
    expect(result.current).toBe(false)
  })

  it('a flag on for longer shows after the delay, and goes at once', () => {
    const { result, rerender } = renderHook(({ on }) => useFlagAfter(on, 300), {
      initialProps: { on: false }
    })
    rerender({ on: true })
    act(() => vi.advanceTimersByTime(300))
    expect(result.current).toBe(true)
    rerender({ on: false })
    expect(result.current).toBe(false)
  })
})
