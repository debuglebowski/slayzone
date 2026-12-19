import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  formatDate,
  formatDateTime,
  formatMonth,
  formatMonthDay,
  formatRelative,
  formatShortDateTime,
  formatTime,
  formatWeekday,
  formatWeekdayDate,
  toLocalIsoDate,
  uses12HourClock
} from './format'
import { setDateLocale } from './locale'

// Thursday 10 December 2026, 14:05:09 and 08:05 local time.
const AFTERNOON = new Date(2026, 11, 10, 14, 5, 9)
const MORNING = new Date(2026, 11, 10, 8, 5, 9)

afterEach(() => setDateLocale(undefined))

/** Each formatter × the four regions the app must get right. */
const TABLE: Record<string, Record<string, string>> = {
  'formatTime(no period)': {
    'en-US': '2:05',
    'en-SE': '14:05',
    'sv-SE': '14:05',
    'en-GB': '14:05'
  },
  'formatTime(afternoon)': {
    'en-US': '2:05 PM',
    'en-SE': '14:05',
    'sv-SE': '14:05',
    'en-GB': '14:05'
  },
  'formatTime(morning)': {
    'en-US': '8:05 AM',
    'en-SE': '08:05',
    'sv-SE': '08:05',
    'en-GB': '08:05'
  },
  'formatTime(seconds)': {
    'en-US': '2:05:09 PM',
    'en-SE': '14:05:09',
    'sv-SE': '14:05:09',
    'en-GB': '14:05:09'
  },
  'formatDate(numeric)': {
    'en-US': '12/10/2026',
    'en-SE': '2026-12-10',
    'sv-SE': '2026-12-10',
    'en-GB': '10/12/2026'
  },
  'formatDate(medium)': {
    'en-US': 'Dec 10, 2026',
    'en-SE': '10 Dec 2026',
    'sv-SE': '10 dec. 2026',
    'en-GB': '10 Dec 2026'
  },
  'formatDate(long)': {
    'en-US': 'December 10, 2026',
    'en-SE': '10 December 2026',
    'sv-SE': '10 december 2026',
    'en-GB': '10 December 2026'
  },
  'formatMonth(short)': { 'en-US': 'Dec', 'en-SE': 'Dec', 'sv-SE': 'dec.', 'en-GB': 'Dec' },
  formatMonthDay: { 'en-US': 'Dec 10', 'en-SE': '10 Dec', 'sv-SE': '10 dec.', 'en-GB': '10 Dec' },
  formatWeekdayDate: {
    'en-US': 'Thu, Dec 10',
    'en-SE': 'Thu, 10 Dec',
    'sv-SE': 'tors 10 dec.',
    'en-GB': 'Thu 10 Dec'
  },
  'formatWeekday(short)': { 'en-US': 'Thu', 'en-SE': 'Thu', 'sv-SE': 'tors', 'en-GB': 'Thu' },
  'formatWeekday(long)': {
    'en-US': 'Thursday',
    'en-SE': 'Thursday',
    'sv-SE': 'torsdag',
    'en-GB': 'Thursday'
  },
  formatDateTime: {
    'en-US': '12/10/2026, 2:05:09 PM',
    'en-SE': '2026-12-10, 14:05:09',
    'sv-SE': '2026-12-10 14:05:09',
    'en-GB': '10/12/2026, 14:05:09'
  },
  'formatDateTime(no seconds)': {
    'en-US': '12/10/2026, 2:05 PM',
    'en-SE': '2026-12-10, 14:05',
    'sv-SE': '2026-12-10 14:05',
    'en-GB': '10/12/2026, 14:05'
  }
}

const RUN: Record<string, (locale: string) => string> = {
  'formatTime(afternoon)': (locale) => formatTime(AFTERNOON, { locale }),
  'formatTime(morning)': (locale) => formatTime(MORNING, { locale }),
  'formatTime(seconds)': (locale) => formatTime(AFTERNOON, { seconds: true, locale }),
  'formatTime(no period)': (locale) => formatTime(AFTERNOON, { period: false, locale }),
  'formatDate(numeric)': (locale) => formatDate(AFTERNOON, 'numeric', { locale }),
  'formatDate(medium)': (locale) => formatDate(AFTERNOON, 'medium', { locale }),
  'formatDate(long)': (locale) => formatDate(AFTERNOON, 'long', { locale }),
  'formatMonth(short)': (locale) => formatMonth(AFTERNOON, 'short', { locale }),
  formatMonthDay: (locale) => formatMonthDay(AFTERNOON, { locale }),
  formatWeekdayDate: (locale) => formatWeekdayDate(AFTERNOON, { locale }),
  'formatWeekday(short)': (locale) => formatWeekday(AFTERNOON, 'short', { locale }),
  'formatWeekday(long)': (locale) => formatWeekday(AFTERNOON, 'long', { locale }),
  formatDateTime: (locale) => formatDateTime(AFTERNOON, { locale }),
  'formatDateTime(no seconds)': (locale) => formatDateTime(AFTERNOON, { seconds: false, locale })
}

describe.each(Object.keys(TABLE))('%s', (name) => {
  test.each(Object.entries(TABLE[name]))('%s → %s', (locale, expected) => {
    expect(RUN[name](locale)).toBe(expected)
  })
})

describe('the app-wide locale', () => {
  test('formatters use it when no locale is passed', () => {
    setDateLocale('en-SE')
    expect(formatTime(AFTERNOON)).toBe('14:05')
    expect(formatWeekdayDate(AFTERNOON)).toBe('Thu, 10 Dec')
    setDateLocale('en-US')
    expect(formatTime(AFTERNOON)).toBe('2:05 PM')
  })

  test('an explicit locale wins over it', () => {
    setDateLocale('en-US')
    expect(formatTime(AFTERNOON, { locale: 'sv-SE' })).toBe('14:05')
  })

  test('12-hour clock follows the region', () => {
    expect(uses12HourClock('en-US')).toBe(true)
    expect(uses12HourClock('en-SE')).toBe(false)
    expect(uses12HourClock('en-GB')).toBe(false)
  })
})

describe('input forms', () => {
  test('a timestamp and an ISO string read like a Date', () => {
    expect(formatTime(AFTERNOON.getTime(), { locale: 'en-SE' })).toBe('14:05')
    expect(formatTime(AFTERNOON.toISOString(), { locale: 'en-SE' })).toBe('14:05')
  })

  test('an invalid date formats as empty, never throws', () => {
    expect(formatDateTime('not a date', { locale: 'en-SE' })).toBe('')
    expect(formatTime(Number.NaN)).toBe('')
  })
})

describe('formatShortDateTime', () => {
  const now = new Date(2026, 11, 12, 9, 0)
  test('this year: no year', () => {
    expect(formatShortDateTime(AFTERNOON, now, { locale: 'en-US' })).toBe('Dec 10, 2:05 PM')
    expect(formatShortDateTime(AFTERNOON, now, { locale: 'en-SE' })).toBe('10 Dec, 14:05')
  })
  test('another year: with the year', () => {
    const later = new Date(2027, 0, 2)
    expect(formatShortDateTime(AFTERNOON, later, { locale: 'en-US' })).toBe('Dec 10, 2026, 2:05 PM')
    expect(formatShortDateTime(AFTERNOON, later, { locale: 'en-GB' })).toBe('10 Dec 2026, 14:05')
  })
})

describe('formatRelative (English words, like date-fns formatDistanceToNowStrict + suffix)', () => {
  test('the module loads and formats English relative times on Hermes without Intl.RelativeTimeFormat', async () => {
    vi.resetModules()
    vi.stubGlobal('Intl', Object.create(Intl, { RelativeTimeFormat: { value: undefined } }))
    try {
      const dates = await import('./index')
      expect(dates.formatRelative(-60_000, 0)).toBe('1 minute ago')
      expect(dates.formatRelative(120_000, 0)).toBe('in 2 minutes')
      expect(dates.formatRelative(-100, 0)).toBe('0 seconds ago')
      expect(dates.formatRelative(0, 0)).toBe('in 0 seconds')
    } finally {
      vi.unstubAllGlobals()
      vi.resetModules()
    }
  })

  const now = new Date(2026, 11, 10, 14, 0, 0)
  const ago = (ms: number): string => formatRelative(new Date(now.getTime() - ms), now)
  test.each([
    [10_000, '10 seconds ago'],
    [60_000, '1 minute ago'],
    [3 * 60_000, '3 minutes ago'],
    [90 * 60_000, '2 hours ago'],
    [26 * 3_600_000, '1 day ago'],
    [45 * 86_400_000, '2 months ago'],
    [362 * 86_400_000, '1 year ago'],
    [400 * 86_400_000, '1 year ago']
  ])('%i ms ago → %s', (ms, expected) => {
    expect(ago(ms)).toBe(expected)
  })
  test('future', () => {
    expect(formatRelative(new Date(now.getTime() + 5 * 60_000), now)).toBe('in 5 minutes')
  })
  test('words stay English under any region', () => {
    setDateLocale('sv-SE')
    expect(ago(3 * 60_000)).toBe('3 minutes ago')
  })
})

describe('toLocalIsoDate', () => {
  test('the local calendar day, zero-padded', () => {
    expect(toLocalIsoDate(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
  })
})
