import { useEffect, useState } from 'react'
import { REST_HEARTBEAT_MS, type RestSettings } from '@slayzone/rest'
import type { RestStateAt } from '@slayzone/rest/server'
import { getClientHost, useSubscription } from '@slayzone/transport/client'
import { getTrpcClient, useTRPC } from '../trpc'
import { RestLogger, type RestLogApi } from './restLogger'

/** How often the computer's idle time is read. */
const IDLE_POLL_MS = 15_000

const restLog = (): RestLogApi => {
  const log = () => getTrpcClient().rest.log
  const quiet = (p: Promise<unknown>): void => void p.catch(() => undefined)
  return {
    open: (entry) => quiet(log().open.mutate(entry)),
    close: (id, end) => quiet(log().close.mutate({ id, end })),
    touch: (ids, at) => quiet(log().touch.mutate({ ids, at }))
  }
}

/**
 * Logs this device's rest to the hub (`RestLogger`): slaying while SuperSlay is open,
 * away while the computer is idle (desktop; other shells cannot tell). With the rhythm
 * Off nothing is logged. Mounted once, with SuperSlay's host.
 */
export function useRestLog({ open, rest }: { open: boolean; rest: RestSettings }): void {
  const [logger] = useState(
    () =>
      new RestLogger({ api: restLog(), now: () => Date.now(), newId: () => crypto.randomUUID() })
  )
  const on = rest.rhythm !== 'off'
  const awayAfter = rest.smart.awayAfterMinutes

  useEffect(() => logger.setSlaying(on && open), [logger, on, open])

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
}

/** The user's IANA time zone: break hours go by their clock. */
const timeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

/**
 * Where the user's rest stands, as the hub computes and pushes it (`rest.onState`);
 * null until the first one arrives.
 */
export function useRestState(enabled = true): RestStateAt | null {
  const trpc = useTRPC()
  const [state, setState] = useState<RestStateAt | null>(null)
  useSubscription(
    trpc.rest.onState.subscriptionOptions({ timeZone: timeZone() }, { enabled, onData: setState })
  )
  return state
}
