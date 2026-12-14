/**
 * The `/trpc` socket registry's IdP-role deadline (trpc-connections.ts `setDeadline`):
 * at an account's persisted evidence deadline its sockets close SYNCHRONOUSLY — with a
 * revalidation held unresolved, nothing runs between the deadline and the close — unless
 * the deadline already moved forward (the sweep re-proved the account ahead of time).
 *
 * Run with: vitest (packages/shared/test-utils/vitest.harness.config.ts)
 */
import { expect, test } from 'vitest'
import {
  createTrpcConnectionRegistry,
  SESSION_ENDED_CLOSE_CODE,
  type TrackedSocket
} from './trpc-connections.js'

function fakeClock() {
  let now = 1_000_000
  const timeouts: Array<{ at: number; fn: () => void; cleared: boolean }> = []
  return {
    timers: {
      setInterval: () => ({}),
      clearInterval: () => undefined,
      setTimeout: (fn: () => void, ms: number) => {
        const t = { at: now + ms, fn, cleared: false }
        timeouts.push(t)
        return t
      },
      clearTimeout: (h: unknown) => {
        ;(h as { cleared: boolean }).cleared = true
      },
      now: () => now
    },
    /** Move the clock to `at` and fire every due timer, in order. */
    advanceTo(at: number) {
      now = at
      for (const t of [...timeouts].sort((a, b) => a.at - b.at)) {
        if (!t.cleared && t.at <= now) {
          t.cleared = true
          t.fn()
        }
      }
    },
    get now() {
      return now
    }
  }
}

function socket() {
  const closes: Array<[number | undefined, string | undefined]> = []
  const s: TrackedSocket & { closes: typeof closes; open: boolean } = {
    readyState: 1,
    closes,
    open: true,
    close(code, reason) {
      closes.push([code, reason])
      s.open = false
    },
    once: () => undefined
  }
  return s
}

test('at the exact deadline the socket closes synchronously — no revalidation is awaited, none even started', () => {
  const clock = fakeClock()
  const registry = createTrpcConnectionRegistry({ timers: clock.timers })
  let revalidations = 0
  const held = new Promise<string | null>(() => undefined) // a refresh that never answers
  const s = socket()
  const deadline = clock.now + 3_600_000
  registry.setDeadline(() => deadline)
  registry.track(s, 'u1', () => {
    revalidations++
    return held
  })
  clock.advanceTo(deadline - 1)
  expect(s.open).toBe(true)
  clock.advanceTo(deadline)
  // Synchronously inside the timer callback: closed, and nothing awaited first.
  expect(s.open).toBe(false)
  expect(s.closes).toEqual([[SESSION_ENDED_CLOSE_CODE, 'role evidence expired']])
  expect(revalidations).toBe(0)
  expect(registry.count('u1')).toBe(0)
})

test('re-proven before the deadline (a later persisted deadline): kept and re-armed, closed at the new one', () => {
  const clock = fakeClock()
  const registry = createTrpcConnectionRegistry({ timers: clock.timers })
  const s = socket()
  let deadline = clock.now + 3_600_000
  registry.setDeadline(() => deadline)
  registry.track(s, 'u1', async () => 'u1')
  // The sweep refreshed the account 5 minutes ahead: the persisted deadline moved.
  deadline += 3_600_000
  clock.advanceTo(clock.now + 3_600_000)
  expect(s.open).toBe(true)
  clock.advanceTo(deadline)
  expect(s.open).toBe(false)
})

test('no evidence (deadline 0) or an unreadable deadline: closed at once', () => {
  const clock = fakeClock()
  const registry = createTrpcConnectionRegistry({ timers: clock.timers })
  const a = socket()
  const b = socket()
  registry.setDeadline((userId) => {
    if (userId === 'boom') throw new Error('db')
    return 0
  })
  registry.track(a, 'none', async () => 'none')
  registry.track(b, 'boom', async () => 'boom')
  clock.advanceTo(clock.now)
  expect(a.open).toBe(false)
  expect(b.open).toBe(false)
})

test('without setDeadline (mode off) no deadline timer exists: unchanged behaviour', () => {
  const clock = fakeClock()
  const registry = createTrpcConnectionRegistry({ timers: clock.timers })
  const s = socket()
  registry.track(s, 'u1', async () => 'u1')
  clock.advanceTo(clock.now + 10 * 3_600_000)
  expect(s.open).toBe(true)
})

// ── A socket whose credential could not be checked (`trackPending`) ─────────────────

/** A socket whose `close` listener the test fires. */
function closableSocket() {
  const s = socket()
  let onClose: (() => void) | null = null
  s.once = (_event, listener) => {
    onClose = listener
    return s
  }
  return Object.assign(s, { fireClose: () => onClose?.() })
}

const flush = () => new Promise<void>((r) => setTimeout(r, 0))

test('pending: re-checked at 30s, then doubling to a 15 min cap, until it resolves', async () => {
  const clock = fakeClock()
  const registry = createTrpcConnectionRegistry({ timers: clock.timers })
  const s = closableSocket()
  const checks: number[] = []
  const start = clock.now
  registry.trackPending(s, {
    recheck: async () => {
      checks.push(clock.now - start)
      return 'unavailable'
    },
    onProven: () => undefined,
    onRefused: () => undefined
  })
  for (const at of [30, 90, 210, 450, 930, 1830, 2730]) {
    clock.advanceTo(start + at * 1000)
    await flush()
  }
  expect(checks).toEqual([30, 90, 210, 450, 930, 1830, 2730].map((sec) => sec * 1000))
  expect(registry.pendingCount()).toBe(1)
})

test('pending → proven: onProven once, no longer tracked; the socket is not closed', async () => {
  const clock = fakeClock()
  const registry = createTrpcConnectionRegistry({ timers: clock.timers })
  const s = closableSocket()
  let proven = 0
  registry.trackPending(s, {
    recheck: async () => 'principal',
    onProven: () => proven++,
    onRefused: () => undefined
  })
  clock.advanceTo(clock.now + 30_000)
  await flush()
  expect(proven).toBe(1)
  expect(s.open).toBe(true)
  expect(registry.pendingCount()).toBe(0)
})

test('pending → refused: onRefused once, no longer tracked', async () => {
  const clock = fakeClock()
  const registry = createTrpcConnectionRegistry({ timers: clock.timers })
  const s = closableSocket()
  let refused = 0
  registry.trackPending(s, {
    recheck: async () => 'refused',
    onProven: () => undefined,
    onRefused: () => refused++
  })
  clock.advanceTo(clock.now + 30_000)
  await flush()
  expect(refused).toBe(1)
  expect(registry.pendingCount()).toBe(0)
})

test('pending: a recheck that throws counts as unavailable; a closed socket is forgotten', async () => {
  const clock = fakeClock()
  const registry = createTrpcConnectionRegistry({ timers: clock.timers })
  const s = closableSocket()
  let checks = 0
  registry.trackPending(s, {
    recheck: async () => {
      checks++
      throw new Error('SQLITE_BUSY')
    },
    onProven: () => undefined,
    onRefused: () => undefined
  })
  clock.advanceTo(clock.now + 30_000)
  await flush()
  expect(checks).toBe(1)
  expect(registry.pendingCount()).toBe(1)
  s.fireClose()
  expect(registry.pendingCount()).toBe(0)
  clock.advanceTo(clock.now + 60_000)
  await flush()
  expect(checks).toBe(1)
})

test('userOf names the account a tracked socket signed in as; null for any other socket', () => {
  const registry = createTrpcConnectionRegistry({ timers: fakeClock().timers })
  const a = socket()
  const b = socket()
  registry.track(a, 'u1', async () => 'u1')
  expect(registry.userOf(a)).toBe('u1')
  expect(registry.userOf(b)).toBeNull()
  registry.stop()
  expect(registry.userOf(a)).toBeNull()
})
