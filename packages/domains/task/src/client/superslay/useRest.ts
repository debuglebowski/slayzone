import { useEffect, useState } from 'react'
import {
  REST_HEARTBEAT_MS,
  REST_LATER_MS,
  type DueBreak,
  type DueReason,
  type PickedBreak,
  type RestSettings,
  type RestState
} from '@slayzone/rest'
import type { RestStateAt } from '@slayzone/rest/server'
import { getClientHost, useHubHasFeature, useSubscription } from '@slayzone/transport/client'
import { useStableCallback } from '@slayzone/ui'
import { getTrpcClient, useTRPC } from '../trpc'
import { RestLogger, type RestLogApi } from './restLogger'

/** How often the computer's idle time is read. */
const IDLE_POLL_MS = 15_000

/** The break being taken on this device. */
export interface RestBreakOn {
  /** The break; null: a plain timer. */
  pick: PickedBreak | null
  minutes: number
  reason: DueReason | null
  startedAt: number
}

/** SuperSlay's rest, as its views use it. */
export interface RestControls {
  settings: RestSettings
  /**
   * The latest state the hub pushed, and when it computed it; null until the first. With
   * the rhythm Off it still holds the calendar (`now`, `next`, `warn`).
   */
  state: RestState | null
  stateAt: number | null
  /** A break due to show now: not held, none being taken, nothing written since unseen. */
  due: DueBreak | null
  onBreak: RestBreakOn | null
  startBreak: (pick: PickedBreak | null, due: DueBreak | null) => void
  endBreak: () => void
  /** Put the due break off for `REST_LATER_MS`. */
  later: (due: DueBreak, pick: PickedBreak | null) => void
}

/** The user's IANA time zone: break hours go by their clock. */
const timeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

/**
 * Logs this device's rest to the hub (`RestLogger`): slaying while SuperSlay is open,
 * breaks taken and put off, away while the computer is idle (desktop; other shells cannot
 * tell). With the rhythm Off nothing is logged. Reads the state the hub pushes
 * (`rest.onState`) while SuperSlay is open, whatever the rhythm (its calendar part). Mounted once, with SuperSlay's host.
 */
export function useRest({ open, rest }: { open: boolean; rest: RestSettings }): RestControls {
  const trpc = useTRPC()
  // A hub older than `rest.*` keeps no rest log and pushes no state: with it, rest is off
  // (nothing logged, nothing subscribed — `pnpm check:api-compat`).
  const hubHasRest = useHubHasFeature('rest') === true
  const on = rest.rhythm !== 'off' && hubHasRest
  // Writes not yet landed, and when the last one landed: a break shows again only from a
  // state the hub computed after them (else Back would show the break it just ended).
  const [written, setWritten] = useState({ pending: 0, at: 0 })
  const [logger] = useState(() => {
    const log = () => getTrpcClient().rest.log
    const track = (p: Promise<{ at: number }>): void => {
      setWritten((w) => ({ ...w, pending: w.pending + 1 }))
      void p
        .then(
          (r) => r.at,
          () => 0
        )
        .then((at) => {
          setWritten((w) => ({ pending: w.pending - 1, at: Math.max(w.at, at) }))
        })
    }
    const api: RestLogApi = {
      open: (entry) => track(log().open.mutate(entry)),
      close: (id, end) => track(log().close.mutate({ id, end })),
      touch: (ids, at) =>
        void log()
          .touch.mutate({ ids, at })
          .catch(() => undefined)
    }
    return new RestLogger({ api, now: () => Date.now(), newId: () => crypto.randomUUID() })
  })
  const [onBreak, setOnBreak] = useState<RestBreakOn | null>(null)
  const [pushed, setPushed] = useState<RestStateAt | null>(null)
  useSubscription(
    trpc.rest.onState.subscriptionOptions(
      { timeZone: timeZone() },
      // With the rhythm Off too: the state still says what the calendar holds (the
      // header's next event, the meeting warning), and watching it keeps that fetched.
      { enabled: open && hubHasRest, onData: setPushed }
    )
  )

  const awayAfter = rest.smart.awayAfterMinutes
  useEffect(() => logger.setSlaying(on && open), [logger, on, open])
  // Leaving SuperSlay (or rest switched Off) ends a break: nothing shows it any more.
  const active = open && on
  if (!active && onBreak) setOnBreak(null)
  useEffect(() => {
    if (!active) logger.endBreak()
  }, [logger, active])

  useEffect(() => {
    if (!on) return
    // Must fire while hidden: the window being hidden is no break, and the hub ends an
    // entry it stops hearing from.
    // eslint-disable-next-line no-restricted-syntax
    const beat = setInterval(() => logger.beat(), REST_HEARTBEAT_MS)
    const readIdle = (): void => {
      getClientHost()
        .call('idle.seconds')
        .then((s) => logger.idle(s, awayAfter))
        .catch(() => undefined)
    }
    readIdle()
    // Must fire while hidden: being away is when the window is likely hidden.
    // eslint-disable-next-line no-restricted-syntax
    const idle = setInterval(readIdle, IDLE_POLL_MS)
    return () => {
      clearInterval(beat)
      clearInterval(idle)
      logger.stop()
    }
  }, [logger, on, awayAfter])

  const startBreak = useStableCallback((pick: PickedBreak | null, due: DueBreak | null): void => {
    if (logger.onBreak) return
    const reason = due?.reason ?? null
    logger.startBreak({ breakId: pick?.break.id ?? null, reason })
    setOnBreak({
      pick,
      minutes: pick?.minutes ?? Math.max(1, Math.round(due?.budget.targetMinutes ?? 5)),
      reason,
      startedAt: Date.now()
    })
  })
  const endBreak = useStableCallback((): void => {
    logger.endBreak()
    setOnBreak(null)
  })
  const later = useStableCallback((due: DueBreak, pick: PickedBreak | null): void => {
    logger.later({
      until: Date.now() + REST_LATER_MS,
      breakId: pick?.break.id ?? null,
      reason: due.reason
    })
  })

  const state = hubHasRest ? (pushed?.state ?? null) : null
  const fresh = !!pushed && written.pending === 0 && pushed.at >= written.at
  // Rhythm Off: no break, even from a state pushed before the switch.
  const due = on && state?.due && !state.due.held && !onBreak && fresh ? state.due : null
  return {
    settings: rest,
    state,
    stateAt: pushed?.at ?? null,
    due,
    onBreak,
    startBreak,
    endBreak,
    later
  }
}
