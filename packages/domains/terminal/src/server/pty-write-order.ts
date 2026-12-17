/**
 * Numbered terminal writes back in typing order (`pty-write-order`).
 *
 * A client with several keys in flight numbers them per stream (one writer, one
 * terminal session: transport `direct-write-order.ts`). Each `pty.write` passes the
 * hub's async checks (auth, owner, move lock) on its own, so they can reach the
 * handler in any order. Here a stream's writes are applied strictly by `seq`: one
 * that arrives early is held until those before it were applied. Applying is the
 * synchronous hand-off to the session (`writePty`), which keeps that order on to the
 * computer (the gateway's per-session queue).
 *
 * A seq that never arrives (a check refused it, its request was lost) would hold the
 * stream forever: after {@link PTY_WRITE_ORDER_GAP_MS} the stream moves past it. If it
 * arrives later anyway it is applied then (late, out of order: reported). A seq that
 * was applied and arrives again (a resent request) is not applied twice.
 *
 * @module terminal/server/pty-write-order
 */
import { recordDiagnosticEvent } from '@slayzone/diagnostics/server'

/** How long a stream waits for a missing seq before moving past it. */
export const PTY_WRITE_ORDER_GAP_MS = 500
/** Writes one stream may hold waiting for an earlier one. */
export const PTY_WRITE_ORDER_MAX_HELD = 256
/** Streams remembered; the least recently used idle ones are forgotten past this. */
const MAX_STREAMS = 10_000
/** Skipped seqs remembered per stream (a late one is applied, not taken for a resend). */
const MAX_SKIPPED = 256

interface Held {
  run: () => unknown
  resolve: (value: unknown) => void
  reject: (err: unknown) => void
}

interface Stream {
  next: number
  held: Map<number, Held>
  skipped: Set<number>
  timer: ReturnType<typeof setTimeout> | null
}

export interface PtyWriteOrder {
  /**
   * Apply `run` as write `seq` of stream `key`, after every earlier seq of it. Resolves
   * with what `run` returned, or `true` for a seq already applied (sent again).
   */
  admit<T>(key: string, seq: number, run: () => T | Promise<T>): Promise<T | true>
}

export function createPtyWriteOrder(
  opts: { gapMs?: number; maxHeld?: number } = {}
): PtyWriteOrder {
  const gapMs = opts.gapMs ?? PTY_WRITE_ORDER_GAP_MS
  const maxHeld = opts.maxHeld ?? PTY_WRITE_ORDER_MAX_HELD
  const streams = new Map<string, Stream>()

  const apply = (held: Held): void => {
    try {
      Promise.resolve(held.run()).then(held.resolve, held.reject)
    } catch (err) {
      held.reject(err)
    }
  }

  const drain = (key: string, stream: Stream): void => {
    for (let held = stream.held.get(stream.next); held; held = stream.held.get(stream.next)) {
      stream.held.delete(stream.next)
      stream.next++
      apply(held)
    }
    if (stream.timer) clearTimeout(stream.timer)
    stream.timer = null
    // Still waiting for one: a fresh gap wait from now.
    if (stream.held.size > 0) arm(key, stream)
  }

  const arm = (key: string, stream: Stream): void => {
    stream.timer = setTimeout(() => {
      stream.timer = null
      if (stream.held.size === 0) return
      const first = Math.min(...stream.held.keys())
      for (let s = stream.next; s < first; s++) {
        stream.skipped.add(s)
        if (stream.skipped.size > MAX_SKIPPED) {
          stream.skipped.delete(stream.skipped.values().next().value as number)
        }
      }
      recordDiagnosticEvent({
        level: 'warn',
        source: 'pty',
        event: 'pty.write_order_gap',
        payload: { missing: first - stream.next, held: stream.held.size, waitedMs: gapMs }
      })
      stream.next = first
      drain(key, stream)
    }, gapMs)
    stream.timer.unref?.()
  }

  const streamOf = (key: string): Stream => {
    let stream = streams.get(key)
    if (stream) {
      // Most recently used last (the eviction below takes the oldest idle ones).
      streams.delete(key)
      streams.set(key, stream)
      return stream
    }
    stream = { next: 0, held: new Map(), skipped: new Set(), timer: null }
    streams.set(key, stream)
    if (streams.size > MAX_STREAMS) {
      for (const [k, s] of streams) {
        if (streams.size <= MAX_STREAMS) break
        if (s.held.size === 0) streams.delete(k)
      }
    }
    return stream
  }

  return {
    admit<T>(key: string, seq: number, run: () => T | Promise<T>): Promise<T | true> {
      const stream = streamOf(key)
      if (seq < stream.next) {
        if (!stream.skipped.delete(seq)) return Promise.resolve(true)
        recordDiagnosticEvent({
          level: 'warn',
          source: 'pty',
          event: 'pty.write_order_late',
          payload: { behind: stream.next - seq }
        })
        return new Promise<T | true>((resolve, reject) =>
          apply({ run, resolve: resolve as (value: unknown) => void, reject })
        )
      }
      if (stream.held.has(seq)) return Promise.resolve(true)
      if (seq > stream.next && stream.held.size >= maxHeld) {
        return Promise.reject(new Error('too many terminal writes waiting for an earlier one'))
      }
      return new Promise<T | true>((resolve, reject) => {
        stream.held.set(seq, {
          run,
          resolve: resolve as (value: unknown) => void,
          reject
        })
        if (seq === stream.next) drain(key, stream)
        else if (!stream.timer) arm(key, stream)
      })
    }
  }
}
