/**
 * One direct-link call with a deadline, and what its failure means
 * (docs/direct-link.md). Shared by the desktop and mobile terminals, so a keystroke
 * is handled the same way on both.
 *
 * @module transport/client/direct-call
 */

/**
 * How long a direct write or backfill may take. Past it the socket is presumed
 * half-open (no FIN, keepalive not expired yet): the caller goes to the hub instead
 * and drops the lease, so nothing waits on a dead socket.
 */
export const DIRECT_CALL_DEADLINE_MS = 3_000

export class DirectDeadlineError extends Error {
  constructor() {
    super('direct link did not answer in time')
    this.name = 'DirectDeadlineError'
  }
}

export function withDirectDeadline<T>(
  p: Promise<T>,
  ms: number = DIRECT_CALL_DEADLINE_MS,
  signal?: AbortSignal
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer)
      reject(new Error('Direct read cancelled'))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort)
      reject(new DirectDeadlineError())
    }, ms)
    if (signal?.aborted) abort()
    else signal?.addEventListener('abort', abort, { once: true })
    const cleanup = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
    }
    p.then(
      (v) => {
        cleanup()
        resolve(v)
      },
      (e: unknown) => {
        cleanup()
        reject(e)
      }
    )
  })
}

/**
 * Opening reads only. Give the direct link a head start, then take the first
 * usable answer. A relay error or offline result cannot displace a working
 * direct link. A real direct failure starts (or joins) the same relay call.
 * The caller still bounds each direct page separately.
 */
export async function raceDirectRead<T>(opts: {
  direct(signal: AbortSignal): Promise<T>
  relay(signal: AbortSignal): Promise<T>
  onDirectError(error: unknown): void
  canUseRelay?(answer: T): boolean
}): Promise<T> {
  const direct = new AbortController()
  const hub = new AbortController()
  let relay: Promise<T> | undefined
  const viaHub = () => (relay ??= Promise.resolve().then(() => opts.relay(hub.signal)))
  const viaDirect = async () => {
    try {
      return await opts.direct(direct.signal)
    } catch (error) {
      if (direct.signal.aborted) throw error
      direct.abort()
      opts.onDirectError(error)
      return viaHub()
    }
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  const backup = new Promise<T>((resolve) => {
    timer = setTimeout(() => {
      void viaHub().then(
        (answer) => {
          if (!opts.canUseRelay || opts.canUseRelay(answer)) resolve(answer)
        },
        () => {
          // If direct fails too, viaDirect returns this rejection.
        }
      )
    }, 150)
  })
  try {
    return await Promise.race([viaDirect(), backup])
  } finally {
    clearTimeout(timer)
    direct.abort()
    hub.abort()
  }
}

/**
 * Why a direct call failed:
 *  - `refused`: the grant ended (FORBIDDEN / UNAUTHORIZED). The computer did not run
 *    it: use the hub.
 *  - `transport`: the socket closed under it, or nothing answered in time. Use the
 *    hub, and drop the lease.
 *  - `answered`: the computer ran it and failed. That answer stands.
 */
export function directCallFailure(err: unknown): 'refused' | 'transport' | 'answered' {
  if (err instanceof DirectDeadlineError) return 'transport'
  const code = (err as { data?: { code?: string } } | null)?.data?.code
  if (code === 'FORBIDDEN' || code === 'UNAUTHORIZED') return 'refused'
  return code === undefined ? 'transport' : 'answered'
}

const writeIdPrefix = (() => {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  if (typeof c?.randomUUID === 'function') return c.randomUUID()
  // React Native (Hermes) and insecure contexts: a per-process random prefix.
  return `${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`
})()
let writeIdCounter = 0

/**
 * A fresh id for one client terminal write (docs/direct-link.md). The computer
 * applies an id once, whichever path brought it, so a write retried through the hub
 * after a late direct answer is not typed twice. Unique per process: a random prefix
 * and a counter.
 */
export function newDirectWriteId(): string {
  writeIdCounter += 1
  return `${writeIdPrefix}-${writeIdCounter}`
}
