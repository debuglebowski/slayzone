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

// Only probe calls still waiting at the interactive latency target. Leave room
// for a slow round trip before declaring the connection lost.
const REQUEST_CHECK_AFTER_MS = 200
const REQUEST_CHECK_TIMEOUT_MS = 800
const BUSY_HUB_TIMEOUT_MS = 3_000
const OPEN = 1

export interface SocketLiveness {
  /** Watch a socket that just opened. */
  adopt(ws: WebSocket): void
  /** Ask every open socket for a sign of life; close one that gives none in `timeoutMs`. */
  check(timeoutMs: number): void
  /** One check per burst of slow requests, shared with any wake check. */
  watchRequest(): () => void
  /** Only a loss detected by this client can trigger a read retry. */
  timedOut(cause: unknown): boolean
}

interface Probe {
  stop(): void
  expire(): void
  wake?: ReturnType<typeof setTimeout>
  request?: ReturnType<typeof setTimeout>
}

function closeEvent(reason = 'the peer did not acknowledge the close'): Event {
  return typeof CloseEvent === 'function'
    ? new CloseEvent('close', {
        code: 1006,
        reason,
        wasClean: false
      })
    : new Event('close')
}

export function createSocketLiveness(
  opts: { closeGraceMs?: number; checkHub?: () => Promise<boolean> | undefined } = {}
): SocketLiveness {
  const closeGraceMs = opts.closeGraceMs ?? SOCKET_CLOSE_GRACE_MS
  const live = new Set<WebSocket>()
  const checking = new Map<WebSocket, Probe>()
  const lost = new WeakSet<EventTarget>()
  let waiting = 0
  let scheduled: ReturnType<typeof setTimeout> | null = null

  function startProbe(ws: WebSocket): Probe {
    const probe: Probe = {
      stop() {
        checking.delete(ws)
        clearTimeout(probe.wake)
        clearTimeout(probe.request)
        ws.removeEventListener('message', probe.stop)
      },
      expire() {
        probe.stop()
        if (ws.readyState !== OPEN) return
        lost.add(ws)
        ws.close()
        // The probe already established silence. An interactive caller shouldn't
        // also wait for a close acknowledgement from the same unresponsive peer.
        if (waiting && live.has(ws)) ws.dispatchEvent(closeEvent('hub did not answer PING'))
      }
    }
    checking.set(ws, probe)
    ws.addEventListener('message', probe.stop)
    return probe
  }

  // Give PONG a round trip before asking the desktop's independent /health
  // probe. A busy hub can stall both paths. Only a healthy answer while the
  // socket is still silent justifies cutting the longer window short.
  function requestDeadline(ws: WebSocket, probe: Probe) {
    return setTimeout(() => {
      const health = opts.checkHub?.()
      const timeout = health ? BUSY_HUB_TIMEOUT_MS : REQUEST_CHECK_TIMEOUT_MS
      const deadline = setTimeout(probe.expire, timeout - REQUEST_CHECK_AFTER_MS)
      probe.request = deadline
      void health
        ?.catch(() => false)
        .then((up) => {
          if (up && checking.get(ws) === probe && probe.request === deadline) probe.expire()
        })
    }, REQUEST_CHECK_AFTER_MS)
  }

  // A wake and a slow call share one PING. Each keeps its own deadline so
  // aborting the call cannot cancel a wake check or extend its deadline.
  function check(wakeTimeoutMs?: number): void {
    for (const ws of live) {
      if (ws.readyState !== OPEN) continue
      const current = checking.get(ws)
      const probe = current ?? startProbe(ws)
      if (wakeTimeoutMs === undefined) probe.request ??= requestDeadline(ws, probe)
      else probe.wake ??= setTimeout(probe.expire, wakeTimeoutMs)
      if (!current) {
        try {
          ws.send('PING')
        } catch {
          probe.expire()
        }
      }
    }
  }

  function schedule(): void {
    if (!waiting || scheduled || !live.size) return
    scheduled = setTimeout(() => {
      scheduled = null
      check()
    }, REQUEST_CHECK_AFTER_MS)
  }

  return {
    adopt(ws) {
      live.add(ws)
      schedule()
      let closed = false
      let graceTimer: ReturnType<typeof setTimeout> | null = null
      ws.addEventListener('close', () => {
        closed = true
        live.delete(ws)
        checking.get(ws)?.stop()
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
    check,
    watchRequest() {
      waiting++
      schedule()
      return () => {
        if (--waiting) return
        if (scheduled) clearTimeout(scheduled)
        scheduled = null
        for (const probe of checking.values()) {
          if (!probe.wake) probe.stop()
          else {
            clearTimeout(probe.request)
            probe.request = undefined
          }
        }
      }
    },
    timedOut(cause) {
      return cause instanceof Event && cause.target !== null && lost.has(cause.target)
    }
  }
}
