import { expect, test } from 'vitest'
import { advanceOpenRetry, chatOpenWaiting } from './chat-open-waiting'

test('nothing failed: nothing waits', () => {
  expect(chatOpenWaiting({ openError: null, hubReconnecting: true, retry: 'asked' })).toBeNull()
})

test('the hub socket is down: the failure waits for it', () => {
  expect(chatOpenWaiting({ openError: 'x', hubReconnecting: true, retry: null })).toBe('hub')
})

test('a reload nobody asked for keeps the failure on screen (no flipping to "Reopening")', () => {
  expect(chatOpenWaiting({ openError: 'x', hubReconnecting: false, retry: null })).toBeNull()
})

test("the user's Retry reopens until a load after it ends", () => {
  expect(chatOpenWaiting({ openError: 'x', hubReconnecting: false, retry: 'asked' })).toBe('reopen')
  expect(chatOpenWaiting({ openError: 'x', hubReconnecting: false, retry: 'loading' })).toBe(
    'reopen'
  )
})

test('a Retry lasts from the click through the load it starts, then ends', () => {
  // Clicked: the availability check runs first, no load yet.
  expect(advanceOpenRetry('asked', false)).toBe('asked')
  // The load starts, and runs.
  expect(advanceOpenRetry('asked', true)).toBe('loading')
  expect(advanceOpenRetry('loading', true)).toBe('loading')
  // It ended (failed again or opened): the Retry is over.
  expect(advanceOpenRetry('loading', false)).toBeNull()
  expect(advanceOpenRetry(null, true)).toBeNull()
})
