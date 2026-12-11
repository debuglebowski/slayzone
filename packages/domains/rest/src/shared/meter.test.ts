import { describe, expect, test } from 'vitest'
import { DEFAULT_SMART } from './defaults'
import { meterFullAt, meterLevel, meterSeries, type MeterInput } from './meter'
import type { CalendarKind, ClassifiedEvent, RestInterval } from './types'

const MIN = 60_000
const T0 = Date.parse('2026-12-11T09:00:00Z')
const at = (m: number): number => T0 + m * MIN
const iv = (kind: RestInterval['kind'], from: number, to: number | null): RestInterval => ({
  kind,
  start: at(from),
  end: to === null ? null : at(to)
})
const ev = (kind: CalendarKind, from: number, to: number): ClassifiedEvent => ({
  id: `${kind}-${from}`,
  title: kind,
  start: at(from),
  end: at(to),
  type: 'default',
  calendarId: 'primary',
  color: null,
  attendees: 2,
  response: 'accepted',
  free: false,
  allDay: false,
  kind,
  breakId: null
})
/** Full after 70 min of slaying, half speed in meetings, away after 5 min idle. */
const input = (
  intervals: RestInterval[],
  now: number,
  events: ClassifiedEvent[] = []
): MeterInput => ({
  intervals,
  events,
  levers: DEFAULT_SMART,
  now: at(now)
})

test('defaults: full after 70 min, half speed in meetings, away after 5 min', () => {
  expect(DEFAULT_SMART).toEqual({ fullAfterMinutes: 70, meetingSpeed: 0.5, awayAfterMinutes: 5 })
})

describe('meterLevel', () => {
  test('slaying fills it evenly, from empty to full in fullAfterMinutes, never past full', () => {
    expect(meterLevel(input([], 0))).toBe(0)
    expect(meterLevel(input([iv('slaying', 0, 35)], 35))).toBeCloseTo(0.5)
    expect(meterLevel(input([iv('slaying', 0, 70)], 70))).toBeCloseTo(1)
    expect(meterLevel(input([iv('slaying', 0, 120)], 120))).toBe(1)
  })

  test('an open interval runs until now', () => {
    expect(meterLevel(input([iv('slaying', 0, null)], 14))).toBeCloseTo(0.2)
  })

  test('a break empties it five times as fast as slaying fills it', () => {
    const full = iv('slaying', 0, 70)
    expect(meterLevel(input([full, iv('break', 70, 77)], 77))).toBeCloseTo(0.5)
    expect(meterLevel(input([full, iv('break', 70, 90)], 90))).toBe(0)
  })

  test('time outside SuperSlay, with no break, leaves it where it was', () => {
    expect(meterLevel(input([iv('slaying', 0, 35)], 300))).toBeCloseTo(0.5)
  })

  test('idle shorter than awayAfterMinutes is still slaying; longer rests you, all of it', () => {
    const slay = iv('slaying', 0, 80)
    expect(meterLevel(input([slay, iv('away', 70, 74)], 80))).toBe(1)
    // 70 min fill, then 7 idle minutes away (≥ 5): -0.5, then 3 more slaying minutes.
    expect(meterLevel(input([slay, iv('away', 70, 77)], 80))).toBeCloseTo(0.5 + 3 / 70)
  })

  test('slaying in a meeting fills at meetingSpeed; in focus time at the normal speed', () => {
    const slay = [iv('slaying', 0, 70)]
    expect(meterLevel(input(slay, 70, [ev('meeting', 0, 70)]))).toBeCloseTo(0.5)
    expect(meterLevel(input(slay, 70, [ev('focus', 0, 70)]))).toBeCloseTo(1)
  })

  test('a rest event rests you, unless you slay through it', () => {
    const full = iv('slaying', 0, 70)
    expect(meterLevel(input([full], 77, [ev('rest', 70, 77)]))).toBeCloseTo(0.5)
    expect(meterLevel(input([iv('slaying', 0, 35)], 35, [ev('rest', 0, 35)]))).toBeCloseTo(0.5)
  })

  test('ignored and off events change nothing', () => {
    const slay = [iv('slaying', 0, 35)]
    expect(meterLevel(input(slay, 35, [ev('ignore', 0, 35), ev('off', 0, 35)]))).toBeCloseTo(0.5)
  })

  test('the level at an earlier moment', () => {
    expect(meterLevel(input([iv('slaying', 0, 70)], 70), at(14))).toBeCloseTo(0.2)
  })
})

describe('meterSeries', () => {
  test('the level at each step, from and to included', () => {
    const series = meterSeries(
      input([iv('slaying', 0, 70), iv('break', 70, 84)], 84),
      at(0),
      at(84),
      14 * MIN
    )
    expect(series.map((p) => p.t)).toEqual([0, 14, 28, 42, 56, 70, 84].map(at))
    expect(series.map((p) => Number(p.level.toFixed(2)))).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1, 0])
  })
})

describe('meterFullAt: when it will be full if you keep slaying from now', () => {
  test('already full: now', () => {
    expect(meterFullAt(input([iv('slaying', 0, 70)], 70))).toBe(at(70))
  })

  test('half full: after half of fullAfterMinutes', () => {
    expect(meterFullAt(input([iv('slaying', 0, 35)], 35))).toBe(at(70))
  })

  test('a meeting ahead slows it down', () => {
    // 0.5 at 35; 20 min meeting from 45 adds only 10 min worth: full at 35 + 35 + 10.
    expect(meterFullAt(input([iv('slaying', 0, 35)], 35, [ev('meeting', 45, 65)]))).toBe(at(80))
  })

  test('a meeting at speed 0 that never ends in the horizon: never', () => {
    const levers = { ...DEFAULT_SMART, meetingSpeed: 0 }
    const long = ev('meeting', 0, 60 * 48)
    expect(meterFullAt({ ...input([iv('slaying', 0, 35)], 35, [long]), levers })).toBeNull()
  })
})
