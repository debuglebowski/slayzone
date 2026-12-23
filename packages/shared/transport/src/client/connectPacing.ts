/**
 * Keep an unreachable hub from costing the renderer WebSocket failures.
 *
 * WHY. Chromium's network service throttles every NEW WebSocket a renderer
 * process opens by that process's recent failed connects
 * (`WebSocketPerProcessThrottler`: delay = rand(1..5s) ·
 * 2^min(pending + failed/(succeeded+1), 16) / 65536, counters kept over a
 * rolling few-minute window and surviving a page reload). The failures are not
 * per host: a dead federated hub failing ~12×/min drove the throttle to its
 * cap, so the DEFAULT hub's socket on a renderer reload waited 2.4s before its
 * handshake (trace: WebSocketCreate 1.096s → SendHandshakeRequest 3.518s; a
 * direct socket from node opened in 27ms) and the whole boot waited with it.
 *
 * WHERE THE FAILURES CAME FROM. Not @trpc/client's reconnect loop — that backs
 * off 0, 2, 4, … 30s — but its `batchSend`, which calls `open()` for every
 * operation issued while the socket is down and so opens a fresh socket per
 * query, outside the backoff.
 *
 * WHAT THIS DOES. While a hub is in a failure streak (its last attempt never
 * opened), an attempt that comes OUTSIDE the reconnect schedule first asks a
 * cheap reachability probe that does not go through the renderer's WebSocket
 * stack (Electron: the main-process GET /health). Probe says up → the socket
 * opens right away, exactly as before (a recovered hub is still picked up by
 * the next query, not the next backoff tick). Probe says down → no socket is
 * created; the operation stays queued for the reconnect loop, which keeps its
 * own schedule and still tries the real socket (so a probe that is wrong — e.g.
 * a certificate only Chromium trusts — can delay a reconnect to the next
 * backoff tick, never prevent it).
 *
 * THE SCHEDULE WINS OVER A STALE "DOWN". trpc keeps one attempt in flight, and the
 * loop's own attempt JOINS a query's attempt that is still waiting on the probe. So
 * the probe's answer is read against the schedule as it is when the answer
 * arrives: once the loop's attempt is due, a "down" no longer defers. Otherwise a
 * slow probe that says down (main busy, timing out) took every scheduled attempt
 * with it while queries kept arriving, and the client never reconnected.
 *
 * A STUCK SOCKET GIVEN UP WHILE THE HUB ANSWERS (connectHandshake.ts →
 * `noteHubAnswered`): the next attempt is immediate — loop delay 0, no probe —
 * once. runtime.ts also wakes an already-sleeping retry loop; a new delay alone
 * cannot cancel its existing wait. The watchdog's doubling grace keeps these rare.
 *
 * A HARD-DEADLINE ABORT also expedites one replacement, without health evidence.
 * Its retry hint survives a query that the probe defers without granting a socket;
 * that query must not take the serialized loop's reserved replacement with it.
 *
 * Ordinary connects retain their behaviour: first connect, first reconnect after
 * a drop, scheduled attempts, and unprobed clients. Only a watchdog-aborted
 * handshake expedites its replacement, including in the fork and web shell.
 */

import type { ConnectTrace } from './connectTrace'
import { HUB_SOCKET_CLOSE } from './socketCloseCodes'

/** Resolves true when a socket to `wsUrl` is worth attempting now. */
export type HubConnectProbe = (wsUrl: string) => Promise<boolean>

let installedProbe: HubConnectProbe | null = null

/** Install (or clear with null) the process-wide probe. Read per attempt. */
export function setHubConnectProbe(probe: HubConnectProbe | null): void {
  installedProbe = probe
}

/** The process-wide probe, as installed now (the handshake watchdog asks it too). */
export function getHubConnectProbe(): HubConnectProbe | null {
  return installedProbe
}

/**
 * @trpc/client's default reconnect delay, reproduced so the pacer can know when
 * the loop's next attempt is due (the library does not export it).
 */
export function exponentialBackoff(attemptIndex: number): number {
  return attemptIndex === 0 ? 0 : Math.min(1000 * 2 ** attemptIndex, 30_000)
}

/**
 * The wait before the loop's attempt at `step`: full jitter, rand(0, the default
 * backoff). Many windows (and many apps against one hub) dropped by the same hub
 * restart then spread their reconnects instead of arriving in waves. Step 0 stays
 * 0: one blip after a stable socket recovers at once.
 */
export function jitteredBackoff(step: number, random: () => number): number {
  return Math.floor(random() * exponentialBackoff(step))
}

/**
 * A socket that opened but closed before this counts as a failed attempt, so a hub
 * that accepts sockets and drops them again is retried on a growing backoff instead
 * of at 0ms each time. The count clears once a socket stays up this long.
 */
export const STABLE_SOCKET_MS = 30_000

/**
 * Closes that say nothing about the hub: the app moved to a new socket or was done
 * (replaced, disposed), or a sleep killed the socket (wake check — the reconnect
 * right after a wake must stay immediate).
 */
const CLOSES_NOT_THE_HUBS_FAULT: ReadonlySet<number> = new Set([
  HUB_SOCKET_CLOSE.replaced.code,
  HUB_SOCKET_CLOSE.disposed.code,
  HUB_SOCKET_CLOSE.wake.code
])

/** An out-of-schedule attempt the probe declined — no socket was created. */
export class HubConnectDeferredError extends Error {
  constructor(url: string) {
    super(`Hub not reachable (${url}); waiting for the next reconnect attempt`)
    this.name = 'HubConnectDeferredError'
  }
}

/**
 * Slack for "is this the loop's scheduled attempt?". The loop calls `open()`
 * right after its timer fires; timers can fire a little early or late.
 */
const SCHEDULE_SLACK_MS = 50

export interface ConnectPacer {
  /** Pass as createWSClient `url`. */
  url: () => Promise<string>
  /** Pass as createWSClient `retryDelayMs`. */
  retryDelayMs: (attemptIndex: number) => number
  onOpen: () => void
  /**
   * Wire to both onClose (with the close code) and onError. A socket that opened
   * and closed within `STABLE_SOCKET_MS` counts as a failure, unless the close says
   * nothing about the hub (`CLOSES_NOT_THE_HUBS_FAULT`).
   */
  onCloseOrError: (code?: number) => void
  /**
   * The probe just said the hub is up while a socket sat in its handshake, and that
   * socket was given up (connectHandshake.ts). The retry should not wait: the loop's
   * next delay is 0 and the next attempt is not probed again.
   */
  noteHubAnswered: () => void
  /**
   * A handshake exhausted its hard deadline. Expedite one retry, without asserting
   * reachability or granting an off-schedule query permission to skip its probe.
   */
  noteHandshakeTimedOut: () => void
  /**
   * The host woke from sleep (or its network came back). A reconnect loop under way
   * restarts its schedule from the first step: its count measured an outage the
   * sleep may well have ended (a closed lid's dark wakes have no DNS), and a loop at
   * the 30s cap would otherwise sit out up to 30s after the network returned. The
   * runtime also wakes the loop's current wait. Nothing else changes while
   * connected; the count of short-lived sockets clears either way.
   */
  noteHostResumed: () => void
  /**
   * The host started this hub and says it serves (localHubUp.ts). The next attempt is
   * immediate and unprobed, and the sockets the restart cut short no longer count.
   * Nothing while connected.
   */
  noteHubUp: () => void
}

export function createConnectPacer(
  wsUrl: string,
  deps: {
    now?: () => number
    probe?: () => HubConnectProbe | null
    /** Where each attempt's decision is recorded (connectTrace.ts). */
    trace?: ConnectTrace
    /** [0, 1) for the backoff's jitter. */
    random?: () => number
  } = {}
): ConnectPacer {
  const now = deps.now ?? Date.now
  const random = deps.random ?? (() => Math.random())
  const trace = deps.trace
  const getProbe = deps.probe ?? (() => installedProbe)
  /** The last attempt ended without the socket ever opening. */
  let failing = false
  /** The current attempt's socket reached `open`. */
  let opened = false
  /** When the reconnect loop's next attempt is due. */
  let nextScheduledAt = 0
  /** A watchdog abort: next loop delay is 0, or consumed when url grants an attempt. */
  let retryNow = false
  /** `noteHubAnswered`: the next attempt skips the probe (consumed by `url`). */
  let hubAnswered = false
  /** Subtracted from the loop's attempt index: where its schedule (re)started. */
  let scheduleBase = 0
  /** `noteHostResumed`: the loop's next delay restarts the schedule. */
  let restartSchedule = false
  /** When the current socket opened; null once its close was judged. */
  let openedAt: number | null = null
  /** Sockets in a row that opened and closed again before `STABLE_SOCKET_MS`. */
  let shortLived = 0

  return {
    retryDelayMs: (attemptIndex) => {
      if (restartSchedule) {
        restartSchedule = false
        // Index 0 is a fresh loop, already on its first step. Otherwise this delay
        // follows the attempt made at the wake: it is the schedule's first wait.
        if (attemptIndex > 0) scheduleBase = attemptIndex - 1
      }
      const step = Math.max(0, attemptIndex - scheduleBase) + shortLived
      const delay = retryNow ? 0 : jitteredBackoff(step, random)
      retryNow = false
      nextScheduledAt = now() + delay
      return delay
    },
    url: async () => {
      const probe = getProbe()
      const skipProbe = hubAnswered
      hubAnswered = false
      const offSchedule = failing && now() < nextScheduledAt - SCHEDULE_SLACK_MS
      const attempt = trace?.begin(!offSchedule)
      if (probe && offSchedule && !skipProbe) {
        const asked = now()
        if (attempt) attempt.outcome = 'probing'
        const up = await probe(wsUrl).catch(() => false)
        if (attempt) {
          attempt.probe = { ms: now() - asked, up }
          attempt.outcome = 'connecting'
        }
        // Re-read the schedule: the loop's own attempt may have come due while the probe
        // was out. That attempt JOINS this one (trpc keeps one attempt in flight), so a
        // stale "down" here would cost the loop its unprobed attempt — and with queries
        // arriving faster than a slow probe answers, every one of them, for good.
        if (!up && now() < nextScheduledAt - SCHEDULE_SLACK_MS) {
          if (attempt) trace?.settle(attempt, 'deferred')
          throw new HubConnectDeferredError(wsUrl)
        }
      }
      // Only a granted attempt consumes urgency. A probe-deferred query created no
      // socket and must leave the loop's reserved replacement available.
      retryNow = false
      opened = false
      return wsUrl
    },
    onOpen: () => {
      opened = true
      openedAt = now()
      failing = false
      scheduleBase = 0
      restartSchedule = false
    },
    onCloseOrError: (code) => {
      if (!opened) failing = true
      if (openedAt === null) return
      const lived = now() - openedAt
      openedAt = null
      if (lived >= STABLE_SOCKET_MS) shortLived = 0
      else if (code === undefined || !CLOSES_NOT_THE_HUBS_FAULT.has(code)) shortLived++
    },
    noteHubAnswered: () => {
      retryNow = true
      hubAnswered = true
    },
    noteHandshakeTimedOut: () => {
      retryNow = true
    },
    noteHostResumed: () => {
      shortLived = 0
      if (opened) return
      restartSchedule = true
    },
    noteHubUp: () => {
      if (openedAt !== null) return
      shortLived = 0
      restartSchedule = true
      retryNow = true
      hubAnswered = true
    }
  }
}
