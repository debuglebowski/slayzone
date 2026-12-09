/**
 * Snooze times: the presets every snooze dialog offers, the wake hour a day-anchored
 * snooze wakes at, and how a wake moment reads. Pure (no React), so the typed-time
 * parser and the dialog share one definition.
 */
import {
  format,
  setHours,
  setMinutes,
  addHours,
  addDays,
  addMonths,
  nextMonday,
  isAfter,
  startOfDay
} from 'date-fns'
import type { LucideIcon } from 'lucide-react'
import { Clock, Clock3, Sun, Sunrise, Calendar as CalendarIcon, CalendarClock } from 'lucide-react'

export interface SnoozePreset {
  /** Stable id (palette values, keys): the label carries a clock time, so it changes. */
  id: string
  label: string
  /** Extra words the palette matches on ("tomorrow" for "Next 08:00 · Thu"). */
  keywords?: string
  icon: LucideIcon
  getDate: () => Date
}

/** A wake time in the user's locale: "09:00" (sv), "09:00 AM" (en-US). */
export function formatSnoozeTime(date: Date): string {
  return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}

/** A wake moment for a preset's side hint: "Thu, Dec 10 · 09:00". */
export function formatSnoozeWhen(date: Date): string {
  return `${format(date, 'EEE, MMM d')} · ${formatSnoozeTime(date)}`
}

/** The hour a day-anchored snooze ("Next 08:00", "Next week") wakes at. */
export const SNOOZE_WAKE_HOUR = 8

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

/** "Next 08:00 · Thu": the time and the day, so it never reads as a day too late. */
export function nextSnoozeMorningLabel(at: Date): string {
  return `Next ${formatSnoozeTime(at)} · ${format(at, 'EEE')}`
}

export function getSnoozePresets(now: Date = new Date()): SnoozePreset[] {
  const nextMorning = nextSnoozeMorning(now)
  return [
    {
      id: '1h',
      label: 'In 1 hour',
      icon: Clock,
      getDate: () => addHours(now, 1)
    },
    {
      id: '3h',
      label: 'In 3 hours',
      icon: Clock3,
      getDate: () => addHours(now, 3)
    },
    {
      id: 'later-today',
      label: 'Later today',
      icon: Sun,
      getDate: () => {
        const fourPm = setMinutes(setHours(now, 16), 0)
        return isAfter(fourPm, addHours(now, 1)) ? fourPm : addHours(now, 3)
      }
    },
    {
      id: 'next-morning',
      label: nextSnoozeMorningLabel(nextMorning),
      keywords: 'tomorrow morning',
      icon: Sunrise,
      getDate: () => nextMorning
    },
    {
      id: 'next-week',
      label: 'Next week',
      icon: CalendarIcon,
      getDate: () => snoozeWakeOn(nextMonday(now))
    },
    {
      id: 'month',
      label: 'In a month',
      icon: CalendarClock,
      getDate: () => snoozeWakeOn(addMonths(now, 1))
    }
  ]
}
