import { getDateLocale } from '@slayzone/date-format'
import * as chrono from 'chrono-node'
import {
  addDays,
  addHours,
  addMinutes,
  addMonths,
  addYears,
  getDaysInMonth,
  isAfter,
  isWeekend,
  lastDayOfMonth,
  nextMonday,
  nextSaturday,
  setHours,
  startOfDay,
  startOfMinute,
  startOfMonth,
  startOfYear,
  subDays
} from 'date-fns'
import { HOLIDAY_PATTERN, holidayDay } from './snooze-text-holidays'
import { normalizeSnoozeText } from './snooze-text-normalize'
import { DAY_WORD_PATTERN, MONTH_PATTERN } from './snooze-text-words'
import { LATER_TODAY_HOUR, SNOOZE_WORKDAY, type SnoozeWorkday } from './snooze-time'

export { looselyIncludes } from './snooze-text-typos'

/**
 * Typed snooze times, English and Swedish, with typos and shorthand: "in 20 min", "2h",
 * "om en timme", "14", "kl 9", "2pm", "tomorrow morning", "ikväll", "efter lunch",
 * "fri", "på fredag", "on thursday 10", "dec 20", "20/12", "the 3rd", "next week",
 * "EOD", "end of week", "after christmas", "in january".
 *
 * chrono-node reads dates and times; around it, `normalizeSnoozeText` makes the text
 * plain English and the rules here say what a snooze means by vague words: a day alone
 * wakes at the workday start, "morning"/"afternoon"/"evening" take the workday's hours,
 * "next week" is Monday, "end of day" the workday end, and a clock time from 1 to 6 with
 * no am/pm is the afternoon one.
 */

export interface SnoozeParseOptions {
  /**
   * Whose date order "3/1" follows (day first in sv, en-GB, en-SE): BCP 47; the app-wide
   * formatting locale (`@slayzone/date-format`) by default, else the runtime's.
   */
  locale?: string
  /** The hours vague times mean; `SNOOZE_WORKDAY` by default. */
  workday?: Partial<SnoozeWorkday>
}

interface Context {
  now: Date
  workday: SnoozeWorkday
  parser: chrono.Chrono
}

/** A part of a day typed with a time or a day ("tomorrow morning", "tonight at 9"). */
interface DayPart {
  hour: number
  /** A clock time with it is before noon ("at 9 in the morning") or after ("tonight 11"). */
  meridiem?: 'am' | 'pm'
  /** Past its hour with no day typed: the next workday's, not tomorrow's ("EOD"). */
  workdaysOnly?: boolean
}

const MONTH_NAMES = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december'
]
const monthIndex = (name: string): number =>
  MONTH_NAMES.findIndex((m) => m.startsWith(name.slice(0, 3)))

/** Units a typed length is made of; "d", "w", "mo" alone keep a day's wake hour. */
const DURATION_UNIT: [RegExp, 'minute' | 'hour' | 'day' | 'week' | 'month' | 'year'][] = [
  [/^(?:minutes?|mins?|m)$/, 'minute'],
  [/^(?:hours?|hrs?|h)$/, 'hour'],
  [/^(?:days?|d)$/, 'day'],
  [/^(?:weeks?|wks?|w)$/, 'week'],
  [/^(?:months?|mos?)$/, 'month'],
  [/^(?:years?|yrs?|y)$/, 'year']
]
const DURATION_PART =
  /(\d+(?:\.\d+)?)\s*(minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|wks?|w|months?|mos?|years?|yrs?|y)(?![a-z])\s*(?:and\s+)?/y

/** Whether `locale` writes a date day first ("3/1" is January 3). */
function prefersDayFirst(locale: string | undefined): boolean {
  try {
    const parts = new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'numeric'
    }).formatToParts(new Date(2000, 10, 22))
    return parts.findIndex((p) => p.type === 'day') < parts.findIndex((p) => p.type === 'month')
  } catch {
    return false
  }
}

const atHour = (day: Date, hour: number, minute = 0): Date =>
  addMinutes(setHours(startOfDay(day), hour), minute)

/** The first moment from the given years' candidates that is still ahead. */
function firstAhead(now: Date, candidate: (year: number) => Date | null): Date | null {
  for (let year = now.getFullYear() - 1; year <= now.getFullYear() + 2; year++) {
    const at = candidate(year)
    if (at && isAfter(at, now)) return at
  }
  return null
}

/** The last weekday of `month`'s month. */
function lastWorkdayOf(month: Date): Date {
  let day = lastDayOfMonth(month)
  while (isWeekend(day)) day = subDays(day, 1)
  return day
}

/** "2h30", "1.5h", "in 20 min", "+3d", "2 weeks": a length of time from now. */
function parseDuration(s: string, { now, workday }: Context): Date | null {
  const body = s.replace(/^(?:in|\+)\s*/, '')
  if (!body) return null
  const total = { minute: 0, hour: 0, day: 0, week: 0, month: 0, year: 0 }
  let index = 0
  let last: keyof typeof total | null = null
  DURATION_PART.lastIndex = 0
  for (let m = DURATION_PART.exec(body); m; m = DURATION_PART.exec(body)) {
    const unit = DURATION_UNIT.find(([re]) => re.test(m[2]))?.[1]
    if (!unit) return null
    total[unit] += Number(m[1])
    last = unit
    index = DURATION_PART.lastIndex
  }
  if (!last) return null
  // "1h30": minutes after hours.
  const rest = body.slice(index).trim()
  if (rest) {
    if (last !== 'hour' || !/^\d{1,2}$/.test(rest)) return null
    total.minute += Number(rest)
  }
  const months = total.month + 12 * total.year
  const whole = (n: number) => Number.isInteger(n)
  if (!total.minute && !total.hour && whole(total.day) && whole(total.week) && whole(months))
    return atHour(addMonths(addDays(now, total.day + 7 * total.week), months), workday.start)
  const days = total.day + 7 * total.week
  const minutes = total.minute + 60 * total.hour + Math.round((days % 1) * 24 * 60)
  return addMinutes(addMonths(addDays(startOfMinute(now), Math.floor(days)), months), minutes)
}

/** Whole-text periods: "next week", "this weekend", "eom", "end of january", "after easter". */
function parsePeriod(s: string, { now, workday }: Context): Date | null {
  const wake = (day: Date) => atHour(day, workday.start)
  if (s === 'next week') return wake(nextMonday(now))
  if (s === 'week after next') return wake(addDays(nextMonday(now), 7))
  if (s === 'next month') return wake(startOfMonth(addMonths(now, 1)))
  if (s === 'next year') return wake(startOfYear(addYears(now, 1)))
  if (/^(?:this |the )?weekend$/.test(s)) return wake(nextSaturday(now))
  if (s === 'next weekend') return wake(addDays(nextSaturday(now), 7))
  if (s === 'eom')
    return [0, 1]
      .map((n) => atHour(lastWorkdayOf(addMonths(now, n)), workday.end))
      .find((at) => isAfter(at, now)) as Date
  if (s === 'eoy')
    return firstAhead(now, (year) => atHour(lastWorkdayOf(new Date(year, 11, 1)), workday.end))
  if (s === 'end of next month') return atHour(lastWorkdayOf(addMonths(now, 1)), workday.end)
  // Like the "later today" preset; past it, the evening's hours while they last.
  if (s === 'later today')
    return (
      [LATER_TODAY_HOUR, workday.evening, workday.night]
        .map((hour) => atHour(now, hour))
        .find((at) => isAfter(at, addHours(now, 1))) ?? null
    )
  const endOf = new RegExp(`^end of (${MONTH_PATTERN})$`).exec(s)
  if (endOf) {
    const month = monthIndex(endOf[1])
    return firstAhead(now, (year) => atHour(lastWorkdayOf(new Date(year, month, 1)), workday.end))
  }
  const holiday = new RegExp(`^(after |before )?(?:the )?(${HOLIDAY_PATTERN})$`).exec(s)
  if (holiday) {
    const relation = (holiday[1]?.trim() ?? 'on') as 'on' | 'after' | 'before'
    return firstAhead(now, (year) => {
      const day = holidayDay(holiday[2], relation, year)
      return day && wake(day)
    })
  }
  return null
}

/** "the 3rd", "den 15": the next month that has that day, written out for chrono. */
function spellDayOfMonth(s: string, now: Date): string | null | undefined {
  if (new RegExp(`\\b(?:${MONTH_PATTERN})\\b`).test(s)) return undefined
  const ordinal =
    /(?:^|\b)(?:on )?(?:the )?(\d{1,2})(?:st|nd|rd|th)\b/.exec(s) ??
    /(?:^|\b)(?:on )?the (\d{1,2})(?![\d:./])\b/.exec(s)
  if (!ordinal) return undefined
  const date = Number(ordinal[1])
  if (date < 1 || date > 31) return null
  let month = startOfMonth(date > now.getDate() ? now : addMonths(now, 1))
  while (getDaysInMonth(month) < date) month = addMonths(month, 1)
  const spelled = `${MONTH_NAMES[month.getMonth()]} ${date} ${month.getFullYear()}`
  return s.replace(ordinal[0], ` ${spelled} `)
}

/**
 * Dates and times with dots: "24.12.2026", "24.12", "11.1" (day, then month), and the
 * clock "15.30" (two digits after the dot that make a time are one).
 */
function readDots(s: string): string {
  return s
    .replace(
      /\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/g,
      (_, d, m, y) => `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`
    )
    .replace(
      /\b(\d{1,2})\.(\d{1,2})\b(?!\s*(?:minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|w)\b)/g,
      (all, a, b) => {
        const [x, y] = [Number(a), Number(b)]
        if (b.length === 2 && x <= 23 && y <= 59) return `${a}:${b}`
        if (x >= 1 && x <= 31 && y >= 1 && y <= 12) return `${x} ${MONTH_NAMES[y - 1]}`
        return all
      }
    )
}

/**
 * "jan 11" → "11 jan": the number after a month is its day. Where dates are written day
 * first, chrono (en.GB) reads "jan 11" as January 2011 and "dec 15" as December 2015.
 * A year typed after it stays ("jan 11 2027" → "11 jan 2027"); a month that already has
 * its day before it keeps what follows ("11 jan 9": 09:00).
 */
function dayBeforeMonth(s: string): string {
  return s.replace(
    new RegExp(`(?<!\\d )\\b(${MONTH_PATTERN}) (\\d{1,2})(?:st|nd|rd|th)?\\b(?![:.]\\d)`, 'g'),
    (all, month: string, day: string) =>
      Number(day) >= 1 && Number(day) <= 31 ? `${day} ${month}` : all
  )
}

/** The part of a day in `s`, and `s` without it ("tonight at 9" → "today at 9", evening). */
function takeDayPart(s: string, workday: SnoozeWorkday): [string, DayPart | null] {
  const after = workday.lunch + 1
  const parts: [RegExp, DayPart, boolean][] = [
    [/\beod\b/, { hour: workday.end, meridiem: 'pm', workdaysOnly: true }, false],
    [/\bafter lunch\b/, { hour: after, meridiem: 'pm' }, false],
    [/\bbefore lunch\b/, { hour: workday.lunch - 1 }, false],
    [/\b(?:at )?lunch\b/, { hour: workday.lunch }, false],
    [/\btonight\b/, { hour: workday.evening, meridiem: 'pm' }, true],
    [/\b(this |in the )?morning\b/, { hour: workday.start, meridiem: 'am' }, false],
    [/\b(this |in the )?afternoon\b/, { hour: after, meridiem: 'pm' }, false],
    [/\b(this |in the )?evening\b/, { hour: workday.evening, meridiem: 'pm' }, false],
    [/\b(this |in the |at )?night\b/, { hour: workday.night, meridiem: 'pm' }, false]
  ]
  for (const [pattern, part, today] of parts) {
    const m = pattern.exec(s)
    if (!m) continue
    const isToday = today || m[1]?.trim() === 'this'
    return [
      s
        .replace(m[0], isToday ? ' today ' : ' ')
        .replace(/\s+/g, ' ')
        .trim(),
      part
    ]
  }
  return [s, null]
}

/** A clock hour as meant: 1–6 with no am/pm is the afternoon's; a part says which. */
function meantHour(hour: number, meridiemTyped: boolean, part: DayPart | null): number {
  if (meridiemTyped || hour > 12) return hour
  if (part?.meridiem === 'pm') return hour < 12 ? hour + 12 : hour
  if (part?.meridiem === 'am') return hour === 12 ? 0 : hour
  return hour >= 1 && hour <= 6 ? hour + 12 : hour
}

/** A time with no day: today's when still ahead, else tomorrow's. */
function nextAt(now: Date, hour: number, minute: number): Date {
  const today = atHour(now, hour, minute)
  return isAfter(today, now) ? today : addDays(today, 1)
}

/** Days, times, dates and their mixes, read by chrono under the snooze rules. */
function parseMoment(input: string, ctx: Context): Date | null {
  const { now, workday } = ctx
  const spelled = spellDayOfMonth(input, now)
  if (spelled === null) return null
  let s = dayBeforeMonth(readDots(spelled ?? input))
  // A month alone ("jan") is its first day; chrono wants "in jan".
  s = s.replace(new RegExp(`^(${MONTH_PATTERN})$`), 'in $1')
  // "den 20 december": chrono reads the date without "the".
  s = s.replace(/\bthe (?=\d)/g, '')

  const [rest, part] = takeDayPart(s, workday)
  // "fri 9", "today 15", "11 jan 9": a bare number after a day or a date is a time;
  // "mon 11 jan" is a date ("mon" only names its weekday).
  s = rest
    // "9 tomorrow", "3 fri": the time first ("3 mon" is months).
    .replace(
      new RegExp(`^(?:at )?(\\d{1,2}(?::\\d{2})?) (?:on )?(?!mon$)(${DAY_WORD_PATTERN})$`),
      '$2 at $1'
    )
    // "in 2 days 9", "friday next week 9".
    .replace(/\b(\d+ (?:days?|weeks?|months?)|next week) (\d{1,2}(?::\d{2})?)$/, '$1 at $2')
    .replace(
      new RegExp(
        `\\b(${DAY_WORD_PATTERN})\\s+(\\d{1,2})(?![\\d:./])(?!\\s*(?:am|pm|st|nd|rd|th|h|m|d|w|${MONTH_PATTERN})\\b)`,
        'g'
      ),
      '$1 at $2'
    )
    .replace(
      new RegExp(
        `\\b(\\d{1,2} (?:${MONTH_PATTERN}))\\s+(\\d{1,2})(?![\\d:./])(?!\\s*(?:am|pm|h|m|d|w)\\b)`,
        'g'
      ),
      (all, date: string, hour: string) => (Number(hour) <= 23 ? `${date} at ${hour}` : all)
    )
    .replace(/^(?:at|on|in)\s*$/, '')
    .trim()

  // Nothing but a part of a day ("tonight", "eod", "after lunch"): today's, else the next.
  if (!s && part) {
    const today = atHour(now, part.hour)
    if (isAfter(today, now)) return today
    let next = addDays(today, 1)
    while (part.workdaysOnly && isWeekend(next)) next = addDays(next, 1)
    return next
  }
  // A bare clock time: "14", "at 9", "2:30".
  const clock = /^(?:at )?(\d{1,2})(?::(\d{2}))?$/.exec(s)
  if (clock) {
    const [hour, minute] = [Number(clock[1]), Number(clock[2] ?? 0)]
    if (hour > 23 || minute > 59) return null
    return nextAt(now, meantHour(hour, false, part), minute)
  }

  const [result] = ctx.parser.parse(s, now, { forwardDate: true })
  if (!result) return null
  const { start } = result
  let date = startOfMinute(start.date())
  // "in 3 hours" counts from now, to the minute; seconds away is no snooze at all.
  if (/\b(?:minutes?|mins?|hours?|hrs?|secs?|seconds?)\b/.test(s))
    return isAfter(date, now) ? date : null
  const dayTyped = start.isCertain('day') || start.isCertain('weekday')
  if (start.isCertain('hour')) {
    const hour = meantHour(start.get('hour') ?? 0, start.isCertain('meridiem'), part)
    if (!dayTyped && !start.isCertain('month')) return nextAt(now, hour, start.get('minute') ?? 0)
    date = setHours(date, hour)
  } else {
    // A day alone wakes at the workday start; with a part, at the part's hour.
    date = atHour(date, part?.hour ?? workday.start)
  }
  if (isAfter(date, now) || start.isCertain('day')) return date
  // Already gone, with no date named: today's weekday ("wednesday" on a Wednesday past
  // 08:00) is next week's.
  if (start.isCertain('weekday')) return addDays(date, 7)
  return date
}

/** Text already made plain (`normalizeSnoozeText`). */
function parsePlain(s: string, ctx: Context): Date | null {
  // "a week from friday": Friday, and a week.
  const weekFrom = /^(?:in )?(?:(?:a|1|the) )?week from (?!now\b)(.+)$/.exec(s)
  if (weekFrom) {
    const day = parsePlain(weekFrom[1], ctx)
    return day && addDays(day, 7)
  }
  return parseDuration(s, ctx) ?? parsePeriod(s, ctx) ?? parseMoment(s, ctx)
}

/**
 * The moment a typed snooze means, from `now`; null when the text names no time. A time
 * in the past comes back as is (a date already gone, "yesterday"): the caller refuses
 * it, saying why. The Snooze dialog and Blocked's "at the latest" both read with this.
 */
export function parseSnoozeText(
  text: string,
  now: Date,
  options: SnoozeParseOptions = {}
): Date | null {
  const s = normalizeSnoozeText(text)
  if (!s) return null
  const ctx: Context = {
    now,
    workday: { ...SNOOZE_WORKDAY, ...options.workday },
    parser: prefersDayFirst(options.locale ?? getDateLocale()) ? chrono.en.GB : chrono.en.casual
  }
  return parsePlain(s, ctx)
}
