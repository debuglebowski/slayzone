// @vitest-environment jsdom
// Every hub's QueryClient (`makeQueryClient`): a poll (`refetchInterval`) runs only
// while the window is shown, and a stale read refetches when it shows again. The
// across-hub backstops and the remaining polls rely on it.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { QueryObserver, focusManager } from '@tanstack/react-query'
import { makeQueryClient } from './provider'

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  focusManager.setFocused(undefined)
  vi.useRealTimers()
})

it('polls only while the window is shown; showing it again reads a stale query', async () => {
  const client = makeQueryClient()
  // As `QueryClientProvider` does: hear focus and visibility.
  client.mount()
  let reads = 0
  const observer = new QueryObserver(client, {
    queryKey: ['polled'],
    queryFn: async () => ++reads,
    refetchInterval: 15_000
  })
  const stop = observer.subscribe(() => undefined)
  await vi.advanceTimersByTimeAsync(0)
  expect(reads).toBe(1)
  await vi.advanceTimersByTimeAsync(30_000)
  expect(reads).toBe(3)
  focusManager.setFocused(false)
  await vi.advanceTimersByTimeAsync(5 * 60_000)
  expect(reads).toBe(3)
  focusManager.setFocused(true)
  await vi.advanceTimersByTimeAsync(0)
  expect(reads).toBe(4)
  stop()
  client.unmount()
})
