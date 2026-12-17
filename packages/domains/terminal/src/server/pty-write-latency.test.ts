/**
 * Keystroke latency over a slow link: the app's writer (`createOrderedPtyWriter`) →
 * a link with a fixed round trip → the hub's checks, each taking a different time →
 * the hub's reorder buffer (`createPtyWriteOrder`) → the session. Measures, per key,
 * the time from typing it to the session getting it: one write in flight at a time
 * (an older hub) against several, numbered (`pty-write-order`). Deterministic: fake
 * clock, seeded check times.
 */
import { createOrderedPtyWriter, type PtyWriteOrder } from '@slayzone/transport/direct-client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPtyWriteOrder } from './pty-write-order'

const CHECK_MS_MAX = 15
const KEY_EVERY_MS = 10
const KEYS = 'echo hello world\r'.repeat(3)

afterEach(() => {
  vi.useRealTimers()
})

/** Small seeded PRNG: the same check times on every run. */
function seeded(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

async function typeOverSlowLink(
  rttMs: number,
  hubOrders: boolean
): Promise<{
  received: string
  meanMs: number
  maxMs: number
}> {
  vi.useFakeTimers()
  const random = seeded(7)
  const hubOrder = createPtyWriteOrder()
  const typedAt: number[] = []
  const latencies: number[] = []
  let received = ''

  const session = (data: string): boolean => {
    for (let i = 0; i < data.length; i++) {
      latencies.push(Date.now() - (typedAt[received.length + i] ?? Number.NaN))
    }
    received += data
    return true
  }
  const writer = createOrderedPtyWriter({
    isDirect: () => false,
    hubOrders: () => hubOrders,
    send: (_path, data, order?: PtyWriteOrder) =>
      new Promise<boolean>((resolve, reject) => {
        // Half the round trip there, the hub's async checks, then the handler.
        setTimeout(
          () => {
            const run = () => session(data)
            const handled = order
              ? hubOrder.admit(`u\0${order.stream}\0s1`, order.seq, run)
              : Promise.resolve(run())
            // Half the round trip back.
            handled.then(
              (v) => setTimeout(() => resolve(v === true), rttMs / 2),
              (err) => setTimeout(() => reject(err), rttMs / 2)
            )
          },
          rttMs / 2 + Math.round(random() * CHECK_MS_MAX)
        )
      })
  })

  const done: Promise<boolean>[] = []
  for (const key of KEYS) {
    typedAt.push(Date.now())
    done.push(writer.write(key))
    await vi.advanceTimersByTimeAsync(KEY_EVERY_MS)
  }
  await vi.advanceTimersByTimeAsync(10 * rttMs)
  expect(await Promise.all(done)).toEqual(KEYS.split('').map(() => true))

  const mean = latencies.reduce((a, b) => a + b, 0) / latencies.length
  return { received, meanMs: Math.round(mean), maxMs: Math.max(...latencies) }
}

describe('keystroke latency over a slow link', () => {
  it.each([60, 150])(
    'RTT %i ms: numbered keys in flight reach the session in order, about one way after typing',
    async (rttMs) => {
      const before = await typeOverSlowLink(rttMs, false)
      const after = await typeOverSlowLink(rttMs, true)
      // Echo = the session's output coming back: another half round trip.
      console.log(
        `RTT ${rttMs} ms, checks 0–${CHECK_MS_MAX} ms, a key every ${KEY_EVERY_MS} ms, keystroke → session ` +
          `(echo +${rttMs / 2}): one in flight mean ${before.meanMs} / max ${before.maxMs} ms; ` +
          `numbered mean ${after.meanMs} / max ${after.maxMs} ms`
      )
      expect(before.received).toBe(KEYS)
      expect(after.received).toBe(KEYS)
      // One way plus the slowest check: no key waits for an earlier key's answer.
      const oneWayMax = rttMs / 2 + CHECK_MS_MAX
      expect(after.maxMs).toBeLessThanOrEqual(oneWayMax)
      // One at a time, a key typed during a round trip waits for its answer.
      expect(before.maxMs).toBeGreaterThan(rttMs + rttMs / 2)
      expect(after.meanMs).toBeLessThan(before.meanMs * 0.6)
    }
  )
})
