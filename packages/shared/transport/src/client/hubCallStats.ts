import type { Encoder, TRPCLink } from '@trpc/client'
import type { AnyTRPCRouter } from '@trpc/server'
import { observable } from '@trpc/server/observable'

/**
 * Per hub and procedure: how often this window calls it, how much the hub sends back
 * for it, and how long a call takes (Settings → Diagnostics → Hub calls).
 *
 * Two cheap taps on every hub client (runtime.ts):
 * - `callStatsLink`, right before wsLink: counts calls and errors and times each
 *   query/mutation from the link to its answer — what the caller waits, including a
 *   wait for the socket. Subscriptions are counted once per upstream (after
 *   `shareSubscriptionsLink`, so a shared one is one call, as on the wire).
 * - `countingEncoder`, the socket's encoder: adds each received frame's length to the
 *   procedure its id belongs to; a subscription's data frames are its events.
 *
 * Sizes are string lengths (UTF-16 code units) of the JSON frames: equal to bytes
 * for ASCII, a little under for other text. Reading a string's length is free;
 * counting its UTF-8 bytes would walk every frame again.
 *
 * Latency goes into a fixed histogram (buckets √2 apart, 1ms to ~131s), so a call
 * costs a few increments and no allocation; p50/p95 are the upper bound of their
 * bucket (at most ~41% over the real value).
 */

export type CallType = 'query' | 'mutation' | 'subscription'

/** Bucket k holds latencies ≤ 2^(k/2) ms; the last bucket holds everything over. */
const BUCKETS = 35
const OVERFLOW = BUCKETS
const bucketBound = (k: number): number => 2 ** (k / 2)

function bucketOf(ms: number): number {
  if (ms <= 1) return 0
  return Math.min(OVERFLOW, Math.ceil(2 * Math.log2(ms)))
}

/** The upper bound (ms) of the bucket holding quantile `q`, or null with no samples. */
export function latencyPercentile(hist: Uint32Array, q: number): number | null {
  let total = 0
  for (const n of hist) total += n
  if (total === 0) return null
  const target = Math.ceil(q * total)
  let seen = 0
  for (let k = 0; k < hist.length; k++) {
    seen += hist[k]
    if (seen >= target) return bucketBound(Math.min(k, BUCKETS - 1))
  }
  return bucketBound(BUCKETS - 1)
}

interface ProcedureStats {
  type: CallType
  calls: number
  errors: number
  responseChars: number
  events: number
  hist: Uint32Array
}

export interface HubCallStatsRow {
  path: string
  type: CallType
  calls: number
  errors: number
  /** Received frame lengths for this procedure (see the module note on sizes). */
  responseChars: number
  /** Subscription data frames delivered. */
  events: number
  /** Upper bound of the median call's latency bucket, ms; null before any answer. */
  p50Ms: number | null
  p95Ms: number | null
}

export interface HubCallStatsSnapshot {
  hubId: string | null
  url: string
  /** When counting (re)started (epoch ms). */
  since: number
  /** Received frames no procedure owns (hub requests, connection errors). */
  otherChars: number
  /** Biggest response total first. */
  rows: HubCallStatsRow[]
}

export interface HubCallStatsRecorder {
  /** The stats of one procedure (created on first use). */
  procedure: (path: string, type: CallType) => ProcedureStats
  /** A received frame no procedure owns. */
  other: (chars: number) => void
}

interface HubStats extends HubCallStatsRecorder {
  hubId: string | null
  url: string
  since: number
  otherChars: number
  procedures: Map<string, ProcedureStats>
}

const hubs = new Map<string, HubStats>()

/** The recorder of one hub (`hubId`, else its url: the boot hub). Kept across clients. */
export function hubCallStatsFor(hub: { hubId: string | null; url: string }): HubCallStatsRecorder {
  const key = hub.hubId ?? `url:${hub.url}`
  const existing = hubs.get(key)
  if (existing) return existing
  const stats: HubStats = {
    hubId: hub.hubId,
    url: hub.url,
    since: Date.now(),
    otherChars: 0,
    procedures: new Map(),
    procedure: (path, type) => {
      let entry = stats.procedures.get(path)
      if (!entry) {
        entry = {
          type,
          calls: 0,
          errors: 0,
          responseChars: 0,
          events: 0,
          hist: new Uint32Array(BUCKETS + 1)
        }
        stats.procedures.set(path, entry)
      }
      return entry
    },
    other: (chars) => {
      stats.otherChars += chars
    }
  }
  hubs.set(key, stats)
  return stats
}

/** Every hub's counts so far, for the Diagnostics card. */
export function hubCallStats(): HubCallStatsSnapshot[] {
  return [...hubs.values()].map((hub) => ({
    hubId: hub.hubId,
    url: hub.url,
    since: hub.since,
    otherChars: hub.otherChars,
    rows: [...hub.procedures]
      .map(([path, p]) => ({
        path,
        type: p.type,
        calls: p.calls,
        errors: p.errors,
        responseChars: p.responseChars,
        events: p.events,
        p50Ms: latencyPercentile(p.hist, 0.5),
        p95Ms: latencyPercentile(p.hist, 0.95)
      }))
      .sort((a, b) => b.responseChars - a.responseChars || b.calls - a.calls)
  }))
}

/** Start every hub's counts over (the card's Reset). Recorders stay valid. */
export function resetHubCallStats(): void {
  const now = Date.now()
  for (const hub of hubs.values()) {
    hub.procedures.clear()
    hub.otherChars = 0
    hub.since = now
  }
}

/** Counts and times every operation that reaches the hub. Place right before wsLink. */
export function callStatsLink<TRouter extends AnyTRPCRouter>(
  stats: HubCallStatsRecorder
): TRPCLink<TRouter> {
  return () =>
    ({ op, next }) =>
      observable((observer) => {
        const entry = stats.procedure(op.path, op.type)
        entry.calls++
        const startedAt = performance.now()
        let answered = op.type === 'subscription'
        const subscription = next(op).subscribe({
          next: (value) => {
            if (!answered) {
              answered = true
              entry.hist[bucketOf(performance.now() - startedAt)]++
            }
            observer.next(value)
          },
          error: (error) => {
            answered = true
            entry.errors++
            observer.error(error)
          },
          complete: () => observer.complete()
        })
        return () => subscription.unsubscribe()
      })
}

/** Request ids the encoder remembers at most (each is dropped when its call ends). */
const MAX_OPEN_IDS = 4096

const isCallType = (method: unknown): method is CallType =>
  method === 'query' || method === 'mutation' || method === 'subscription'

/**
 * The socket's JSON encoder (as tRPC's default), also adding each received frame's
 * length to the procedure it answers.
 */
export function countingEncoder(stats: HubCallStatsRecorder): Encoder {
  const open = new Map<string | number, ProcedureStats>()
  const remember = (message: unknown): void => {
    const m = message as { id?: unknown; method?: unknown; params?: { path?: unknown } }
    if (!isCallType(m?.method) || typeof m.params?.path !== 'string') return
    if (typeof m.id !== 'string' && typeof m.id !== 'number') return
    open.delete(m.id)
    open.set(m.id, stats.procedure(m.params.path, m.method))
    // Calls whose end never came (a socket that died) must not pile up.
    if (open.size > MAX_OPEN_IDS) open.delete(open.keys().next().value as string | number)
  }
  return {
    encode: (data) => {
      if (Array.isArray(data)) for (const message of data) remember(message)
      else remember(data)
      return JSON.stringify(data)
    },
    decode: (raw) => {
      if (typeof raw !== 'string') {
        throw new Error('countingEncoder received binary data; hub frames are JSON text')
      }
      const message = JSON.parse(raw) as {
        id?: string | number | null
        result?: { type?: string }
        error?: unknown
      }
      const entry = message?.id == null ? undefined : open.get(message.id)
      if (!entry) {
        stats.other(raw.length)
        return message
      }
      entry.responseChars += raw.length
      const type = message.result?.type
      if (entry.type === 'subscription') {
        if (type === 'data') entry.events++
        if (type === 'stopped' || 'error' in message) open.delete(message.id as string | number)
      } else if (type === 'data' || 'error' in message) {
        open.delete(message.id as string | number)
      }
      return message
    }
  }
}
