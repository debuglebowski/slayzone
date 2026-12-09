import * as chrono from 'chrono-node'
import { addDays, isAfter, nextMonday, startOfMinute } from 'date-fns'
import { snoozeWakeOn } from './snooze-time'

/** `3h`, `45m`, `2d`, `1w`: how far ahead, in a unit. */
const SHORTHAND = /^(\d+)\s*(m|min|h|d|w)$/i
const SHORTHAND_UNIT: Record<string, string> = {
  m: 'minutes',
  min: 'minutes',
  h: 'hours',
  d: 'days',
  w: 'weeks'
}

/**
 * The moment a typed snooze ("tue 3pm", "in 2 days", "3h", "fri 15.30") means, from
 * `now`; null when the text names no time. A day without a time wakes at the snooze
 * wake hour (08:00), like the presets; a weekday or a bare time is the next one ahead.
 * A time in the past comes back as is: the caller refuses it, saying why.
 */
export function parseSnoozeText(text: string, now: Date): Date | null {
  let input = text.trim().toLowerCase()
  if (!input) return null

  const short = SHORTHAND.exec(input)
  if (short) input = `in ${short[1]} ${SHORTHAND_UNIT[short[2].toLowerCase()]}`
  // "next week" is a day of the week (Monday) to a reader, not today plus seven.
  if (input === 'next week') return snoozeWakeOn(nextMonday(now))
  // 24-hour times written with a dot, as in much of Europe: 15.30 → 15:30.
  input = input.replace(/\b(\d{1,2})\.(\d{2})\b/g, '$1:$2')

  const [result] = chrono.parse(input, now, { forwardDate: true })
  if (!result) return null
  const { start } = result
  const date = startOfMinute(start.date())
  // "in 3 hours" counts from now, to the minute.
  if (/\b(minutes?|mins?|hours?|hrs?)\b/.test(input)) return date
  // A day alone ("friday", "in 2 days") wakes at the wake hour.
  const wake = start.isCertain('hour') ? date : snoozeWakeOn(date)
  if (isAfter(wake, now) || start.isCertain('day')) return wake
  // Already gone, with no date named: today's weekday ("wednesday" on a Wednesday
  // morning past 08:00) is next week's; a bare time ("8am" at 11:20) is tomorrow's.
  if (start.isCertain('weekday')) return addDays(wake, 7)
  return start.isCertain('hour') ? addDays(wake, 1) : wake
}
