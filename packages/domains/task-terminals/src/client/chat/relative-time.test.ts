import { setDateLocale } from '@slayzone/date-format'
import { afterEach, describe, expect, it } from 'vitest'
import { formatTimeAgo } from './relative-time'

const now = new Date(2026, 11, 3, 12, 0, 0).getTime()
const ago = (ms: number) => formatTimeAgo(now - ms, now)
const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

afterEach(() => setDateLocale(undefined))

describe('formatTimeAgo', () => {
  it('says "just now" under a minute (and for a clock a little ahead)', () => {
    expect(ago(0)).toBe('just now')
    expect(ago(59_000)).toBe('just now')
    expect(ago(-5_000)).toBe('just now')
  })

  it('counts minutes, hours and days, in words', () => {
    expect(ago(MIN)).toBe('1 minute ago')
    expect(ago(59 * MIN)).toBe('59 minutes ago')
    expect(ago(HOUR)).toBe('1 hour ago')
    expect(ago(13 * HOUR + 59 * MIN)).toBe('13 hours ago')
    expect(ago(DAY)).toBe('1 day ago')
    expect(ago(6 * DAY + 23 * HOUR)).toBe('6 days ago')
  })

  it('from a week on, gives the date and time; the year only when not this year', () => {
    const lastWeek = new Date(2026, 10, 20, 14, 32).getTime()
    const lastYear = new Date(2025, 10, 20, 14, 32).getTime()
    setDateLocale('en-US')
    expect(formatTimeAgo(lastWeek, now)).toBe('Nov 20, 2:32 PM')
    expect(formatTimeAgo(lastYear, now)).toBe('Nov 20, 2025, 2:32 PM')
  })

  it("writes the date and time in the user's region", () => {
    const lastWeek = new Date(2026, 10, 20, 14, 32).getTime()
    setDateLocale('en-SE')
    expect(formatTimeAgo(lastWeek, now)).toBe('20 Nov, 14:32')
  })
})
