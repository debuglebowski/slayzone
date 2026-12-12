/**
 * The holidays a snooze can be typed against ("after christmas", "before midsummer",
 * "easter"), each a day and the run of days off around it. "After" a holiday is the
 * first weekday once the days off are over; "before" the last weekday ahead of them.
 */
import { addDays, isWeekend, subDays } from 'date-fns'

interface Holiday {
  /** The day the name means, in `year`. */
  day: (year: number) => Date
  /** The days off around it: first and last. */
  off: (year: number) => [Date, Date]
}

/** Easter Sunday in `year` (the Gregorian computus). */
export function easterSunday(year: number): Date {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31)
  const day = ((h + l - 7 * m + 114) % 31) + 1
  return new Date(year, month - 1, day)
}

/** Midsummer Eve in `year`: the Friday from June 19 to 25 (Sweden's). */
export function midsummerEve(year: number): Date {
  const day = new Date(year, 5, 19)
  return addDays(day, (5 - day.getDay() + 7) % 7)
}

const christmasOff = (year: number): [Date, Date] => [
  new Date(year, 11, 24),
  new Date(year, 11, 26)
]
const christmasOn = (date: number): Holiday => ({
  day: (year) => new Date(year, 11, date),
  off: christmasOff
})
const newYearsEve: Holiday = {
  day: (year) => new Date(year, 11, 31),
  off: (year) => [new Date(year, 11, 31), new Date(year + 1, 0, 1)]
}
const newYear: Holiday = {
  day: (year) => new Date(year, 0, 1),
  off: (year) => [new Date(year - 1, 11, 31), new Date(year, 0, 1)]
}

const HOLIDAYS: Record<string, Holiday> = {
  'christmas eve': christmasOn(24),
  christmas: christmasOn(25),
  'christmas day': christmasOn(25),
  'boxing day': christmasOn(26),
  'new years eve': newYearsEve,
  'new year': newYear,
  'new years': newYear,
  'new years day': newYear,
  easter: {
    day: easterSunday,
    off: (year) => [subDays(easterSunday(year), 2), addDays(easterSunday(year), 1)]
  },
  midsummer: {
    day: midsummerEve,
    off: (year) => [midsummerEve(year), addDays(midsummerEve(year), 1)]
  }
}

export const HOLIDAY_PATTERN = Object.keys(HOLIDAYS)
  .sort((a, b) => b.length - a.length)
  .join('|')

/**
 * The day `name` ("christmas", "easter") means relative to it — the holiday itself,
 * the first weekday after its days off, or the last one before them — in `year`.
 */
export function holidayDay(
  name: string,
  relation: 'on' | 'after' | 'before',
  year: number
): Date | null {
  const holiday = HOLIDAYS[name]
  if (!holiday) return null
  if (relation === 'on') return holiday.day(year)
  const [first, last] = holiday.off(year)
  let day = relation === 'after' ? addDays(last, 1) : subDays(first, 1)
  while (isWeekend(day)) day = relation === 'after' ? addDays(day, 1) : subDays(day, 1)
  return day
}
