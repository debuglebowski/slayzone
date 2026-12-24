/**
 * Snooze times: the presets every snooze dialog offers, the wake hour a day-anchored
 * snooze wakes at, and how a wake moment reads. Pure (no React), so the typed-time
 * parser and the dialog share one definition.
 */
import { formatMonthDay, formatTime, formatWeekday, formatWeekdayDate } from '@slayzone/date-format'
import {
  addDays,
  addHours,
  addMonths,
  isAfter,
  isSameDay,
  nextMonday,
  nextSaturday,
  setHours,
  startOfDay,
  startOfMinute
} from 'date-fns'

export interface SnoozePreset {
  /** Stable id (row test ids, keys): the label may carry a clock time. */
  id: string
  /** Lowercase, as the dialog lists it: "next week". */
  label: string
  /** Extra words typing matches on ("tomorrow" for "next 08:00"). */
  keywords?: string
  getDate: () => Date
}

/**
 * A wake time in the user's region (`@slayzone/date-format`): "08:00" (en-SE, sv,
 * en-GB), "8:00 AM" (en-US).
 */
export function formatSnoozeTime(date: Date): string {
  return formatTime(date)
}

/** A wake moment in full: "Thu, 10 Dec · 08:00" (en-SE), "Thu, Dec 10 · 8:00 AM" (en-US). */
export function formatSnoozeWhen(date: Date): string {
  return `${formatWeekdayDate(date)} · ${formatSnoozeTime(date)}`
}

/**
 * A wake moment as a dialog row's right column says it, short: "15:00" today, "Thu,
 * 08:00" within the week, "9 Jan, 08:00" further out (en-SE; en-US: "Jan 9, 8:00 AM").
 */
export function formatSnoozeAt(date: Date, now: Date): string {
  const time = formatSnoozeTime(date)
  if (isSameDay(date, now)) return time
  if (date.getTime() - now.getTime() < 6 * 86_400_000) return `${formatWeekday(date)}, ${time}`
  return `${formatMonthDay(date)}, ${time}`
}

/** The hour a day-anchored snooze ("next 08:00", "next week") wakes at. */
export const SNOOZE_WAKE_HOUR = 8

/**
 * The hours a vague time means: "morning" is the workday start (the wake hour), "after
 * lunch" and "afternoon" the hour after lunch, "end of day" the workday end. Typed
 * times take these unless the caller gives its own (`parseSnoozeText`).
 */
export interface SnoozeWorkday {
  /** Workday start: a day alone, "morning". */
  start: number
  /** "lunch"; "before lunch" is the hour before, "after lunch" / "afternoon" the hour after. */
  lunch: number
  /** Workday end: "end of day", "EOD", "after work". */
  end: number
  /** "evening", "tonight". */
  evening: number
  /** "night". */
  night: number
}

export const SNOOZE_WORKDAY: SnoozeWorkday = {
  start: SNOOZE_WAKE_HOUR,
  lunch: 12,
  end: 17,
  evening: 18,
  night: 22
}

/** The hour "later today" wakes at, preset and typed. */
export const LATER_TODAY_HOUR = 16

/** `day` at the wake hour, on the minute (no stray seconds). */
export function snoozeWakeOn(day: Date): Date {
  return setHours(startOfDay(day), SNOOZE_WAKE_HOUR)
}

/**
 * The next wake hour after `now`: this morning when it is still ahead (snoozed after
 * midnight), else tomorrow's. "Tomorrow" at 00:42 would skip a whole day.
 */
export function nextSnoozeMorning(now: Date): Date {
  const today = snoozeWakeOn(now)
  return isAfter(today, now) ? today : snoozeWakeOn(addDays(now, 1))
}

/** The presets, soonest first. "later today" is left out once it is just "in 3 hours". */
export function getSnoozePresets(now: Date = new Date()): SnoozePreset[] {
  const minute = startOfMinute(now)
  const nextMorning = nextSnoozeMorning(now)
  const fourPm = setHours(startOfDay(now), LATER_TODAY_HOUR)
  return [
    { id: '1h', label: 'in 1 hour', getDate: () => addHours(minute, 1) },
    { id: '3h', label: 'in 3 hours', getDate: () => addHours(minute, 3) },
    ...(isAfter(fourPm, addHours(now, 1))
      ? [{ id: 'later-today', label: 'later today', getDate: () => fourPm }]
      : []),
    {
      id: 'next-morning',
      label: `next ${formatSnoozeTime(nextMorning)}`,
      keywords: 'tomorrow morning',
      getDate: () => nextMorning
    },
    {
      id: 'weekend',
      label: 'this weekend',
      keywords: 'saturday',
      getDate: () => snoozeWakeOn(nextSaturday(now))
    },
    {
      id: 'next-week',
      label: 'next week',
      keywords: 'monday',
      getDate: () => snoozeWakeOn(nextMonday(now))
    },
    { id: 'month', label: 'in a month', getDate: () => snoozeWakeOn(addMonths(now, 1)) }
  ]
}
