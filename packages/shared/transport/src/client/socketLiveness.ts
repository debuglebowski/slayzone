/**
 * The open sockets of one hub client: checked on demand, and closed promptly.
 *
 * CHECK. A socket that was idle across a host sleep (or a network switch) may be
 * dead with nothing having said so: no FIN arrives from a peer the network lost.
 * tRPC's keepalive finds out only at its next ping (up to 15s idle + 10s for the
 * pong). `check()` asks every open socket now: it sends `PING` (a hub — tRPC's ws
 * handler — answers every one with `PONG`); a socket that hears NOTHING within the
 * window is closed, and the client's ordinary reconnect takes over. Any message
 * counts as an answer, so a busy socket is never mistaken for a dead one.
 *
 * CLOSE. Chromium's `ws.close()` on a peer that stopped answering does not fire
 * `close` until its closing handshake times out (measured: nothing within 20s; the
 * timeout is 60s), and tRPC reconnects only on `close`. So every socket's `close()`
 * is given a grace: if the browser has not fired `close` by then, a synthetic one is
 * dispatched and the client moves on. The browser's own `close` later is a stale
 * event for a socket the client already replaced, which it ignores. This covers
 * tRPC's own keepalive giving up, not only `check()`.
 */

/** How long a closed socket may wait for the peer before it counts as closed. */
export const SOCKET_CLOSE_GRACE_MS = 2_000

const OPEN = 1

export interface SocketLiveness {
  /** Watch a socket that just opened. */
  adopt(ws: WebSocket): void
  /** Ask every open socket for a sign of life; close one that gives none in `timeoutMs`. */
  check(timeoutMs: number): void
}

function closeEvent(): Event {
  return typeof CloseEvent === 'function'
    ? new CloseEvent('close', {
        code: 1006,
        reason: 'the peer did not acknowledge the close',
        wasClean: false
      })
    : new Event('close')
}

export function createSocketLiveness(opts: { closeGraceMs?: number } = {}): SocketLiveness {
  const closeGraceMs = opts.closeGraceMs ?? SOCKET_CLOSE_GRACE_MS
  const live = new Set<WebSocket>()
  const checking = new Set<WebSocket>()

  return {
    adopt(ws) {
      live.add(ws)
      let closed = false
      let graceTimer: ReturnType<typeof setTimeout> | null = null
      ws.addEventListener('close', () => {
        closed = true
        live.delete(ws)
        if (graceTimer) clearTimeout(graceTimer)
      })
      const nativeClose = ws.close.bind(ws)
      ws.close = (code?: number, reason?: string) => {
        nativeClose(code, reason)
        if (closed || graceTimer) return
        graceTimer = setTimeout(() => {
          graceTimer = null
          if (!closed) ws.dispatchEvent(closeEvent())
        }, closeGraceMs)
      }
    },
    check(timeoutMs) {
      for (const ws of live) {
        if (ws.readyState !== OPEN || checking.has(ws)) continue
        checking.add(ws)
        const settle = (alive: boolean): void => {
          if (!checking.delete(ws)) return
          clearTimeout(timer)
          ws.removeEventListener('message', heard)
          if (!alive && ws.readyState === OPEN) ws.close()
        }
        const heard = (): void => settle(true)
        ws.addEventListener('message', heard)
        const timer = setTimeout(() => settle(false), timeoutMs)
        try {
          ws.send('PING')
        } catch {
          settle(false)
        }
      }
    }
  }
}
