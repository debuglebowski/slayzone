/**
 * One upstream subscription per path + input per hub client, fanned out to every
 * consumer (shareSubscriptionsLink.ts). The terminating link here stands in for
 * wsLink: it counts upstream subscriptions and lets a test push results into them.
 */
import { describe, expect, it } from 'vitest'
import { createTRPCClient, TRPCClientError, type TRPCLink } from '@trpc/client'
import { initTRPC } from '@trpc/server'
import { observable, type Observer } from '@trpc/server/observable'
import type { SubscriptionSharing } from '../shared/subscription-sharing'
import { shareSubscriptionsLink } from './shareSubscriptionsLink'

const t = initTRPC.create()
const sub = t.procedure.subscription(() => observable<unknown>(() => () => undefined))
const router = t.router({
  ev: t.router({
    a: sub,
    b: sub,
    keyed: t.procedure
      .input((v) => v as unknown)
      .subscription(() => observable<unknown>(() => () => undefined))
  }),
  snap: t.router({ list: sub }),
  own: t.router({ serve: sub }),
  unknown: t.router({ thing: sub })
})
type R = typeof router

const SHARING: Record<string, SubscriptionSharing> = {
  'ev.a': 'events',
  'ev.b': 'events',
  'ev.keyed': 'events',
  'snap.list': 'latest',
  'own.serve': 'own'
}

interface Upstream {
  path: string
  input: unknown
  signal: AbortSignal | null | undefined
  observer: Observer<{ result: Record<string, unknown> }, unknown>
  closed: boolean
}

function harness() {
  const upstreams: Upstream[] = []
  const terminal: TRPCLink<R> =
    () =>
    ({ op }) =>
      observable((observer) => {
        const u: Upstream = {
          path: op.path,
          input: op.input,
          signal: op.signal,
          observer: observer as unknown as Upstream['observer'],
          closed: false
        }
        upstreams.push(u)
        // Like wsLink: the connection state first, at subscribe time.
        observer.next({ result: { type: 'state', state: 'pending', error: null } } as never)
        return () => {
          u.closed = true
        }
      })
  const client = createTRPCClient<R>({
    links: [shareSubscriptionsLink<R>({ sharing: (p) => SHARING[p] ?? 'own' }), terminal]
  })
  const open = (): Upstream[] => upstreams.filter((u) => !u.closed)
  const push = (u: Upstream, result: Record<string, unknown>): void => u.observer.next({ result })
  return { client, upstreams, open, push }
}

function consumer() {
  const got: unknown[] = []
  const events: string[] = []
  let error: unknown = null
  return {
    got,
    events,
    get error() {
      return error
    },
    opts: {
      onData: (d: unknown) => {
        got.push(d)
        events.push(`data:${JSON.stringify(d)}`)
      },
      onStarted: () => events.push('started'),
      onConnectionStateChange: (s: { state: string }) => events.push(`state:${s.state}`),
      onError: (e: unknown) => {
        error = e
        events.push('error')
      },
      onComplete: () => events.push('complete'),
      onStopped: () => events.push('stopped')
    }
  }
}

describe('shareSubscriptionsLink', () => {
  it('consumers of the same event share ONE upstream, and each gets every event', () => {
    const h = harness()
    const a = consumer()
    const b = consumer()
    const c = consumer()
    h.client.ev.a.subscribe(undefined, a.opts)
    h.client.ev.a.subscribe(undefined, b.opts)
    h.client.ev.a.subscribe(undefined, c.opts)
    expect(h.open()).toHaveLength(1)
    h.push(h.open()[0]!, { type: 'data', data: 'x' })
    h.push(h.open()[0]!, { type: 'data', data: 'y' })
    for (const k of [a, b, c]) expect(k.got).toEqual(['x', 'y'])
  })

  it('stops the upstream only when the LAST consumer leaves', () => {
    const h = harness()
    const s1 = h.client.ev.a.subscribe(undefined, consumer().opts)
    const s2 = h.client.ev.a.subscribe(undefined, consumer().opts)
    s1.unsubscribe()
    expect(h.open()).toHaveLength(1)
    s2.unsubscribe()
    expect(h.open()).toHaveLength(0)
    // A later consumer opens a fresh one.
    h.client.ev.a.subscribe(undefined, consumer().opts)
    expect(h.open()).toHaveLength(1)
    expect(h.upstreams).toHaveLength(2)
  })

  it('a consumer that left gets nothing more', () => {
    const h = harness()
    const a = consumer()
    const s = h.client.ev.a.subscribe(undefined, a.opts)
    h.client.ev.a.subscribe(undefined, consumer().opts)
    s.unsubscribe()
    h.push(h.open()[0]!, { type: 'data', data: 1 })
    expect(a.got).toEqual([])
  })

  it('different paths and different inputs get separate upstreams; equal inputs share', () => {
    const h = harness()
    h.client.ev.a.subscribe(undefined, consumer().opts)
    h.client.ev.b.subscribe(undefined, consumer().opts)
    h.client.ev.keyed.subscribe({ tabId: '1', n: 2 }, consumer().opts)
    h.client.ev.keyed.subscribe({ n: 2, tabId: '1' }, consumer().opts)
    h.client.ev.keyed.subscribe({ tabId: '2', n: 2 }, consumer().opts)
    expect(h.open().map((u) => u.path)).toEqual(['ev.a', 'ev.b', 'ev.keyed', 'ev.keyed'])
    const one = consumer()
    const other = consumer()
    h.client.ev.keyed.subscribe({ tabId: '1', n: 2 }, one.opts)
    h.client.ev.keyed.subscribe({ tabId: '2', n: 2 }, other.opts)
    h.push(h.open()[2]!, { type: 'data', data: 'for-1' })
    expect(one.got).toEqual(['for-1'])
    expect(other.got).toEqual([])
  })

  it('an input that is not plain JSON is never shared', () => {
    const h = harness()
    h.client.ev.keyed.subscribe({ at: new Date(0) }, consumer().opts)
    h.client.ev.keyed.subscribe({ at: new Date(0) }, consumer().opts)
    h.client.ev.keyed.subscribe({ m: new Map() }, consumer().opts)
    expect(h.open()).toHaveLength(3)
  })

  it('`own` and unclassified paths are never shared', () => {
    const h = harness()
    h.client.own.serve.subscribe(undefined, consumer().opts)
    h.client.own.serve.subscribe(undefined, consumer().opts)
    h.client.unknown.thing.subscribe(undefined, consumer().opts)
    h.client.unknown.thing.subscribe(undefined, consumer().opts)
    expect(h.open()).toHaveLength(4)
  })

  it('a late consumer of an `events` stream gets the connection state and started, no old data', () => {
    const h = harness()
    h.client.ev.a.subscribe(undefined, consumer().opts)
    const u = h.open()[0]!
    h.push(u, { type: 'state', state: 'pending', error: null })
    h.push(u, { type: 'started' })
    h.push(u, { type: 'data', data: 'old' })
    const late = consumer()
    h.client.ev.a.subscribe(undefined, late.opts)
    expect(late.events).toEqual(['state:pending', 'started'])
    h.push(u, { type: 'data', data: 'new' })
    expect(late.got).toEqual(['new'])
  })

  it('a late consumer of a reconnecting upstream is not told it started', () => {
    const h = harness()
    h.client.ev.a.subscribe(undefined, consumer().opts)
    const u = h.open()[0]!
    h.push(u, { type: 'started' })
    h.push(u, { type: 'state', state: 'connecting', error: null })
    const late = consumer()
    h.client.ev.a.subscribe(undefined, late.opts)
    expect(late.events).toEqual(['state:connecting'])
    h.push(u, { type: 'state', state: 'pending', error: null })
    h.push(u, { type: 'started' })
    expect(late.events).toEqual(['state:connecting', 'state:pending', 'started'])
  })

  it('a late consumer of a `latest` stream gets the last value at once', () => {
    const h = harness()
    const first = consumer()
    h.client.snap.list.subscribe(undefined, first.opts)
    const u = h.open()[0]!
    h.push(u, { type: 'started' })
    h.push(u, { type: 'data', data: ['a'] })
    h.push(u, { type: 'data', data: ['a', 'b'] })
    const late = consumer()
    h.client.snap.list.subscribe(undefined, late.opts)
    expect(h.open()).toHaveLength(1)
    expect(late.got).toEqual([['a', 'b']])
    h.push(u, { type: 'data', data: ['b'] })
    expect(late.got).toEqual([['a', 'b'], ['b']])
    expect(first.got).toEqual([['a'], ['a', 'b'], ['b']])
  })

  it('an upstream error reaches every consumer, and the next subscriber opens a fresh upstream', () => {
    const h = harness()
    const a = consumer()
    const b = consumer()
    h.client.ev.a.subscribe(undefined, a.opts)
    h.client.ev.a.subscribe(undefined, b.opts)
    h.open()[0]!.observer.error(new TRPCClientError('gone'))
    expect(a.error).toBeInstanceOf(TRPCClientError)
    expect(b.error).toBeInstanceOf(TRPCClientError)
    h.client.ev.a.subscribe(undefined, consumer().opts)
    expect(h.upstreams).toHaveLength(2)
    expect(h.open()).toHaveLength(1)
  })

  it('an upstream that completes completes every consumer, and the next opens a fresh one', () => {
    const h = harness()
    const a = consumer()
    const b = consumer()
    h.client.ev.a.subscribe(undefined, a.opts)
    h.client.ev.a.subscribe(undefined, b.opts)
    h.open()[0]!.observer.complete()
    expect(a.events).toContain('complete')
    expect(b.events).toContain('complete')
    h.client.ev.a.subscribe(undefined, consumer().opts)
    expect(h.upstreams).toHaveLength(2)
  })

  it("the first consumer's abort signal does not end the upstream for the others", () => {
    const h = harness()
    const ac = new AbortController()
    h.client.ev.a.subscribe(undefined, { ...consumer().opts, signal: ac.signal })
    const b = consumer()
    h.client.ev.a.subscribe(undefined, b.opts)
    expect(h.open()[0]!.signal ?? null).toBeNull()
    ac.abort()
    expect(h.open()).toHaveLength(1)
    h.push(h.open()[0]!, { type: 'data', data: 'still' })
    expect(b.got).toEqual(['still'])
  })

  it("a consumer's abort signal ends that consumer (complete), like wsLink; the last one's stops the upstream", () => {
    const h = harness()
    const ac1 = new AbortController()
    const ac2 = new AbortController()
    const a = consumer()
    const b = consumer()
    h.client.ev.a.subscribe(undefined, { ...a.opts, signal: ac1.signal })
    h.client.ev.a.subscribe(undefined, { ...b.opts, signal: ac2.signal })
    ac1.abort()
    expect(a.events).toContain('complete')
    h.push(h.open()[0]!, { type: 'data', data: 1 })
    expect(a.got).toEqual([])
    expect(b.got).toEqual([1])
    ac2.abort()
    expect(b.events).toContain('complete')
    expect(h.open()).toHaveLength(0)
  })

  it('an already-aborted signal completes at once and opens nothing', () => {
    const h = harness()
    const ac = new AbortController()
    ac.abort()
    const a = consumer()
    h.client.ev.a.subscribe(undefined, { ...a.opts, signal: ac.signal })
    expect(a.events).toContain('complete')
    expect(h.upstreams).toHaveLength(0)
  })

  it('the only consumer leaving while the upstream is still subscribing stops it', () => {
    const h = harness()
    const ac = new AbortController()
    // The harness emits the connection state synchronously, inside the upstream's subscribe.
    h.client.ev.a.subscribe(undefined, {
      ...consumer().opts,
      onConnectionStateChange: () => ac.abort(),
      signal: ac.signal
    })
    expect(h.upstreams).toHaveLength(1)
    expect(h.open()).toHaveLength(0)
  })

  it('queries and mutations pass straight through', async () => {
    const calls: string[] = []
    const r2 = t.router({ q: t.procedure.query(() => 1) })
    const client = createTRPCClient<typeof r2>({
      links: [
        shareSubscriptionsLink<typeof r2>({ sharing: () => 'events' }),
        () =>
          ({ op }) =>
            observable((o) => {
              calls.push(op.type)
              o.next({ result: { type: 'data', data: 1 } } as never)
              o.complete()
              return () => undefined
            })
      ]
    })
    await client.q.query()
    await client.q.query()
    expect(calls).toEqual(['query', 'query'])
  })

  it('each client (hub socket) shares only its own upstreams', () => {
    const h1 = harness()
    const h2 = harness()
    h1.client.ev.a.subscribe(undefined, consumer().opts)
    h2.client.ev.a.subscribe(undefined, consumer().opts)
    expect(h1.open()).toHaveLength(1)
    expect(h2.open()).toHaveLength(1)
  })
})
