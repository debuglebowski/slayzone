import { parseRestSettings, restFromLegacySession } from './parse'
import { restState, type DueReason, type RestState } from './rest-state'
import { MIN } from './timeline'
import type { ClassifiedEvent, RestInterval, RestSettings } from './types'

/**
 * The per-user setting rest settings live in: SuperSlay's (`@slayzone/tabs-state`
 * `SuperSlaySettings.rest`), so one write saves both.
 */
export const REST_SETTING_KEY = 'superslay'

/** The rest settings inside SuperSlay's stored setting (already parsed JSON). */
export function restFromSettingValue(value: Record<string, unknown>): RestSettings {
  // Saved before rhythms: the session length as one.
  return 'rest' in value
    ? parseRestSettings(value.rest)
    : restFromLegacySession(value.sessionMinutes)
}

/** The rest settings from SuperSlay's stored setting (raw JSON); nothing usable: the defaults. */
export function restFromSuperSlaySetting(raw: string | null | undefined): RestSettings {
  let value: unknown = null
  try {
    value = raw ? JSON.parse(raw) : null
  } catch {
    value = null
  }
  return restFromSettingValue(
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {}
  )
}

// ── The log ─────────────────────────────────────────────────────────────────────

/**
 * What the hub logs per user: `slaying` (SuperSlay open), `break` (one taken), `away`
 * (the computer idle, desktop only), `skipped` (a due break put off: `end` is until when).
 */
export type RestLogKind = 'slaying' | 'break' | 'away' | 'skipped'

export const REST_LOG_KINDS: readonly RestLogKind[] = ['slaying', 'break', 'away', 'skipped']

export interface RestLogEntry {
  id: string
  kind: RestLogKind
  start: number
  /** null: still going, as of `seenAt`. */
  end: number | null
  /** The last heartbeat of an entry still going. */
  seenAt: number
  breakId: string | null
  /** A break or a skip: why it was due. */
  reason: DueReason | null
}

/** How often a client says an entry still goes on. */
export const REST_HEARTBEAT_MS = MIN
/** No heartbeat this long: the client is gone, the entry ended when it was last seen. */
export const REST_STALE_MS = 3 * MIN
/** “Later” on a due break: it comes back after this long. */
export const REST_LATER_MS = 10 * MIN
/** How far back the meter reads the log: rest a day ago no longer counts. */
export const REST_LOOKBACK_MS = 24 * 60 * MIN

/** The log as the model reads it: skips left out, an entry no longer heard from ended. */
export function intervalsOf(entries: readonly RestLogEntry[], now: number): RestInterval[] {
  return entries.flatMap((e): RestInterval[] =>
    e.kind === 'skipped'
      ? []
      : [
          {
            kind: e.kind,
            start: e.start,
            end: e.end ?? (now - e.seenAt > REST_STALE_MS ? e.seenAt : null),
            breakId: e.breakId
          }
        ]
  )
}

/** Until when a break was put off ("Later"); null: it was not. */
export function laterUntilOf(entries: readonly RestLogEntry[], now: number): number | null {
  let until: number | null = null
  for (const e of entries)
    if (e.kind === 'skipped' && e.end !== null && e.end > now && (until === null || e.end > until))
      until = e.end
  return until
}

export interface RestStats {
  /** Breaks taken, and how many minutes. */
  taken: number
  restMinutes: number
  /** Due breaks put off. */
  skipped: number
}

/** Breaks taken and put off that started in [from, to). */
export function restStats(entries: readonly RestLogEntry[], from: number, to: number): RestStats {
  const stats: RestStats = { taken: 0, restMinutes: 0, skipped: 0 }
  for (const e of entries) {
    if (e.start < from || e.start >= to) continue
    if (e.kind === 'skipped') stats.skipped++
    if (e.kind === 'break') {
      stats.taken++
      stats.restMinutes += ((e.end ?? e.seenAt) - e.start) / MIN
    }
  }
  return stats
}

/** Minutes after midnight at `now` in `timeZone` (IANA); an unknown zone: UTC. */
export function localMinuteAt(now: number, timeZone: string): number {
  let parts: Intl.DateTimeFormatPart[]
  try {
    parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(now)
  } catch {
    const d = new Date(now)
    return d.getUTCHours() * 60 + d.getUTCMinutes()
  }
  const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? 0)
  return (get('hour') % 24) * 60 + get('minute')
}

export interface ComputeRestInput {
  settings: RestSettings
  entries: readonly RestLogEntry[]
  events: readonly ClassifiedEvent[]
  now: number
  timeZone: string
}

/** Where the user's rest stands now, from their log: what the hub pushes. */
export function computeRestState(input: ComputeRestInput): RestState {
  return restState({
    settings: input.settings,
    intervals: intervalsOf(input.entries, input.now),
    events: input.events,
    now: input.now,
    localMinute: localMinuteAt(input.now, input.timeZone),
    laterUntil: laterUntilOf(input.entries, input.now)
  })
}
