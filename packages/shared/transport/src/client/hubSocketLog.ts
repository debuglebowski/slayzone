import { isSyntheticClose } from './socketCloseCodes'

/**
 * Every hub socket that opened and then closed in this window, for the Diagnostics
 * tab: which hub, the close code and reason, how long the socket lived, and who ended
 * it. A hub ends a socket whose sign-in is gone with `4401` (`@slayzone/trpc-server/
 * connection-auth`); the hub logs its own side (`hub.trpc.socket.closed`).
 *
 * Only sockets that opened are watched (`createTrpcWsClient` adopts each at open), so
 * failed connect attempts — the reconnect loop against a hub that is down — are not
 * listed; the connect trace covers those (`connectTrace.ts`).
 */

export interface HubSocketClose {
  /** The federation's id for the hub; null for a client made outside it (the boot hub). */
  hubId: string | null
  url: string
  code: number
  reason: string
  wasClean: boolean
  openedAt: number
  closedAt: number
  durationMs: number
  /**
   * `app`: this app closed it — see `appCode`/`appReason` for which close site. `remote`: the hub closed it, or the network lost it
   * (`1006`).
   */
  closedBy: 'app' | 'remote'
  /**
   * The code this app closed it with (`socketCloseCodes.ts`), null when it did not close
   * it. `code` is what the browser reported, which after a close to a silent peer is
   * `1006` or the stand-in's.
   */
  appCode: number | null
  /** The reason this app closed it with; '' when none. */
  appReason: string
  /** No close was ever confirmed: the event is this app's stand-in (`socketLiveness.ts`). */
  synthetic: boolean
}

/** How many closes the log keeps (oldest dropped first). */
export const HUB_SOCKET_CLOSE_LOG_SIZE = 100

const log: HubSocketClose[] = []
const listeners = new Set<(close: HubSocketClose) => void>()

/** Log `ws`'s close. Call when it opens. */
export function watchHubSocketClose(
  ws: WebSocket,
  hub: { hubId: string | null; url: string },
  now: () => number = Date.now
): void {
  const openedAt = now()
  let closedByApp = false
  let appCode: number | null = null
  let appReason = ''
  let logged = false
  const nativeClose = ws.close.bind(ws)
  ws.close = (code?: number, reason?: string) => {
    if (!closedByApp) {
      closedByApp = true
      appCode = typeof code === 'number' ? code : null
      appReason = typeof reason === 'string' ? reason : ''
    }
    nativeClose(code, reason)
  }
  ws.addEventListener('close', (event) => {
    // One close per socket: a synthetic close (`socketLiveness.ts`) and the
    // browser's late one are the same.
    if (logged) return
    logged = true
    const e = event as Partial<CloseEvent>
    const closedAt = now()
    const close: HubSocketClose = {
      hubId: hub.hubId,
      url: hub.url,
      code: typeof e.code === 'number' ? e.code : 1005,
      reason: typeof e.reason === 'string' ? e.reason : '',
      wasClean: e.wasClean === true,
      openedAt,
      closedAt,
      durationMs: closedAt - openedAt,
      closedBy: closedByApp ? 'app' : 'remote',
      appCode,
      appReason,
      synthetic: isSyntheticClose(event)
    }
    log.push(close)
    if (log.length > HUB_SOCKET_CLOSE_LOG_SIZE)
      log.splice(0, log.length - HUB_SOCKET_CLOSE_LOG_SIZE)
    for (const listener of [...listeners]) {
      try {
        listener(close)
      } catch {
        // A listener's failure must not keep the others from hearing it.
      }
    }
  })
}

/** The logged closes, oldest first. */
export function hubSocketCloses(): readonly HubSocketClose[] {
  return [...log]
}

/** Hear every close as it is logged. Returns the stop function. */
export function subscribeHubSocketCloses(onClose: (close: HubSocketClose) => void): () => void {
  listeners.add(onClose)
  return () => listeners.delete(onClose)
}

/** Test-only. */
export function _resetHubSocketCloses(): void {
  log.length = 0
  listeners.clear()
}
