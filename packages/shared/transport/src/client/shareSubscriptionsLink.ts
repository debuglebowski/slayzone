import type { OperationResultEnvelope, TRPCClientError, TRPCLink } from '@trpc/client'
import type { AnyTRPCRouter } from '@trpc/server'
import { observable, type Observer } from '@trpc/server/observable'
import { type SubscriptionSharing, subscriptionSharing } from '../shared/subscription-sharing'

/**
 * One upstream subscription per path + input per hub client, fanned out to every
 * consumer of it.
 *
 * tRPC's wsLink sends every `subscribe` to the hub as its own subscription, and
 * every mounted consumer subscribes on its own: each open task tab's page, each
 * store. N open tabs of a hub were N listeners per event on the hub, every event
 * sent N times and filtered here (`MaxListenersExceededWarning` on a remote hub,
 * 2026-12-14). Here the first consumer opens the upstream, later ones join it, the
 * last to leave stops it. Each consumer still receives every event, as before.
 *
 * Which subscriptions may be shared is `SUBSCRIPTION_SHARING`
 * (`shared/subscription-sharing.ts`): `events` (shared), `latest` (shared, the last
 * value replayed to a late consumer), `own` (never shared, also every path it does
 * not name). Inputs are compared as plain JSON; any other input is not shared.
 *
 * A consumer joining an open upstream is told its connection state and, when it is
 * subscribed on the hub, `started` — what a fresh subscription would report, only
 * sooner. An upstream that errors or completes ends every consumer and is dropped:
 * the next subscriber opens a fresh one.
 *
 * Place it right before the terminating wsLink: every link above still sees each
 * consumer's operation. The registry lives per client, so a rebuilt client (a hub's
 * new token) shares nothing with the old one.
 */
export function shareSubscriptionsLink<TRouter extends AnyTRPCRouter>(opts?: {
  /** Test seam; the app's map otherwise. */
  sharing?: (path: string) => SubscriptionSharing
}): TRPCLink<TRouter> {
  const sharingOf = opts?.sharing ?? subscriptionSharing
  return () => {
    type Envelope = OperationResultEnvelope<unknown, TRPCClientError<TRouter>>
    type Sink = Observer<Envelope, TRPCClientError<TRouter>>
    interface Upstream {
      sinks: Set<Sink>
      /** The last connection-state result, for a consumer that joins later. */
      state: Envelope | null
      /** Subscribed on the hub since the last (re)connect. */
      started: boolean
      /** `latest` mode: the last value. */
      latest: Envelope | null
      stop: () => void
    }
    const upstreams = new Map<string, Upstream>()

    return ({ op, next }) => {
      if (op.type !== 'subscription') return next(op)
      const mode = sharingOf(op.path)
      if (mode === 'own') return next(op)
      const input = plainJsonKey(op.input)
      if (input === null) return next(op)
      const key = `${op.path}\n${input}`

      return observable<Envelope, TRPCClientError<TRouter>>((observer) => {
        // The consumer's abort signal ends the consumer, as wsLink's does (it completes).
        // The upstream never carries one: one consumer leaving must not end it for all.
        const signal = op.signal
        if (signal?.aborted) {
          observer.complete()
          return () => undefined
        }
        // Each consumer gets results under its own operation's context.
        const sink: Sink = {
          next: (envelope) => observer.next({ ...envelope, context: op.context }),
          error: (err) => observer.error(err),
          complete: () => observer.complete()
        }
        // Before the upstream opens: an abort while it is subscribing ends this
        // consumer once the teardown below exists (tRPC's observable defers it).
        const onAbort = (): void => observer.complete()
        signal?.addEventListener('abort', onAbort, { once: true })
        let upstream = upstreams.get(key)
        if (upstream) {
          if (upstream.state) sink.next(upstream.state)
          if (upstream.started) sink.next({ result: { type: 'started' } })
          if (mode === 'latest' && upstream.latest) sink.next(upstream.latest)
          upstream.sinks.add(sink)
        } else {
          const opened: Upstream = {
            sinks: new Set([sink]),
            state: null,
            started: false,
            latest: null,
            stop: () => undefined
          }
          upstreams.set(key, opened)
          /** Forget the upstream; returns the consumers it had. */
          const drop = (): Sink[] => {
            if (upstreams.get(key) === opened) upstreams.delete(key)
            const sinks = [...opened.sinks]
            opened.sinks.clear()
            return sinks
          }
          // The last consumer leaving stops it (below).
          const subscription = next({ ...op, signal: null }).subscribe({
            next: (envelope) => {
              const result = envelope.result
              if ('type' in result && result.type === 'state') {
                opened.state = envelope
                // Not open: once it is, the socket subscribes again and says so.
                if (result.state !== 'pending') opened.started = false
              } else if ('type' in result && result.type === 'started') {
                opened.started = true
              } else if ('type' in result && result.type === 'stopped') {
                opened.started = false
              } else if (mode === 'latest') {
                opened.latest = envelope
              }
              for (const s of [...opened.sinks]) s.next(envelope)
            },
            error: (err) => {
              for (const s of drop()) s.error(err)
            },
            complete: () => {
              for (const s of drop()) s.complete()
            }
          })
          opened.stop = () => subscription.unsubscribe()
          upstream = opened
        }
        const joined = upstream
        return () => {
          signal?.removeEventListener('abort', onAbort)
          if (!joined.sinks.delete(sink)) return
          if (joined.sinks.size > 0 || upstreams.get(key) !== joined) return
          upstreams.delete(key)
          joined.stop()
        }
      })
    }
  }
}

/**
 * A key equal for equal plain-JSON inputs (object keys in any order), or null for an
 * input that is not plain JSON (a Date, Map, class instance, NaN…), which is then not
 * shared: two such inputs cannot be told equal from their JSON. `undefined` is kept
 * apart from a missing key.
 */
export function plainJsonKey(value: unknown): string | null {
  if (value === undefined) return 'u'
  if (value === null || typeof value === 'boolean' || typeof value === 'string')
    return JSON.stringify(value)
  if (typeof value === 'number') return Number.isFinite(value) ? JSON.stringify(value) : null
  if (Array.isArray(value)) {
    const parts: string[] = []
    for (const item of value) {
      const part = plainJsonKey(item)
      if (part === null) return null
      parts.push(part)
    }
    return `[${parts.join(',')}]`
  }
  if (typeof value === 'object') {
    const proto = Object.getPrototypeOf(value)
    if (proto !== Object.prototype && proto !== null) return null
    const parts: string[] = []
    for (const k of Object.keys(value).sort()) {
      const part = plainJsonKey((value as Record<string, unknown>)[k])
      if (part === null) return null
      parts.push(`${JSON.stringify(k)}:${part}`)
    }
    return `{${parts.join(',')}}`
  }
  return null
}
