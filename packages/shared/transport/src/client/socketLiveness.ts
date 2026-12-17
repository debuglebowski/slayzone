import { sendPing } from '@trpc/client'
import { HUB_SOCKET_CLOSE, type HubSocketCloseLabel, syntheticCloseEvent } from './socketCloseCodes'
import { framesSentOn, type HubSocketStatus } from './socketStatus'

/**
 * The open sockets of one hub client: checked on demand, and closed promptly.
 *
 * CHECK. A socket may be dead with nothing having said so: no FIN arrives from a peer
 * the network lost (host sleep, a network switch, NAT). tRPC's keepalive finds out only
 * at its next ping (up to 15s idle + 10s for the pong). Two moments ask sooner:
 *
 * - a call still waiting after {@link PING_AFTER_MS} (89d1db316: a read on a socket that
 *   really stalled is recovered on a new one), and
 * - a wake (host sleep ended, `hostResume.ts`).
 *
 * Each sends `PING` (tRPC's paired one, `sendPing`: every PONG answers its own PING) and
 * any message counts as life. A socket that stays silent is judged by what ITS HUB says
 * of it (`socketStatus.ts`), never by whether the hub as a whole answers: a browser fires
 * `message` only once a whole frame is in, so a socket busy receiving a large answer is
 * silent too, while perfectly alive. Its hub has it, and got its PING: it is kept.
 *
 * - The hub does not know the socket → closed.
 * - The hub knows it, but its PING has not reached the hub after {@link PING_TRANSIT_MS}
 *   while nothing of ours waits to be sent → closed.
 * - The hub got the PING → kept: the PONG is queued behind what the hub is sending.
 * - The hub cannot say (older hub, unreachable, no bearer): a slow call never closes a
 *   socket (the keepalive still does); after a wake, silence for the wake window does,
 *   as before.
 *
 * CLOSE. Chromium's `ws.close()` on a peer that stopped answering does not fire `close`
 * until its closing handshake times out (measured: nothing within 20s; the timeout is
 * 60s), and tRPC reconnects only on `close`. So every socket's `close()` is given a grace:
 * if the browser has not fired `close` by then, a stand-in one is dispatched carrying the
 * code the app closed with, and the client moves on. The browser's own `close` later is
 * a stale event for a socket the client already replaced, which it ignores. This covers
 * tRPC's own keepalive giving up, not only these checks.
 */

/** How long a closed socket may wait for the peer before it counts as closed. */
export const SOCKET_CLOSE_GRACE_MS = 2_000

/** A call waiting this long (the interactive latency target) gets its socket checked. */
const PING_AFTER_MS = 200
/** After the PING: still nothing heard → ask the hub. */
const ASK_AFTER_MS = 200
/** How long a PING may take to reach the hub before it counts as lost. */
const PING_TRANSIT_MS = 1_000
/** The hub has not got the PING yet: ask again after this. */
const ASK_AGAIN_MS = 400
const OPEN = 1

export interface SocketLiveness {
  /** Watch a socket that just opened. */
  adopt(ws: WebSocket): void
  /** A wake: check every open socket; one silent for `timeoutMs` is judged (see above). */
  check(timeoutMs: number): void
  /** One check per burst of slow requests, shared with any wake check. */
  watchRequest(): () => void
  /** Only a loss detected by this client can trigger a read retry. */
  timedOut(cause: unknown): boolean
}

/** Ask a socket's hub about it. Undefined: no way to ask (see `socketStatus.ts`). */
export type AskSocketStatus = (ws: WebSocket) => Promise<HubSocketStatus | null> | undefined

interface Probe {
  /** The frame index the PING went out as (the hub got it once it received this many). */
  pingFrame: number | undefined
  pingAt: number
  /** The hub said it got the PING: alive, nothing more to judge until a message. */
  alive: boolean
  /** The slow-call check is over for this PING (the hub could not say). */
  callSettled: boolean
  wake?: ReturnType<typeof setTimeout>
  request?: ReturnType<typeof setTimeout>
  stop(): void
  expire(label: HubSocketCloseLabel): void
}

export function createSocketLiveness(
  opts: { closeGraceMs?: number; askSocketStatus?: AskSocketStatus } = {}
): SocketLiveness {
  const closeGraceMs = opts.closeGraceMs ?? SOCKET_CLOSE_GRACE_MS
  const live = new Set<WebSocket>()
  const checking = new Map<WebSocket, Probe>()
  const lost = new WeakSet<EventTarget>()
  let waiting = 0
  let scheduled: ReturnType<typeof setTimeout> | null = null

  function startProbe(ws: WebSocket): Probe {
    const probe: Probe = {
      pingFrame: undefined,
      pingAt: Date.now(),
      alive: false,
      callSettled: false,
      stop() {
        if (checking.get(ws) === probe) checking.delete(ws)
        clearTimeout(probe.wake)
        clearTimeout(probe.request)
        ws.removeEventListener('message', probe.stop)
      },
      expire(label) {
        probe.stop()
        if (ws.readyState !== OPEN) return
        lost.add(ws)
        ws.close(label.code, label.reason)
        // The check already established silence. An interactive caller shouldn't
        // also wait for a close acknowledgement from the same unresponsive peer.
        if (waiting && live.has(ws)) ws.dispatchEvent(syntheticCloseEvent(label.code, label.reason))
      }
    }
    checking.set(ws, probe)
    ws.addEventListener('message', probe.stop)
    try {
      sendPing(ws, probe.stop)
      probe.pingFrame = framesSentOn(ws)
    } catch {
      probe.expire(HUB_SOCKET_CLOSE.slowCall)
    }
    return probe
  }

  /**
   * Judge a silent socket by its hub's answer. `wake`: a check after a wake, where a hub
   * that cannot say leaves the old rule (silence for the window closes); otherwise a slow
   * call, where it leaves the socket alone.
   */
  function judge(ws: WebSocket, probe: Probe, wake: boolean): void {
    const label = wake ? HUB_SOCKET_CLOSE.wake : HUB_SOCKET_CLOSE.slowCall
    const current = () => checking.get(ws) === probe && !probe.alive
    const cannotSay = (): void => {
      if (wake) probe.expire(label)
      else {
        clearTimeout(probe.request)
        probe.request = undefined
        probe.callSettled = true
      }
    }
    const asked = opts.askSocketStatus?.(ws)
    if (!asked || probe.pingFrame === undefined) {
      cannotSay()
      return
    }
    void asked
      .catch(() => null)
      .then((status) => {
        if (!current()) return
        if (!status) return cannotSay()
        if (!status.known) return probe.expire(label)
        if (status.received >= (probe.pingFrame ?? 0)) {
          // The hub has the socket and got the PING: its PONG is queued behind what the
          // hub is still sending. Alive; the next message ends the check.
          clearTimeout(probe.wake)
          clearTimeout(probe.request)
          probe.wake = probe.request = undefined
          probe.alive = true
          return
        }
        const pingLeft = (ws.bufferedAmount ?? 0) === 0
        if (pingLeft && Date.now() - probe.pingAt >= PING_TRANSIT_MS) return probe.expire(label)
        const again = setTimeout(() => judge(ws, probe, wake), ASK_AGAIN_MS)
        if (wake) probe.wake = again
        else probe.request = again
      })
  }

  // A wake and a slow call share one PING. Each keeps its own timer so aborting the
  // call cannot cancel a wake check or extend its window.
  function checkAll(wakeTimeoutMs?: number): void {
    for (const ws of live) {
      if (ws.readyState !== OPEN) continue
      const probe = checking.get(ws) ?? startProbe(ws)
      if (checking.get(ws) !== probe || probe.alive) continue
      if (wakeTimeoutMs !== undefined)
        probe.wake ??= setTimeout(() => judge(ws, probe, true), wakeTimeoutMs)
      else if (!probe.callSettled)
        probe.request ??= setTimeout(() => judge(ws, probe, false), ASK_AFTER_MS)
    }
  }

  function schedule(): void {
    if (!waiting || scheduled || !live.size) return
    scheduled = setTimeout(() => {
      scheduled = null
      checkAll()
    }, PING_AFTER_MS)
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
          if (!closed)
            ws.dispatchEvent(
              syntheticCloseEvent(code ?? 1006, reason ?? 'the peer did not acknowledge the close')
            )
        }, closeGraceMs)
      }
    },
    check: (timeoutMs) => checkAll(timeoutMs),
    watchRequest() {
      waiting++
      schedule()
      return () => {
        if (--waiting) return
        if (scheduled) clearTimeout(scheduled)
        scheduled = null
        for (const probe of [...checking.values()]) {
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
