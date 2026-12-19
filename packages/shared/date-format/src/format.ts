/**
 * Every user-facing date and time, formatted with `Intl` in the user's region
 * (`./locale`): its date order, separators and 12/24-hour clock. Pure: no DOM, no
 * React, no Node.
 *
 * Month and weekday names come out in the locale's language (an explicit `sv-SE`
 * choice reads "tors 10 dec."). Sentence-like wording — relative times ("3 minutes
 * ago"), "Today", "until" — is UI text and stays English.
 */
import { getDateLocale } from './locale'

export type DateInput = Date | number | string

export interface LocaleOption {
  /** BCP 47; the app-wide locale (`setDateLocale`) by default. */
  locale?: string
}

const cache = new Map<string, Intl.DateTimeFormat>()

function formatter(locale: string | undefined, options: Intl.DateTimeFormatOptions) {
  const key = `${locale ?? ''}|${JSON.stringify(options)}`
  let f = cache.get(key)
  if (!f) {
    f = new Intl.DateTimeFormat(locale, options)
    cache.set(key, f)
  }
  return f
}

function toDate(input: DateInput): Date | null {
  const d = input instanceof Date ? input : new Date(input)
  return Number.isNaN(d.getTime()) ? null : d
}

function fmt(input: DateInput, options: Intl.DateTimeFormatOptions, opts?: LocaleOption): string {
  const d = toDate(input)
  if (!d) return ''
  return formatter(opts?.locale ?? getDateLocale(), options).format(d)
}

/** Whether `locale`'s region uses a 12-hour clock (en-US yes; en-SE, en-GB no). */
export function uses12HourClock(locale: string | undefined = getDateLocale()): boolean {
  const cycle = formatter(locale, { hour: 'numeric' }).resolvedOptions().hourCycle
  return cycle === 'h12' || cycle === 'h11'
}

/**
 * The hour and minute fields: 24-hour clocks keep the leading zero ("08:05"),
 * 12-hour ones drop it ("8:05 AM").
 */
function clockOptions(locale: string | undefined, seconds: boolean): Intl.DateTimeFormatOptions {
  return {
    hour: uses12HourClock(locale) ? 'numeric' : '2-digit',
    minute: '2-digit',
    ...(seconds ? { second: '2-digit' } : {})
  }
}

export interface TimeOptions extends LocaleOption {
  /** Add the seconds: "14:05:09". */
  seconds?: boolean
  /** `false` drops a 12-hour clock's AM/PM ("2:05"), for a column that shows it once. */
  period?: boolean
}

/** A time of day: "14:05" (en-SE, en-GB), "2:05 PM" (en-US); `seconds` adds ":09". */
export function formatTime(input: DateInput, opts?: TimeOptions): string {
  const locale = opts?.locale ?? getDateLocale()
  const options = clockOptions(locale, opts?.seconds === true)
  if (opts?.period !== false) return fmt(input, options, { locale })
  const d = toDate(input)
  if (!d) return ''
  return formatter(locale, options)
    .formatToParts(d)
    .filter((p) => p.type !== 'dayPeriod')
    .map((p) => p.value)
    .join('')
    .trim()
}

const DATE_STYLES = {
  /** 2026-12-10 (en-SE), 12/10/2026 (en-US), 10/12/2026 (en-GB). */
  numeric: { year: 'numeric', month: 'numeric', day: 'numeric' },
  /** 10 Dec 2026, Dec 10, 2026. */
  medium: { year: 'numeric', month: 'short', day: 'numeric' },
  /** 10 December 2026, December 10, 2026. */
  long: { year: 'numeric', month: 'long', day: 'numeric' }
} as const satisfies Record<string, Intl.DateTimeFormatOptions>

export type DateStyle = keyof typeof DATE_STYLES

/** A calendar day; `numeric` by default (what `toLocaleDateString()` gave). */
export function formatDate(input: DateInput, style: DateStyle = 'numeric', opts?: LocaleOption) {
  return fmt(input, DATE_STYLES[style], opts)
}

/** The month: "Dec" (`short`) or "December" (`long`). */
export function formatMonth(
  input: DateInput,
  style: 'short' | 'long' = 'short',
  opts?: LocaleOption
): string {
  return fmt(input, { month: style }, opts)
}

/** Month and day: "10 Dec" (en-SE, en-GB), "Dec 10" (en-US). */
export function formatMonthDay(input: DateInput, opts?: LocaleOption): string {
  return fmt(input, { month: 'short', day: 'numeric' }, opts)
}

/** The weekday: "Thu" (`short`) or "Thursday" (`long`). */
export function formatWeekday(
  input: DateInput,
  style: 'short' | 'long' = 'short',
  opts?: LocaleOption
): string {
  return fmt(input, { weekday: style }, opts)
}

/** Weekday, month and day: "Thu, 10 Dec" (en-SE), "Thu, Dec 10" (en-US). */
export function formatWeekdayDate(input: DateInput, opts?: LocaleOption): string {
  return fmt(input, { weekday: 'short', month: 'short', day: 'numeric' }, opts)
}

/**
 * Date and time in full, numeric date: "2026-12-10, 14:05:09" (en-SE),
 * "12/10/2026, 2:05:09 PM" (en-US) — what `toLocaleString()` gave. `seconds: false`
 * drops the seconds.
 */
export function formatDateTime(
  input: DateInput,
  opts?: LocaleOption & { seconds?: boolean }
): string {
  const locale = opts?.locale ?? getDateLocale()
  return fmt(
    input,
    { ...DATE_STYLES.numeric, ...clockOptions(locale, opts?.seconds !== false) },
    { locale }
  )
}

/**
 * Short month, day and time, the year only when it is not `now`'s: "10 Dec, 14:05"
 * (en-SE), "Dec 10, 2:05 PM" (en-US), "Dec 10, 2026, 2:05 PM" another year.
 */
export function formatShortDateTime(
  input: DateInput,
  now: DateInput = new Date(),
  opts?: LocaleOption
): string {
  const d = toDate(input)
  const n = toDate(now)
  if (!d) return ''
  const locale = opts?.locale ?? getDateLocale()
  const sameYear = n !== null && d.getFullYear() === n.getFullYear()
  return fmt(
    d,
    {
      ...(sameYear ? {} : { year: 'numeric' }),
      month: 'short',
      day: 'numeric',
      ...clockOptions(locale, false)
    },
    { locale }
  )
}

// Hermes on iOS supports DateTimeFormat but can lack RelativeTimeFormat.
// Relative wording stays English regardless of the user's region.
const relativeWords =
  typeof Intl.RelativeTimeFormat === 'function'
    ? new Intl.RelativeTimeFormat('en', { numeric: 'always' })
    : null

/** Unit, from how far it is used, its size (date-fns: 12 × 30-day months make a year). */
const RELATIVE_UNITS: [Intl.RelativeTimeFormatUnit, number, number][] = [
  ['year', 360 * 86_400_000, 365 * 86_400_000],
  ['month', 30 * 86_400_000, 30 * 86_400_000],
  ['day', 86_400_000, 86_400_000],
  ['hour', 3_600_000, 3_600_000],
  ['minute', 60_000, 60_000],
  ['second', 0, 1000]
]

/**
 * How far `input` is from `now`, in the largest whole unit, rounded: "3 minutes ago",
 * "in 2 hours", "1 day ago" (date-fns `formatDistanceToNowStrict` with a suffix).
 */
export function formatRelative(input: DateInput, now: DateInput = new Date()): string {
  const d = toDate(input)
  const n = toDate(now)
  if (!d || !n) return ''
  const diff = d.getTime() - n.getTime()
  const abs = Math.abs(diff)
  for (const [unit, from, size] of RELATIVE_UNITS) {
    // The largest unit reached, as date-fns: under 60 s → seconds, under 60 min → minutes, …
    if (abs >= from) {
      const value = Math.round(abs / size)
      if (relativeWords) return relativeWords.format(diff < 0 ? -value : value, unit)
      const duration = `${value.toLocaleString('en')} ${unit}${value === 1 ? '' : 's'}`
      return diff < 0 ? `${duration} ago` : `in ${duration}`
    }
  }
  return ''
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** The local calendar day as `yyyy-MM-dd`: data (a due date's value), not display. */
export function toLocalIsoDate(input: DateInput): string {
  const d = toDate(input)
  if (!d) return ''
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
