/**
 * Keystrokes in the order they were typed, across the direct link and the hub
 * (docs/direct-link.md).
 *
 * Two modes, chosen per write:
 *  - Numbered (the hub path, when the hub orders writes itself: `pty-write-order`).
 *    Each write goes at once, carrying its place in this writer's stream
 *    (`{ stream, seq }`); the hub applies a stream's writes in seq order whatever its
 *    async checks take (`pty-write-order.ts` in the terminal domain). Several keys
 *    are in flight together, so typing over a slow link costs one round trip per key,
 *    not one per key plus every key before it. At most `maxInFlight`; input typed past
 *    that goes next as one write.
 *  - One at a time (the direct link, an older hub). Each write waits for every write
 *    still in flight. A direct write can fall back through the hub, and async hub
 *    checks can reorder unnumbered requests from an ordered socket. Input typed during
 *    the wait goes next as one write.
 *
 * Switching mode waits for what is in flight, so the two never overtake each other.
 * Each caller's promise settles with the write that carried its data.
 *
 * @module transport/client/direct-write-order
 */

export type PtyWritePath = 'direct' | 'hub'

/** A numbered write's place: the hub applies a stream's writes in `seq` order. */
export interface PtyWriteOrder {
  stream: string
  seq: number
}

/** Numbered writes in flight at once, per writer (one terminal session). */
export const PTY_WRITES_IN_FLIGHT_MAX = 32

export interface OrderedPtyWriterOptions {
  /** Whether the session is on the direct link now. */
  isDirect(): boolean
  /**
   * Deliver `data` starting on `path` (a direct write falls back to the hub inside
   * this call). Resolves with whether it was written. `order` is set only on a
   * numbered hub write: the hub must be given it.
   */
  send(path: PtyWritePath, data: string, order?: PtyWriteOrder): Promise<boolean>
  /** The hub orders numbered writes itself (`pty-write-order`). Absent: never. */
  hubOrders?(): boolean
  /** Default {@link PTY_WRITES_IN_FLIGHT_MAX}. */
  maxInFlight?: number
}

export interface OrderedPtyWriter {
  write(data: string): Promise<boolean>
  /** Nothing queued or in flight (the holder may drop it). */
  idle(): boolean
}

interface Waiting {
  data: string
  resolve: (written: boolean) => void
  reject: (err: unknown) => void
}

function newStreamId(): string {
  const c = globalThis.crypto
  if (c && typeof c.randomUUID === 'function') return c.randomUUID()
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

export function createOrderedPtyWriter(opts: OrderedPtyWriterOptions): OrderedPtyWriter {
  const queue: Waiting[] = []
  const maxInFlight = Math.max(1, opts.maxInFlight ?? PTY_WRITES_IN_FLIGHT_MAX)
  let inFlight = 0
  /** Whether what is in flight is numbered (only meaningful while `inFlight > 0`). */
  let inFlightNumbered = false
  const stream = newStreamId()
  let seq = 0

  function pump(): void {
    if (queue.length === 0) return
    const path: PtyWritePath = opts.isDirect() ? 'direct' : 'hub'
    const numbered = path === 'hub' && opts.hubOrders?.() === true
    if (inFlight > 0 && (!numbered || !inFlightNumbered || inFlight >= maxInFlight)) return
    const batch = queue.splice(0)
    inFlight++
    inFlightNumbered = numbered
    const order = numbered ? { stream, seq: seq++ } : undefined
    let sending: Promise<boolean>
    try {
      sending = order
        ? opts.send(path, batch.map((w) => w.data).join(''), order)
        : opts.send(path, batch.map((w) => w.data).join(''))
    } catch (error) {
      sending = Promise.reject(error)
    }
    sending
      .then(
        (written) => {
          for (const write of batch) write.resolve(written)
        },
        (error: unknown) => {
          for (const write of batch) write.reject(error)
        }
      )
      .finally(() => {
        inFlight--
        pump()
      })
  }

  return {
    write(data) {
      return new Promise<boolean>((resolve, reject) => {
        queue.push({ data, resolve, reject })
        pump()
      })
    },
    idle: () => queue.length === 0 && inFlight === 0
  }
}
