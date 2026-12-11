import { describe, expect, it } from 'vitest'
import { DEFAULT_REST_SETTINGS } from './defaults'
import { simulateRest } from './simulate'
import { MIN } from './timeline'
import type { ClassifiedEvent, RestSettings } from './types'

const FROM = Date.UTC(2026, 0, 5, 13)
const TO = FROM + 5 * 60 * MIN
const at = (min: number): number => FROM + min * MIN

const meeting = (start: number, end: number): ClassifiedEvent => ({
  id: `m${start}`,
  title: 'Sync',
  start: at(start),
  end: at(end),
  type: 'default',
  calendarId: 'primary',
  color: null,
  attendees: 3,
  response: 'accepted',
  free: false,
  allDay: false,
  kind: 'meeting',
  breakId: null
})

const settings = (patch: Partial<RestSettings>): RestSettings => ({
  ...DEFAULT_REST_SETTINGS,
  ...patch
})

const run = (s: RestSettings, events: ClassifiedEvent[] = []) =>
  simulateRest({ settings: s, events, from: FROM, to: TO, localMinuteAtFrom: 13 * 60 })

describe('simulateRest: an afternoon as the rhythm runs it', () => {
  it('off: slaying all along, no breaks, no meter', () => {
    const sim = run(settings({ rhythm: 'off' }))
    expect(sim.breaks).toEqual([])
    expect(sim.series.every((p) => p.level === null)).toBe(true)
  })

  it('Pomodoro: a break after each work block, every 4th one long', () => {
    const sim = run(settings({ rhythm: 'pomodoro' }))
    const p = DEFAULT_REST_SETTINGS.pomodoro
    expect(sim.breaks[0].start).toBe(at(p.workMinutes))
    expect(sim.breaks[0].reason).toBe('clock')
    const lengths = sim.breaks.map((b) => (b.end - b.start) / MIN)
    expect(lengths.slice(0, 4)).toEqual([
      p.shortBreakMinutes,
      p.shortBreakMinutes,
      p.shortBreakMinutes,
      p.longBreakMinutes
    ])
  })

  it('Smart: a break when the meter is full; the meter ends lower after it', () => {
    const sim = run(settings({ rhythm: 'smart' }))
    const first = sim.breaks[0]
    expect(first.start).toBe(at(DEFAULT_REST_SETTINGS.smart.fullAfterMinutes))
    expect(first.reason).toBe('full')
    const levelAt = (t: number) => sim.series.find((p) => p.t >= t)?.level ?? null
    expect(levelAt(first.start)).toBeCloseTo(1, 1)
    expect(levelAt(first.end) ?? 1).toBeLessThan(1)
  })

  it('no break shows during a meeting: held until it ends', () => {
    const full = DEFAULT_REST_SETTINGS.smart.fullAfterMinutes
    // Meeting fills at half speed: starting 10 min before full, it is full inside the meeting.
    const sim = run(settings({ rhythm: 'smart', breakBeforeMeeting: 'never' }), [
      meeting(full - 10, full + 60)
    ])
    for (const b of sim.breaks) {
      const inside = b.start > at(full - 10) && b.start < at(full + 60)
      expect(inside).toBe(false)
    }
  })

  it('a break before a meeting when nearly full', () => {
    const full = DEFAULT_REST_SETTINGS.smart.fullAfterMinutes
    const sim = run(settings({ rhythm: 'smart' }), [meeting(full - 5, full + 25)])
    expect(sim.breaks[0].reason).toBe('before-meeting')
    expect(sim.breaks[0].end).toBeLessThanOrEqual(at(full - 5))
  })

  it('the series covers the whole span, a point per step', () => {
    const sim = run(settings({ rhythm: 'smart' }))
    expect(sim.series[0].t).toBe(FROM)
    expect(sim.series.at(-1)?.t).toBe(TO)
  })
})
