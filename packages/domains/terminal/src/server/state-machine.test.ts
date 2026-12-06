/**
 * Tests for StateMachine (terminal state transitions + debounce)
 * Run with: npx tsx packages/domains/terminal/src/main/state-machine.test.ts
 */
import { expect, test } from 'vitest'
import {
  StateMachine,
  activityToTerminalState,
  shouldRefreshIdleClock,
  shouldFlipToIdle,
  shouldFlipToRunningOnInput,
  shouldHibernate,
  pauseRefusal,
  recordWorkingDetection,
  WORKING_DETECTION_WINDOW_MS,
  WORKING_DETECTION_THRESHOLD
} from './state-machine'
import type { TerminalState } from '@slayzone/terminal-contracts'
import type { ActivityState } from './adapters/types'

// Fake timers
let pendingTimers: { id: number; fn: () => void; delay: number; scheduledAt: number }[] = []
let now = 0
let nextId = 1
const realSetTimeout = globalThis.setTimeout
const realClearTimeout = globalThis.clearTimeout

function useFakeTimers() {
  now = 0
  pendingTimers = []
  nextId = 1
  // @ts-expect-error — replacing global setTimeout with fake
  globalThis.setTimeout = (fn: () => void, delay: number) => {
    const id = nextId++
    pendingTimers.push({ id, fn, delay, scheduledAt: now })
    return id
  }
  // @ts-expect-error — replacing global clearTimeout with fake
  globalThis.clearTimeout = (id: number) => {
    pendingTimers = pendingTimers.filter((t) => t.id !== id)
  }
}

function advanceTimersByTime(ms: number) {
  const target = now + ms
  while (true) {
    const next = pendingTimers
      .filter((t) => t.scheduledAt + t.delay <= target)
      .sort((a, b) => a.scheduledAt + a.delay - (b.scheduledAt + b.delay))[0]
    if (!next) break
    now = next.scheduledAt + next.delay
    pendingTimers = pendingTimers.filter((t) => t.id !== next.id)
    next.fn()
  }
  now = target
}

function useRealTimers() {
  globalThis.setTimeout = realSetTimeout
  globalThis.clearTimeout = realClearTimeout
}

// --- Tests ---

// --- StateMachine.transition ---

test('running transition is immediate', () => {
  useFakeTimers()
  const changes: [string, TerminalState, TerminalState][] = []
  const sm = new StateMachine((id, n, o) => changes.push([id, n, o]))
  sm.register('s1', 'idle')

  sm.transition('s1', 'running')

  expect(changes.length).toBe(1)
  expect(changes[0]).toEqual(['s1', 'running', 'idle'])
  expect(sm.getState('s1')).toBe('running')
  sm.dispose()
  useRealTimers()
})

test('non-running transition is debounced (not immediate)', () => {
  useFakeTimers()
  const changes: [string, TerminalState, TerminalState][] = []
  const sm = new StateMachine((id, n, o) => changes.push([id, n, o]))
  sm.register('s1', 'running')

  sm.transition('s1', 'idle')

  expect(changes.length).toBe(0)
  expect(sm.getState('s1')).toBe('running')
  sm.dispose()
  useRealTimers()
})

test('non-running transition fires at 100ms', () => {
  useFakeTimers()
  const changes: [string, TerminalState, TerminalState][] = []
  const sm = new StateMachine((id, n, o) => changes.push([id, n, o]))
  sm.register('s1', 'running')

  sm.transition('s1', 'idle')

  advanceTimersByTime(99)
  expect(changes.length).toBe(0)

  advanceTimersByTime(1)
  expect(changes.length).toBe(1)
  expect(changes[0]).toEqual(['s1', 'idle', 'running'])
  sm.dispose()
  useRealTimers()
})

test('pending non-running transition cancelled by running', () => {
  useFakeTimers()
  const changes: [string, TerminalState, TerminalState][] = []
  const sm = new StateMachine((id, n, o) => changes.push([id, n, o]))
  sm.register('s1', 'running')

  sm.transition('s1', 'idle')
  advanceTimersByTime(50)
  expect(changes.length).toBe(0)

  sm.transition('s1', 'running')
  expect(changes.length).toBe(0)
  expect(sm.getState('s1')).toBe('running')

  advanceTimersByTime(500)
  expect(changes.length).toBe(0)
  sm.dispose()
  useRealTimers()
})

test('same-state transition is no-op', () => {
  useFakeTimers()
  const changes: [string, TerminalState, TerminalState][] = []
  const sm = new StateMachine((id, n, o) => changes.push([id, n, o]))
  sm.register('s1', 'running')

  sm.transition('s1', 'running')
  advanceTimersByTime(1000)

  expect(changes.length).toBe(0)
  sm.dispose()
  useRealTimers()
})

test('error transition debounces at 100ms', () => {
  useFakeTimers()
  const changes: [string, TerminalState, TerminalState][] = []
  const sm = new StateMachine((id, n, o) => changes.push([id, n, o]))
  sm.register('s1', 'running')

  sm.transition('s1', 'error')

  advanceTimersByTime(99)
  expect(changes.length).toBe(0)

  advanceTimersByTime(1)
  expect(changes.length).toBe(1)
  expect(changes[0]).toEqual(['s1', 'error', 'running'])
  sm.dispose()
  useRealTimers()
})

test('dead transition debounces at 100ms', () => {
  useFakeTimers()
  const changes: [string, TerminalState, TerminalState][] = []
  const sm = new StateMachine((id, n, o) => changes.push([id, n, o]))
  sm.register('s1', 'idle')

  sm.transition('s1', 'dead')

  advanceTimersByTime(99)
  expect(changes.length).toBe(0)

  advanceTimersByTime(1)
  expect(changes.length).toBe(1)
  expect(changes[0]).toEqual(['s1', 'dead', 'idle'])
  sm.dispose()
  useRealTimers()
})

test('unregistered session is no-op', () => {
  useFakeTimers()
  const changes: [string, TerminalState, TerminalState][] = []
  const sm = new StateMachine((id, n, o) => changes.push([id, n, o]))

  sm.transition('nope', 'running')
  advanceTimersByTime(1000)

  expect(changes.length).toBe(0)
  sm.dispose()
  useRealTimers()
})

test('new transition replaces pending timer', () => {
  useFakeTimers()
  const changes: [string, TerminalState, TerminalState][] = []
  const sm = new StateMachine((id, n, o) => changes.push([id, n, o]))
  sm.register('s1', 'running')

  sm.transition('s1', 'idle')
  advanceTimersByTime(50)

  sm.transition('s1', 'error')
  advanceTimersByTime(100)

  expect(changes.length).toBe(1)
  expect(changes[0]).toEqual(['s1', 'error', 'running'])
  sm.dispose()
  useRealTimers()
})

// --- activityToTerminalState ---

test('working → running', () => {
  expect(activityToTerminalState('working')).toBe('running')
})

test('idle → idle (explicit done-signal from adapter)', () => {
  expect(activityToTerminalState('idle')).toBe('idle')
})

test('unknown → null', () => {
  expect(activityToTerminalState('unknown')).toBe(null)
})

// --- shouldRefreshIdleClock ---

test('TUI default (undefined): refresh ONLY on detected working', () => {
  expect(shouldRefreshIdleClock({}, 'working')).toBe(true)
  expect(shouldRefreshIdleClock({}, 'idle')).toBe(false)
  expect(shouldRefreshIdleClock({}, null)).toBe(false)
})

test('TUI explicit (true): same as default', () => {
  expect(shouldRefreshIdleClock({ transitionOnInput: true }, 'working')).toBe(true)
  expect(shouldRefreshIdleClock({ transitionOnInput: true }, 'idle')).toBe(false)
  expect(shouldRefreshIdleClock({ transitionOnInput: true }, null)).toBe(false)
})

test('output-driven (false): refresh on EVERY chunk', () => {
  expect(shouldRefreshIdleClock({ transitionOnInput: false }, 'working')).toBe(true)
  expect(shouldRefreshIdleClock({ transitionOnInput: false }, 'idle')).toBe(true)
  expect(shouldRefreshIdleClock({ transitionOnInput: false }, null)).toBe(true)
})

test('TUI: explicit idle does NOT pin clock (timer fallback stays primed)', () => {
  // Active 'idle' is the primary done-signal, but if a later chunk's signal
  // is missed the silence timer must still be able to fire. So 'idle' must
  // NOT refresh lastOutputTime — same treatment as null.
  expect(shouldRefreshIdleClock({}, 'idle')).toBe(false)
})

// --- shouldFlipToIdle ---

test('flips when running and silent past timeout', () => {
  expect(shouldFlipToIdle('running', 0, 60_000, 60_000)).toBe(true)
  expect(shouldFlipToIdle('running', 0, 100_000, 60_000)).toBe(true)
})

test('does NOT flip when running but still inside window', () => {
  expect(shouldFlipToIdle('running', 0, 59_999, 60_000)).toBe(false)
})

test('does NOT flip when not running', () => {
  expect(shouldFlipToIdle('idle', 0, 100_000, 60_000)).toBe(false)
  expect(shouldFlipToIdle('starting', 0, 100_000, 60_000)).toBe(false)
  expect(shouldFlipToIdle('dead', 0, 100_000, 60_000)).toBe(false)
})

// --- shouldFlipToRunningOnInput ---

test('TUI default + non-empty input + not running → flip', () => {
  expect(shouldFlipToRunningOnInput({}, 'idle', 5)).toBe(true)
})

test('output-driven (false) → never flip on input', () => {
  expect(shouldFlipToRunningOnInput({ transitionOnInput: false }, 'idle', 5)).toBe(false)
})

test('empty input → no flip', () => {
  expect(shouldFlipToRunningOnInput({}, 'idle', 0)).toBe(false)
})

test('already running → no flip', () => {
  expect(shouldFlipToRunningOnInput({}, 'running', 5)).toBe(false)
})

test('hook-driven adapter → never flip on input (hooks are sole running signal)', () => {
  expect(shouldFlipToRunningOnInput({ hookDriven: true }, 'idle', 5)).toBe(false)
})

test('hook-driven + output-driven both suppress flip', () => {
  expect(
    shouldFlipToRunningOnInput({ hookDriven: true, transitionOnInput: false }, 'idle', 5)
  ).toBe(false)
})

test('hookDriven undefined keeps TUI flip behavior (regression guard)', () => {
  expect(shouldFlipToRunningOnInput({ hookDriven: undefined }, 'idle', 5)).toBe(true)
})

// --- Integration: TUI redraw stream → idle flip ---

/**
 * Regression test for the stuck-running bug. Simulates the chain:
 *   1. Adapter detects spinner once → state = 'running'
 *   2. Long stream of redraw chunks (cursor blink, status bar) — adapter
 *      returns null for each (no activity).
 *   3. After idle window passes, the inactivity checker MUST flip to 'idle'.
 *
 * If `shouldRefreshIdleClock` were to update the clock on every chunk
 * (the old buggy behavior on Claude/Qwen), the checker would never
 * flip and this test would loop forever — guarded by the assert.
 */
test('TUI default: redraw stream does NOT keep idle clock pinned open', () => {
  let lastOutputTime = 0
  const adapter = {} // default = TUI
  const idleTimeoutMs = 60_000

  // Step 1: spinner glyph chunk — adapter returns 'working'.
  const t0 = 1000
  if (shouldRefreshIdleClock(adapter, 'working')) lastOutputTime = t0
  expect(lastOutputTime).toBe(t0)

  // Step 2: 10 redraw chunks at 100ms intervals over 1 second — all return null.
  let now = t0
  for (let i = 0; i < 10; i++) {
    now += 100
    if (shouldRefreshIdleClock(adapter, null)) lastOutputTime = now
  }
  // Clock unchanged — stayed pinned at t0.
  expect(lastOutputTime).toBe(t0)

  // Step 3: jump just past the idle window from t0.
  now = t0 + idleTimeoutMs
  expect(shouldFlipToIdle('running', lastOutputTime, now, idleTimeoutMs)).toBe(true)
})

test('output-driven (false): redraw stream KEEPS idle clock fresh (legacy plain-shell behavior)', () => {
  let lastOutputTime = 0
  const adapter = { transitionOnInput: false }
  const idleTimeoutMs = 60_000

  const t0 = 1000
  if (shouldRefreshIdleClock(adapter, null)) lastOutputTime = t0
  expect(lastOutputTime).toBe(t0)

  let now = t0
  for (let i = 0; i < 10; i++) {
    now += 100
    if (shouldRefreshIdleClock(adapter, null)) lastOutputTime = now
  }
  // Clock kept refreshing — last update at t0 + 1000.
  expect(lastOutputTime).toBe(t0 + 1000)

  // Even at the "old" idle window from t0, clock isn't past timeout because
  // we kept refreshing.
  now = t0 + idleTimeoutMs
  expect(shouldFlipToIdle('running', lastOutputTime, now, idleTimeoutMs)).toBe(false)
})

// --- recordWorkingDetection (multi-chunk gate) ---

test('single detection does NOT promote (defeats one-shot chrome glyph)', () => {
  const r = recordWorkingDetection(undefined, 1000)
  expect(r.shouldPromote).toBe(false)
  expect(r.history.length).toBe(1)
})

test('second detection inside window → promote', () => {
  const r1 = recordWorkingDetection(undefined, 1000)
  const r2 = recordWorkingDetection(r1.history, 1100)
  expect(r2.shouldPromote).toBe(true)
  expect(r2.history.length).toBe(2)
})

test('second detection past window → still does NOT promote (old hit drops)', () => {
  const r1 = recordWorkingDetection(undefined, 1000)
  const r2 = recordWorkingDetection(r1.history, 1000 + WORKING_DETECTION_WINDOW_MS + 1)
  expect(r2.shouldPromote).toBe(false)
  expect(r2.history.length).toBe(1)
})

test('promote at exact threshold boundary', () => {
  // Configurable threshold; default is 2.
  let hist: number[] | undefined
  for (let i = 0; i < WORKING_DETECTION_THRESHOLD - 1; i++) {
    const r = recordWorkingDetection(hist, 1000 + i * 10)
    expect(r.shouldPromote).toBe(false)
    hist = r.history
  }
  const final = recordWorkingDetection(hist, 1000 + WORKING_DETECTION_THRESHOLD * 10)
  expect(final.shouldPromote).toBe(true)
})

test('history is bounded by window — stale entries pruned', () => {
  // Burst at t=0, then a lonely entry at t=10s. Burst entries should drop.
  let hist: number[] | undefined
  for (let i = 0; i < 5; i++) {
    const r = recordWorkingDetection(hist, 1000 + i * 50)
    hist = r.history
  }
  const lonely = recordWorkingDetection(hist, 1000 + 10_000)
  expect(lonely.history.length).toBe(1)
  expect(lonely.shouldPromote).toBe(false)
})

test('custom threshold + window honored', () => {
  // threshold=3, window=500ms
  const a = recordWorkingDetection(undefined, 0, 500, 3)
  const b = recordWorkingDetection(a.history, 100, 500, 3)
  const c = recordWorkingDetection(b.history, 200, 500, 3)
  expect(a.shouldPromote).toBe(false)
  expect(b.shouldPromote).toBe(false)
  expect(c.shouldPromote).toBe(true)
})

test('does not mutate input history array', () => {
  const original: number[] = [1000]
  const snapshot = [...original]
  recordWorkingDetection(original, 1100)
  expect(JSON.stringify(original)).toBe(JSON.stringify(snapshot))
})

// Quiet unused-var warnings on imports referenced only via type-narrowing in tests.
// --- shouldHibernate (idle-close gate) ---------------------------------------
// Baseline: an eligible idle main agent past the window.
const HIB_OK = {
  enabled: true,
  isMainTab: true,
  mode: 'claude-code',
  resumeEligible: true,
  hasConversationId: true,
  awaitingUser: false,
  backgroundJobs: 0,
  state: 'idle' as TerminalState,
  lastUserInteractionAt: 0,
  now: 60_000,
  idleMs: 30_000
}

test('hibernate: eligible idle main agent past window → true', () => {
  expect(shouldHibernate(HIB_OK)).toBe(true)
})

test('hibernate: feature disabled → false', () => {
  expect(shouldHibernate({ ...HIB_OK, enabled: false })).toBe(false)
})

test('hibernate: not the main tab → false', () => {
  expect(shouldHibernate({ ...HIB_OK, isMainTab: false })).toBe(false)
})

test('hibernate: plain shell mode → false', () => {
  expect(shouldHibernate({ ...HIB_OK, mode: 'terminal' })).toBe(false)
})

test('hibernate: resume-ineligible provider → false', () => {
  expect(shouldHibernate({ ...HIB_OK, resumeEligible: false })).toBe(false)
})

test('hibernate: no captured conversation id → false', () => {
  expect(shouldHibernate({ ...HIB_OK, hasConversationId: false })).toBe(false)
})

test('hibernate: agent awaiting user (hook) → false', () => {
  expect(shouldHibernate({ ...HIB_OK, awaitingUser: true })).toBe(false)
})

test('hibernate: claude background job still running → false', () => {
  // Hibernating kills the pty — and with it the dev server / watcher the agent
  // left running in the background.
  expect(shouldHibernate({ ...HIB_OK, backgroundJobs: 1 })).toBe(false)
})

test('hibernate: recent user interaction (within window) → false', () => {
  // Draft-typing and reading both surface here: a recent DOM interaction keeps
  // lastUserInteractionAt fresh, so the window hasn't elapsed.
  expect(shouldHibernate({ ...HIB_OK, lastUserInteractionAt: 40_000 })).toBe(false)
})

test('hibernate: state running (working) → false', () => {
  expect(shouldHibernate({ ...HIB_OK, state: 'running' })).toBe(false)
})

test('hibernate: state starting → false', () => {
  expect(shouldHibernate({ ...HIB_OK, state: 'starting' })).toBe(false)
})

test('hibernate: idle but below the window → false', () => {
  expect(shouldHibernate({ ...HIB_OK, now: 20_000 })).toBe(false)
})

test('hibernate: exactly at the window → true', () => {
  expect(shouldHibernate({ ...HIB_OK, now: 30_000 })).toBe(true)
})

const _activitySanity: ActivityState = 'working'
void _activitySanity

// --- pauseRefusal (manual hibernate) ------------------------------------------
const PAUSE_OK = {
  isMainTab: true,
  mode: 'claude-code',
  resumeEligible: true,
  hasConversationId: true,
  backgroundJobs: 0,
  state: 'running' as TerminalState
}

test('pause: a running or idle resumable main agent may pause (no idle window)', () => {
  expect(pauseRefusal(PAUSE_OK)).toBeNull()
  expect(pauseRefusal({ ...PAUSE_OK, state: 'idle' })).toBeNull()
})

test('pause: refuses what could not resume or would kill background work', () => {
  expect(pauseRefusal({ ...PAUSE_OK, state: 'dead' })).toMatch(/No running agent/)
  expect(pauseRefusal({ ...PAUSE_OK, state: 'hibernated' })).toMatch(/No running agent/)
  expect(pauseRefusal({ ...PAUSE_OK, isMainTab: false })).toMatch(/main agent/)
  expect(pauseRefusal({ ...PAUSE_OK, mode: 'terminal' })).toMatch(/plain terminal/)
  expect(pauseRefusal({ ...PAUSE_OK, resumeEligible: false })).toMatch(/cannot resume/)
  expect(pauseRefusal({ ...PAUSE_OK, hasConversationId: false })).toMatch(/no saved conversation/)
  expect(pauseRefusal({ ...PAUSE_OK, backgroundJobs: 2 })).toMatch(/Background commands/)
})
