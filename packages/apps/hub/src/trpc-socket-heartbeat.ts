/**
 * Liveness for `/trpc` sockets: the hub pings each one and terminates one it has heard
 * nothing from for the heartbeat window.
 *
 * WHY. A half-open socket (NAT dropped the flow, a laptop slept, a network switch)
 * sends no FIN, so the hub never learns it is dead: tRPC's ws handler keeps its
 * subscriptions, and with them the hub's event listeners, until TCP gives up (minutes
 * to hours). Terminating it runs the handler's close path, which ends them.
 *
 * MATCHES `/computers` (computer-transport `hub-gateway.ts`): the same window
 * (`DEFAULT_HEARTBEAT_TIMEOUT_MS`, 45s), any inbound traffic counts as heard, and the
 * same sleep-aware clock — after the hub itself froze (host sleep, a long stall) every
 * socket gets a fresh window, since whatever a peer sent meanwhile could not be read.
 *
 * The ping is the WebSocket protocol's, not tRPC's `PING` message: every client answers
 * it on its own (Chromium, React Native, Node `ws`) whatever its version, and the app's
 * own keepalive (transport `HUB_KEEPALIVE`) counts as traffic too. One timer serves all
 * sockets; a socket is reaped one ping interval after its window at the latest.
 *
 * @module hub/trpc-socket-heartbeat
 */
import { DEFAULT_HEARTBEAT_TIMEOUT_MS } from '@slayzone/computer-transport/server'
import { createSuspendClock, type SuspendClock } from '@slayzone/platform/suspend-clock'

/** How often each `/trpc` socket is pinged (the app's own keepalive interval). */
export const TRPC_PING_INTERVAL_MS = 15_000

const OPEN = 1

/** The part of a `ws` WebSocket this needs. */
export interface HeartbeatSocket {
  readonly readyState: number
  ping(): void
  terminate(): void
  on(event: 'pong' | 'message' | 'close', listener: () => void): unknown
}

export interface TrpcSocketHeartbeat<S extends HeartbeatSocket> {
  /** Watch a socket from now until it closes. */
  track(socket: S): void
  /** Clear the timer and forget every socket (terminates none). */
  stop(): void
}

export function createTrpcSocketHeartbeat<S extends HeartbeatSocket>(opts: {
  /** A socket is being terminated: nothing heard from it for `silentMs`. */
  onReap: (socket: S, silentMs: number) => void
  timeoutMs?: number
  pingIntervalMs?: number
  /** Test seam; a sleep-aware clock of its own otherwise. */
  clock?: Pick<SuspendClock, 'awakeNow' | 'lastResumeAt'>
  /** Test seam. */
  timers?: {
    setInterval: (fn: () => void, ms: number) => unknown
    clearInterval: (handle: unknown) => void
  }
}): TrpcSocketHeartbeat<S> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_HEARTBEAT_TIMEOUT_MS
  const clock = opts.clock ?? createSuspendClock()
  const timers = opts.timers ?? {
    setInterval: (fn: () => void, ms: number) => {
      const handle = setInterval(fn, ms)
      handle.unref?.()
      return handle
    },
    clearInterval: (handle: unknown) => clearInterval(handle as NodeJS.Timeout)
  }
  /** Each socket's last inbound traffic, on the awake clock. */
  const heardAt = new Map<S, number>()
  let observedResumeAt = clock.lastResumeAt()

  const sweep = (): void => {
    const now = clock.awakeNow()
    const resumedAt = clock.lastResumeAt()
    if (resumedAt > observedResumeAt) {
      observedResumeAt = resumedAt
      for (const socket of heardAt.keys()) heardAt.set(socket, now)
    }
    for (const [socket, at] of heardAt) {
      const silentMs = now - at
      if (silentMs >= timeoutMs) {
        heardAt.delete(socket)
        opts.onReap(socket, silentMs)
        socket.terminate()
      } else if (socket.readyState === OPEN) {
        try {
          socket.ping()
        } catch {
          // Closing under us: its close event forgets it.
        }
      }
    }
  }
  const timer = timers.setInterval(sweep, opts.pingIntervalMs ?? TRPC_PING_INTERVAL_MS)
  let stopped = false

  return {
    track(socket) {
      if (stopped) return
      heardAt.set(socket, clock.awakeNow())
      const heard = (): void => {
        if (heardAt.has(socket)) heardAt.set(socket, clock.awakeNow())
      }
      socket.on('pong', heard)
      socket.on('message', heard)
      socket.on('close', () => heardAt.delete(socket))
    },
    stop() {
      if (stopped) return
      stopped = true
      timers.clearInterval(timer)
      heardAt.clear()
    }
  }
}
