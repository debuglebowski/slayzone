/**
 * What each computer last said about its warm pool, for the hub's warm-agent pool
 * (terminal `warm-process-manager`): how many warm agents it allows and how many are
 * in use, across every hub it serves. Read from its health heartbeat.
 *
 * A change of size, use or warm count is announced (`onChange`): a refusal the
 * computer gave may no longer stand, or a slot may have freed. The warm count is in
 * the comparison for computers from before the pool report, whose only sign of a
 * freed slot it is.
 *
 * @module hub/warm-pool-reports
 */

import type { ComputerHealth } from '@slayzone/computer-transport/shared'

export interface WarmPoolCapacity {
  /** `null` = no bound (an unmanaged computer). */
  size: number | null
  used: number
}

export interface WarmPoolReports {
  /** A heartbeat's report: kept, and announced when its pool facts changed. */
  record(computerId: string, health: ComputerHealth): void
  /** A report saved before this hub started: kept unless a live one already came. */
  seed(computerId: string, health: ComputerHealth): void
  /** The computer's pool, or `undefined` when it never reported one (too old, or unheard). */
  capacity(computerId: string): WarmPoolCapacity | undefined
}

interface Entry {
  capacity: WarmPoolCapacity | undefined
  key: string
  live: boolean
}

function entryOf(health: ComputerHealth, live: boolean): Entry {
  const capacity =
    health.warmPoolSize === undefined
      ? undefined
      : { size: health.warmPoolSize, used: health.warmPoolUsed ?? 0 }
  return {
    capacity,
    key: `${String(health.warmPoolSize)}|${String(health.warmPoolUsed)}|${health.warm}`,
    live
  }
}

export function createWarmPoolReports(opts: {
  onChange: (computerId: string) => void
}): WarmPoolReports {
  const entries = new Map<string, Entry>()
  return {
    record(computerId, health) {
      const next = entryOf(health, true)
      const prev = entries.get(computerId)
      entries.set(computerId, next)
      if (prev?.key !== next.key) opts.onChange(computerId)
    },
    seed(computerId, health) {
      if (entries.get(computerId)?.live) return
      entries.set(computerId, entryOf(health, false))
    },
    capacity: (computerId) => entries.get(computerId)?.capacity
  }
}
