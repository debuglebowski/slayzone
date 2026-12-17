/**
 * Ordered hub → computer requests (pipelined terminal writes).
 *
 * A session's keystrokes must reach its process in the order they were sent. Before
 * the send, the hub runs async checks on every request (owner, reconciliation,
 * staged task paths), and those can finish in any order. So a request takes its
 * place in its key's queue when it is MADE, before any check, and is sent once its
 * own checks passed and every request ahead of it was sent (or refused).
 *
 *   pipelined   the computer applies a key's requests in arrival order
 *               (`orderedPtyWrites`): the next is sent without waiting for a reply.
 *               The socket keeps the order from there.
 *   serialized  an older computer: the next is sent once the previous reply settled.
 *
 * A request whose `mergeKey` matches the unsent one ahead of it can be folded into
 * it (`merge`): one frame instead of several, each caller settled by that frame's
 * reply. Only a method that says how (a `pty.write` batch) is merged.
 *
 * The computer side of the contract: the dialer runs a key's handlers one after
 * another (`requestOrderKey`, client/hub-dialer.ts).
 *
 * @module computer-transport/shared/request-order
 */

import {
  HubToComputerMethods,
  PTY_WRITE_BATCH_MAX_CHARS,
  PTY_WRITE_BATCH_MAX_WRITES,
  type PtyWriteParams
} from './frames'

export { PTY_WRITE_BATCH_MAX_CHARS, PTY_WRITE_BATCH_MAX_WRITES }

/** The queue a request must keep its place in, or null (no order to keep). */
export function requestOrderKey(method: string, params: unknown): string | null {
  if (method !== HubToComputerMethods.ptyWrite) return null
  const sessionId = (params as { sessionId?: unknown } | null)?.sessionId
  return typeof sessionId === 'string' && sessionId ? `${method}\u0000${sessionId}` : null
}

/** Writes that may share one batch: the same session, spawn and conversation watch. */
export function ptyWriteMergeKey(params: unknown): string | null {
  const p = params as Partial<PtyWriteParams> | null
  if (!p || typeof p.sessionId !== 'string' || typeof p.data !== 'string') return null
  return JSON.stringify([p.sessionId, p.spawnId ?? null, p.watchConversationId === true])
}

/** `next` appended to the batch `head`, or null when the batch is full. */
export function mergePtyWrites(head: unknown, next: unknown): PtyWriteParams | null {
  const a = head as PtyWriteParams
  const b = next as PtyWriteParams
  const tail = [
    { data: b.data, ...(b.writeId !== undefined ? { writeId: b.writeId } : {}) },
    ...(b.more ?? [])
  ]
  const more = [...(a.more ?? []), ...tail]
  if (more.length + 1 > PTY_WRITE_BATCH_MAX_WRITES) return null
  const chars = a.data.length + more.reduce((n, w) => n + w.data.length, 0)
  if (chars > PTY_WRITE_BATCH_MAX_CHARS) return null
  return { ...a, more }
}

export interface OrderedRequest<T> {
  params: unknown
  /** Send without waiting for the previous reply (the peer keeps the order). */
  pipelined: boolean
  /** The checks before the send; started at once, in parallel with the queue. */
  gates: () => Promise<void>
  /** The send itself (synchronous write to the socket); resolves with the reply. */
  send: (params: unknown) => Promise<T>
  /** Requests with the same key may be merged (`merge`); absent = never. */
  mergeKey?: string | null
  /** `next` folded into the unsent `head`, or null to keep them apart. */
  merge?: (head: unknown, next: unknown) => unknown
}

interface Entry {
  params: unknown
  mergeKey: string | null
  merge: ((head: unknown, next: unknown) => unknown) | undefined
  sent: boolean
  result: Promise<unknown>
  /** Resolves when the next request may be sent. */
  released: Promise<void>
}

export interface RequestOrderer {
  enqueue<T>(key: string, request: OrderedRequest<T>): Promise<T>
  /** Keys with a request still holding the queue (tests, diagnostics). */
  size(): number
}

export function createRequestOrderer(): RequestOrderer {
  const tails = new Map<string, Entry>()

  return {
    enqueue<T>(key: string, request: OrderedRequest<T>): Promise<T> {
      const ahead = tails.get(key)
      const mergeKey = request.mergeKey ?? null
      if (ahead && !ahead.sent && mergeKey !== null && ahead.mergeKey === mergeKey && ahead.merge) {
        const merged = ahead.merge(ahead.params, request.params)
        if (merged !== null) {
          ahead.params = merged
          return ahead.result as Promise<T>
        }
      }
      // Started now: a slow check must not wait for the queue, only the send does.
      const gates = request.gates()
      gates.catch(() => undefined)
      let release!: () => void
      const entry: Entry = {
        params: request.params,
        mergeKey,
        merge: request.merge,
        sent: false,
        result: Promise.resolve(),
        released: new Promise<void>((resolve) => {
          release = resolve
        })
      }
      const result = (ahead ? ahead.released : Promise.resolve())
        .then(() => gates)
        .then(() => {
          entry.sent = true
          const reply = request.send(entry.params)
          if (request.pipelined) release()
          else reply.then(release, release)
          return reply
        })
      // Refused (a check, a send that threw): out of the way of the ones behind it.
      result.catch(() => {
        entry.sent = true
        release()
      })
      entry.result = result
      tails.set(key, entry)
      void entry.released.then(() => {
        if (tails.get(key) === entry) tails.delete(key)
      })
      return result
    },
    size: () => tails.size
  }
}
