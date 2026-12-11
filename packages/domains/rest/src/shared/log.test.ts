import { describe, expect, it } from 'vitest'
import { DEFAULT_REST_SETTINGS } from './defaults'
import {
  computeRestState,
  intervalsOf,
  laterUntilOf,
  localMinuteAt,
  REST_STALE_MS,
  restFromSuperSlaySetting,
  restStats,
  type RestLogEntry
} from './log'
import { MIN } from './timeline'

const T = Date.UTC(2026, 0, 5, 12)

const entry = (patch: Partial<RestLogEntry>): RestLogEntry => ({
  id: `e${Math.random()}`,
  kind: 'slaying',
  start: T,
  end: null,
  seenAt: T,
  breakId: null,
  reason: null,
  ...patch
})

describe('restFromSuperSlaySetting', () => {
  it('the rest key; before rhythms the session length; nothing: the defaults', () => {
    expect(restFromSuperSlaySetting('{"rest":{"rhythm":"off"}}').rhythm).toBe('off')
    expect(restFromSuperSlaySetting('{"sessionMinutes":50}')).toMatchObject({
      rhythm: 'pomodoro',
      pomodoro: { workMinutes: 50 }
    })
    expect(restFromSuperSlaySetting(null)).toEqual(DEFAULT_REST_SETTINGS)
    expect(restFromSuperSlaySetting('[')).toEqual(DEFAULT_REST_SETTINGS)
    expect(restFromSuperSlaySetting('[1]')).toEqual(DEFAULT_REST_SETTINGS)
  })
})

describe('intervalsOf', () => {
  it('an entry still heard from goes on; one not heard from ended when last seen', () => {
    const now = T + 10 * MIN
    const live = entry({ seenAt: now - MIN })
    const gone = entry({ seenAt: now - REST_STALE_MS - 1 })
    const done = entry({ kind: 'break', end: T + 5 * MIN, breakId: 'walk' })
    expect(intervalsOf([live, gone, done], now)).toEqual([
      { kind: 'slaying', start: T, end: null, breakId: null },
      { kind: 'slaying', start: T, end: gone.seenAt, breakId: null },
      { kind: 'break', start: T, end: T + 5 * MIN, breakId: 'walk' }
    ])
  })

  it('leaves skips out', () => {
    expect(intervalsOf([entry({ kind: 'skipped', end: T + MIN })], T)).toEqual([])
  })
})

describe('laterUntilOf', () => {
  it('the latest skip still ahead', () => {
    const skips = [
      entry({ kind: 'skipped', end: T + 5 * MIN }),
      entry({ kind: 'skipped', end: T + 15 * MIN }),
      entry({ kind: 'skipped', end: T - MIN })
    ]
    expect(laterUntilOf(skips, T)).toBe(T + 15 * MIN)
    expect(laterUntilOf(skips, T + 20 * MIN)).toBeNull()
  })
})

describe('restStats', () => {
  it('breaks taken (and their minutes) and skipped, in the range', () => {
    const log = [
      entry({ kind: 'break', end: T + 5 * MIN }),
      entry({ kind: 'break', start: T + 60 * MIN, end: T + 70 * MIN }),
      entry({ kind: 'skipped', start: T + 30 * MIN, end: T + 40 * MIN }),
      entry({ kind: 'break', start: T - 60 * MIN, end: T - 50 * MIN }),
      entry({ kind: 'slaying' })
    ]
    expect(restStats(log, T, T + 120 * MIN)).toEqual({ taken: 2, restMinutes: 15, skipped: 1 })
  })
})

describe('localMinuteAt', () => {
  it('the local time in the zone; an unknown zone: UTC', () => {
    expect(localMinuteAt(T, 'UTC')).toBe(12 * 60)
    expect(localMinuteAt(T, 'Europe/Stockholm')).toBe(13 * 60)
    expect(localMinuteAt(T + 30 * MIN, 'Asia/Kolkata')).toBe(18 * 60)
    expect(localMinuteAt(T, 'Nowhere/Land')).toBe(12 * 60)
  })
})

describe('computeRestState', () => {
  it('the meter from the log; a skip puts the due break off', () => {
    const settings = { ...DEFAULT_REST_SETTINGS, rhythm: 'smart' as const }
    const now = T + settings.smart.fullAfterMinutes * MIN
    const slaying = entry({ seenAt: now })
    const due = computeRestState({
      settings,
      entries: [slaying],
      events: [],
      now,
      timeZone: 'UTC'
    })
    expect(due.level).toBeCloseTo(1)
    expect(due.due?.reason).toBe('full')
    const later = computeRestState({
      settings,
      entries: [slaying, entry({ kind: 'skipped', start: now, end: now + 10 * MIN })],
      events: [],
      now,
      timeZone: 'UTC'
    })
    expect(later.due).toBeNull()
  })
})
