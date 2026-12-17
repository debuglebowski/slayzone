/**
 * The code and reason of every close this app makes on a hub socket, one per close
 * site, so a close says WHY wherever it is read: the Diagnostics tab (`hubSocketLog.ts`)
 * and the hub's own `hub.trpc.socket.closed` line (which records code + reason).
 *
 * Before these, every app close was code-less (the hub logged `1005`) and nobody could
 * tell a keepalive miss from a slow-call check from a replaced socket.
 *
 * The private range (4000–4999), below the hub's own `4401` (sign-in ended,
 * `@slayzone/trpc-server/connection-auth`). A close reason is at most 123 bytes.
 */

export interface HubSocketCloseLabel {
  readonly code: number
  readonly reason: string
}

export const HUB_SOCKET_CLOSE = {
  /** tRPC's keepalive: no message at all within the pong window (awake time). */
  keepalive: { code: 4100, reason: 'keepalive: nothing heard after PING' },
  /** A call waited, and the hub said it never got this socket's PING (`socketLiveness.ts`). */
  slowCall: { code: 4101, reason: 'slow call: hub never got this socket’s PING' },
  /** After a wake (host sleep, `powerMonitor`), the socket did not answer (`socketLiveness.ts`). */
  wake: { code: 4102, reason: 'wake check: no answer' },
  /** Replaced by a newer socket and drained; the patch appends why (`: token changed`). */
  replaced: { code: 4103, reason: 'replaced' },
  /** The client was closed: the hub left the app, or the window went away. */
  disposed: { code: 4104, reason: 'client closed' },
  /** The handshake took too long and was given up (`connectHandshake.ts`). */
  handshake: { code: 4105, reason: 'handshake gave up' },
  /** A socket that failed while opening (connection params), or an abandoned attempt. */
  openFailed: { code: 4106, reason: 'open failed' }
} as const satisfies Record<string, HubSocketCloseLabel>

/** What a close code says: this app's, the hub's `4401`, and the RFC 6455 ones. */
const MEANING: Record<number, string> = {
  1000: 'normal',
  1001: 'going away',
  1005: 'no code',
  1006: 'lost (no close frame)',
  1011: 'hub error',
  1012: 'hub restarting',
  4401: 'signed out',
  [HUB_SOCKET_CLOSE.keepalive.code]: 'keepalive missed',
  [HUB_SOCKET_CLOSE.slowCall.code]: 'slow-call check',
  [HUB_SOCKET_CLOSE.wake.code]: 'wake check',
  [HUB_SOCKET_CLOSE.replaced.code]: 'replaced',
  [HUB_SOCKET_CLOSE.disposed.code]: 'client closed',
  [HUB_SOCKET_CLOSE.handshake.code]: 'handshake gave up',
  [HUB_SOCKET_CLOSE.openFailed.code]: 'open failed'
}

export function hubSocketCloseMeaning(code: number): string | undefined {
  return MEANING[code]
}

const synthetic = new WeakSet<Event>()

/**
 * A `close` event this app dispatches for a socket whose peer never acknowledged the
 * close (Chromium waits up to 60s for that): it carries the code the app closed with.
 */
export function syntheticCloseEvent(code: number, reason: string): Event {
  const event =
    typeof CloseEvent === 'function'
      ? new CloseEvent('close', { code, reason, wasClean: false })
      : Object.assign(new Event('close'), { code, reason, wasClean: false })
  synthetic.add(event)
  return event
}

/** Is `event` a stand-in close (see {@link syntheticCloseEvent})? */
export function isSyntheticClose(event: Event): boolean {
  return synthetic.has(event)
}
