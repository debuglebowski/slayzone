// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useAutoRetryOpen } from './useAutoRetryOpen'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

type Props = { active: boolean; failed: boolean; loading: boolean }
function mount(initial: Props) {
  const retry = vi.fn()
  const hook = renderHook((props: Props) => useAutoRetryOpen({ ...props, retry }), {
    initialProps: initial
  })
  return { retry, ...hook }
}

test('a failed open retries by itself, backing off from 5 s to at most 60 s', () => {
  // 2026-12-15: every chat open timed out while the computer was busy; once it was
  // free again, each failed tab stayed failed until the user pressed Retry.
  const { retry, rerender } = mount({ active: true, failed: true, loading: false })
  vi.advanceTimersByTime(4_999)
  expect(retry).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(retry).toHaveBeenCalledTimes(1)
  // The retry's load runs, then fails again: the next waits twice as long.
  rerender({ active: true, failed: true, loading: true })
  rerender({ active: true, failed: true, loading: false })
  vi.advanceTimersByTime(9_999)
  expect(retry).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(1)
  expect(retry).toHaveBeenCalledTimes(2)
  for (let i = 0; i < 6; i++) {
    rerender({ active: true, failed: true, loading: true })
    rerender({ active: true, failed: true, loading: false })
    vi.advanceTimersByTime(60_000)
  }
  expect(retry).toHaveBeenCalledTimes(8)
})

test('no retry while a load runs, while hidden, or once it opened; a new failure starts at 5 s', () => {
  const { retry, rerender } = mount({ active: true, failed: true, loading: true })
  vi.advanceTimersByTime(30_000)
  expect(retry).not.toHaveBeenCalled()
  rerender({ active: false, failed: true, loading: false })
  vi.advanceTimersByTime(30_000)
  expect(retry).not.toHaveBeenCalled()
  rerender({ active: true, failed: true, loading: false })
  vi.advanceTimersByTime(5_000)
  expect(retry).toHaveBeenCalledTimes(1)
  rerender({ active: true, failed: false, loading: false })
  vi.advanceTimersByTime(120_000)
  expect(retry).toHaveBeenCalledTimes(1)
  rerender({ active: true, failed: true, loading: false })
  vi.advanceTimersByTime(5_000)
  expect(retry).toHaveBeenCalledTimes(2)
})
