/**
 * What is wrong with a hub's connection, for the app-wide banner: the socket keeps
 * failing (`unreachable`), it is open but the hub does not take this app's sign-in
 * (`signin`), or it is open but the hub cannot even say who it is (`error`).
 */
import { behaviorSubject } from '@trpc/server/observable'
import { TRPCClientError } from '@trpc/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HUB_API_VERSION } from '@slayzone/trpc-server/api-version'
import type { ConnectionStateSource } from './connectDeadlineLink'
import {
  isSignedOutDescribe,
  watchHubHealth,
  watchHubIssue,
  type HubHealth,
  type HubIssue
} from './hubIssues'

type State = ReturnType<ConnectionStateSource['get']>

const OPEN: State = { type: 'state', state: 'pending', error: null }
const IDLE: State = { type: 'state', state: 'idle', error: null }
const failing = (message: string): State => ({
  type: 'state',
  state: 'connecting',
  error: TRPCClientError.from(new Error(message))
})

/** A hub of this release: compatible with this client (`api-version.ts`). */
const CURRENT = { api: { version: HUB_API_VERSION, minClient: 0 } }
const SIGNED_IN = { ...CURRENT, authRequired: true, scopes: ['full'] }
const SIGNED_OUT = { ...CURRENT, authRequired: true, scopes: null }

function harness(initial: State, describe: () => Promise<unknown>) {
  const source = behaviorSubject<State>(initial) as unknown as ConnectionStateSource & {
    next: (s: State) => void
  }
  const reports: Array<HubIssue | null> = []
  const stop = watchHubIssue({
    source,
    describe,
    graceMs: 5_000,
    onIssue: (issue) => reports.push(issue)
  })
  return { source, reports, stop, last: () => reports.at(-1) }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-06T10:00:00Z'))
})
afterEach(() => vi.useRealTimers())

describe('isSignedOutDescribe', () => {
  it('a hub that requires login and found no principal on this socket = signed out', () => {
    expect(isSignedOutDescribe(SIGNED_OUT)).toBe(true)
  })
  it('a principal, a hub without login, or a hub too old to say = not signed out', () => {
    expect(isSignedOutDescribe(SIGNED_IN)).toBe(false)
    expect(isSignedOutDescribe({ authRequired: false, scopes: null })).toBe(false)
    expect(isSignedOutDescribe({ authRequired: true })).toBe(false)
    expect(isSignedOutDescribe(null)).toBe(false)
  })
})

describe('watchHubIssue', () => {
  it('a socket that keeps failing past the grace is unreachable, since its first failure', async () => {
    const h = harness(IDLE, () => Promise.resolve(SIGNED_IN))
    h.source.next(failing('WebSocket closed'))
    await vi.advanceTimersByTimeAsync(4_999)
    expect(h.reports).toEqual([])
    h.source.next(failing('still closed'))
    await vi.advanceTimersByTimeAsync(1)
    expect(h.last()).toEqual({
      kind: 'unreachable',
      since: Date.parse('2026-11-06T10:00:00Z'),
      detail: 'still closed'
    })
    h.stop()
  })

  it('a blip shorter than the grace reports nothing', async () => {
    const h = harness(OPEN, () => Promise.resolve(SIGNED_IN))
    await vi.advanceTimersByTimeAsync(0)
    h.source.next(failing('WebSocket closed'))
    await vi.advanceTimersByTimeAsync(1_000)
    h.source.next(OPEN)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(h.reports.filter(Boolean)).toEqual([])
    h.stop()
  })

  it('an open socket the hub holds no sign-in for is a sign-in issue', async () => {
    const h = harness(OPEN, () => Promise.resolve(SIGNED_OUT))
    await vi.advanceTimersByTimeAsync(0)
    expect(h.last()?.kind).toBe('signin')
    h.stop()
  })

  it("a hub that says it refused this socket's sign-in is a sign-in issue", async () => {
    const h = harness(OPEN, () =>
      Promise.resolve({ ...CURRENT, authRequired: true, auth: 'refused', scopes: null })
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(h.last()?.kind).toBe('signin')
    h.stop()
  })

  it("a hub still checking this socket's sign-in is a verifying issue, without sign-in", async () => {
    const h = harness(OPEN, () =>
      Promise.resolve({ ...CURRENT, authRequired: true, auth: 'pending', scopes: null })
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(h.last()).toMatchObject({ kind: 'verifying' })
    h.stop()
  })

  it('an answer for a socket that replaced an open one (tRPC hand-off) is taken', async () => {
    const source = behaviorSubject<State>(OPEN) as unknown as ConnectionStateSource
    let push: (answer: unknown) => void = () => {}
    const reports: Array<HubIssue | null> = []
    const stop = watchHubIssue({
      source,
      describe: () => Promise.resolve(SIGNED_OUT),
      answers: (onAnswer) => {
        push = onAnswer
        return () => {
          push = () => {}
        }
      },
      onIssue: (issue) => reports.push(issue)
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(reports.at(-1)?.kind).toBe('signin')
    // Signed in again: the state stayed open across the hand-off.
    push(SIGNED_IN)
    expect(reports.at(-1)).toBeNull()
    stop()
    push(SIGNED_OUT)
    expect(reports.at(-1)).toBeNull()
  })

  it('reconnecting after a fix clears the issue', async () => {
    let answer: unknown = SIGNED_OUT
    const h = harness(OPEN, () => Promise.resolve(answer))
    await vi.advanceTimersByTimeAsync(0)
    expect(h.last()?.kind).toBe('signin')
    answer = SIGNED_IN
    h.source.next(failing('session ended'))
    h.source.next(OPEN)
    await vi.advanceTimersByTimeAsync(0)
    expect(h.last()).toBeNull()
    h.stop()
  })

  it('an open socket whose hub cannot answer describe is an error with the cause', async () => {
    const h = harness(OPEN, () => Promise.reject(new Error('boom')))
    await vi.advanceTimersByTimeAsync(0)
    expect(h.last()).toMatchObject({ kind: 'error', detail: 'boom' })
    h.stop()
  })

  it('unreachable clears once the socket opens', async () => {
    const h = harness(failing('down'), () => Promise.resolve(SIGNED_IN))
    await vi.advanceTimersByTimeAsync(5_000)
    expect(h.last()?.kind).toBe('unreachable')
    h.source.next(OPEN)
    await vi.advanceTimersByTimeAsync(0)
    expect(h.last()).toBeNull()
    h.stop()
  })

  it('a describe answer that arrives after the socket dropped again is ignored', async () => {
    let resolve: (v: unknown) => void = () => {}
    const h = harness(OPEN, () => new Promise((r) => (resolve = r)))
    h.source.next(failing('down'))
    resolve(SIGNED_OUT)
    await vi.advanceTimersByTimeAsync(0)
    expect(h.reports.some((r) => r?.kind === 'signin')).toBe(false)
    h.stop()
  })

  it('stop() ends the watch: no timer fires after it', async () => {
    const h = harness(failing('down'), () => Promise.resolve(SIGNED_IN))
    h.stop()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(h.reports).toEqual([])
  })
})

describe('watchHubHealth', () => {
  function healthHarness(initial: State, describe: () => Promise<unknown>) {
    const source = behaviorSubject<State>(initial) as unknown as ConnectionStateSource & {
      next: (s: State) => void
    }
    const reports: Array<HubHealth | null> = []
    const stop = watchHubHealth({ source, describe, onHealth: (h) => reports.push(h) })
    return { source, reports, stop, last: () => reports.at(-1) }
  }

  it('a hub that answers with this app signed in is ok, signed in', async () => {
    const h = healthHarness(OPEN, () => Promise.resolve(SIGNED_IN))
    await vi.advanceTimersByTimeAsync(0)
    expect(h.last()).toEqual({ kind: 'ok', authRequired: true, release: null })
    h.stop()
  })

  it('a hub without login is ok, with nothing to sign in to', async () => {
    const h = healthHarness(OPEN, () =>
      Promise.resolve({ ...CURRENT, authRequired: false, scopes: null })
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(h.last()).toEqual({ kind: 'ok', authRequired: false, release: null })
    h.stop()
  })

  it('nothing is reported before the hub has answered', async () => {
    const h = healthHarness(IDLE, () => Promise.resolve(SIGNED_IN))
    await vi.advanceTimersByTimeAsync(0)
    expect(h.reports).toEqual([])
    h.stop()
  })
})
