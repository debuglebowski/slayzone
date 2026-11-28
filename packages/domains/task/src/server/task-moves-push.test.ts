/**
 * `taskMoves.onChanged`: a ping per move write, a burst (a running move's steps) as one
 * trailing ping per window — what a client reads moves again on, instead of polling.
 */
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { taskMovesRouter } from './task-moves-router'
import { emitTaskMovesChanged } from './task-moves-events'

type Obs = { subscribe: (o: { next: () => void }) => { unsubscribe: () => void } }

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

test('pings at once, then merges a burst into one trailing ping', async () => {
  const caller = taskMovesRouter.createCaller({} as never)
  let pings = 0
  const sub = ((await caller.onChanged()) as unknown as Obs).subscribe({ next: () => pings++ })
  emitTaskMovesChanged()
  expect(pings).toBe(1)
  emitTaskMovesChanged()
  emitTaskMovesChanged()
  expect(pings).toBe(1)
  vi.advanceTimersByTime(500)
  expect(pings).toBe(2)
  vi.advanceTimersByTime(2000)
  expect(pings).toBe(2)
  emitTaskMovesChanged()
  expect(pings).toBe(3)
  sub.unsubscribe()
  emitTaskMovesChanged()
  vi.advanceTimersByTime(1000)
  expect(pings).toBe(3)
})
