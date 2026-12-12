/**
 * Snooze presets: "next 08:00" wakes at the next 08:00 — this morning when snoozed
 * after midnight, else tomorrow; the dialog's right column says when, short.
 */
import { setDateLocale } from '@slayzone/date-format'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { formatSnoozeAt, formatSnoozeTime, formatSnoozeWhen, getSnoozePresets } from './snooze-time'

// The app-wide formatting locale (`@slayzone/date-format`); each test picks its region.
beforeEach(() => setDateLocale('en-US'))
afterEach(() => setDateLocale(undefined))

const preset = (now: Date, id: string) => getSnoozePresets(now).find((p) => p.id === id)!

describe('getSnoozePresets', () => {
  it('in the evening, next 08:00 is tomorrow', () => {
    const p = preset(new Date(2026, 11, 8, 23, 30), 'next-morning') // Tue 23:30
    const at = p.getDate()
    expect([at.getDate(), at.getHours(), at.getMinutes(), at.getSeconds()]).toEqual([9, 8, 0, 0])
    expect(p.label).toBe(`next ${formatSnoozeTime(at)}`)
  })

  it('after midnight, next 08:00 is this morning', () => {
    const at = preset(new Date(2026, 11, 9, 0, 42), 'next-morning').getDate() // Wed 00:42
    expect([at.getDate(), at.getHours()]).toEqual([9, 8])
  })

  it('at 08:00 sharp, next 08:00 is tomorrow', () => {
    const at = preset(new Date(2026, 11, 9, 8, 0), 'next-morning').getDate()
    expect([at.getDate(), at.getHours()]).toEqual([10, 8])
  })

  it('this weekend is Saturday 08:00, next week Monday 08:00', () => {
    const now = new Date(2026, 11, 9, 14, 30) // Wed
    const sat = preset(now, 'weekend').getDate()
    const mon = preset(now, 'next-week').getDate()
    expect([sat.getDay(), sat.getDate(), sat.getHours()]).toEqual([6, 12, 8])
    expect([mon.getDay(), mon.getDate(), mon.getHours()]).toEqual([1, 14, 8])
  })

  it('soonest first; "later today" only while it is more than an hour off', () => {
    expect(getSnoozePresets(new Date(2026, 11, 9, 11, 30)).map((p) => p.id)).toEqual([
      '1h',
      '3h',
      'later-today',
      'next-morning',
      'weekend',
      'next-week',
      'month'
    ])
    expect(getSnoozePresets(new Date(2026, 11, 9, 15, 30)).map((p) => p.id)).not.toContain(
      'later-today'
    )
  })

  it('offsets drop the seconds', () => {
    const at = preset(new Date(2026, 11, 9, 11, 30, 42), '1h').getDate()
    expect([at.getHours(), at.getMinutes(), at.getSeconds()]).toEqual([12, 30, 0])
  })

  it('found by "tomorrow"', () => {
    expect(preset(new Date(), 'next-morning').keywords).toContain('tomorrow')
  })
})

describe('formatSnoozeAt', () => {
  const now = new Date(2026, 11, 9, 11, 30) // Wed
  it('today: the time', () => {
    const at = new Date(2026, 11, 9, 15, 0)
    expect(formatSnoozeAt(at, now)).toBe(formatSnoozeTime(at))
  })
  it('this week: the weekday and time', () => {
    const at = new Date(2026, 11, 12, 8, 0)
    expect(formatSnoozeAt(at, now)).toBe(`Sat, ${formatSnoozeTime(at)}`)
  })
  it('further out: the date and time', () => {
    const at = new Date(2027, 0, 9, 8, 0)
    expect(formatSnoozeAt(at, now)).toBe(`Jan 9, ${formatSnoozeTime(at)}`)
  })
})

describe('the user region, not the runtime default', () => {
  const now = new Date(2026, 11, 9, 11, 30) // Wed
  const twoPm = new Date(2026, 11, 9, 14, 0)
  it.each([
    ['en-US', '2:00 PM', 'Sat, 8:00 AM', 'Jan 9, 8:00 AM', 'Thu, Dec 10 · 2:00 PM'],
    ['en-SE', '14:00', 'Sat, 08:00', '9 Jan, 08:00', 'Thu, 10 Dec · 14:00'],
    ['en-GB', '14:00', 'Sat, 08:00', '9 Jan, 08:00', 'Thu 10 Dec · 14:00'],
    ['sv-SE', '14:00', 'lör, 08:00', '9 jan., 08:00', 'tors 10 dec. · 14:00']
  ])('%s', (locale, today, week, later, when) => {
    setDateLocale(locale)
    expect(formatSnoozeAt(twoPm, now)).toBe(today)
    expect(formatSnoozeAt(new Date(2026, 11, 12, 8, 0), now)).toBe(week)
    expect(formatSnoozeAt(new Date(2027, 0, 9, 8, 0), now)).toBe(later)
    expect(formatSnoozeWhen(new Date(2026, 11, 10, 14, 0))).toBe(when)
  })

  it('the next-morning preset reads 08:00 under en-SE', () => {
    setDateLocale('en-SE')
    expect(preset(new Date(2026, 11, 8, 23, 30), 'next-morning').label).toBe('next 08:00')
  })
})
