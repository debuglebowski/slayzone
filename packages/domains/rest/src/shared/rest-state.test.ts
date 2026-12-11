import { describe, expect, test } from 'vitest'
import { DEFAULT_REST_SETTINGS } from './defaults'
import { restState, type RestStateInput } from './rest-state'
import type { CalendarKind, ClassifiedEvent, RestInterval, RestSettings } from './types'

const MIN = 60_000
const T0 = Date.parse('2026-12-11T09:00:00Z')
const at = (m: number): number => T0 + m * MIN
const iv = (
  kind: RestInterval['kind'],
  from: number,
  to: number | null,
  breakId?: string
): RestInterval => ({
  kind,
  start: at(from),
  end: to === null ? null : at(to),
  breakId
})
const ev = (
  kind: CalendarKind,
  from: number,
  to: number,
  breakId: string | null = null
): ClassifiedEvent => ({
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
  breakId
})
const smart: RestSettings = { ...DEFAULT_REST_SETTINGS, rhythm: 'smart' }
const state = (
  now: number,
  intervals: RestInterval[],
  events: ClassifiedEvent[] = [],
  settings: RestSettings = smart,
  extra: Partial<RestStateInput> = {}
) =>
  restState({
    settings,
    intervals,
    events,
    now: at(now),
    localMinute: 10 * 60,
    laterUntil: null,
    ...extra
  })

test('defaults: Smart, a nudge, a break before a meeting when nearly full, warned 10 min ahead', () => {
  expect(DEFAULT_REST_SETTINGS).toMatchObject({
    rhythm: 'smart',
    show: 'nudge',
    breakBeforeMeeting: 'nearly-full',
    warnMinutes: 10
  })
})

describe('Off', () => {
  test('no meter, no clock, no break; the calendar still shows', () => {
    const s = state(80, [iv('slaying', 0, null)], [ev('meeting', 85, 120)], {
      ...smart,
      rhythm: 'off'
    })
    expect(s).toMatchObject({ level: null, untilBreakMs: null, due: null })
    expect(s.next?.id).toBe('meeting-85')
    expect(s.warn).toBe(true)
  })
})

describe('Smart', () => {
  test('below full: the level and when it will be full, no break', () => {
    expect(state(35, [iv('slaying', 0, null)])).toMatchObject({
      level: 0.5,
      untilBreakMs: 35 * MIN,
      due: null
    })
  })

  test('full: a break due, as long as it takes to empty it', () => {
    const s = state(70, [iv('slaying', 0, null)])
    expect(s.due).toMatchObject({ reason: 'full', held: false, budget: { targetMinutes: 14 } })
    expect(s.due?.suggestion).toMatchObject({ break: { id: 'walk' }, minutes: 10 })
  })

  test('full in a meeting or focus time: held until it ends', () => {
    // Half speed from 60: full at 80.
    expect(state(70, [iv('slaying', 0, null)], [ev('meeting', 60, 90)]).due).toBeNull()
    expect(state(80, [iv('slaying', 0, null)], [ev('meeting', 60, 90)]).due?.held).toBe(true)
    expect(state(70, [iv('slaying', 0, null)], [ev('focus', 60, 90)]).due?.held).toBe(true)
    expect(state(95, [iv('slaying', 0, null)], [ev('meeting', 60, 90)]).due).toMatchObject({
      reason: 'full',
      held: false
    })
  })

  test('nearly full and a meeting soon: the break comes before it, no longer than the time left', () => {
    const s = state(56, [iv('slaying', 0, null)], [ev('meeting', 64, 90)])
    expect(s.due).toMatchObject({
      reason: 'before-meeting',
      held: false,
      budget: { maxMinutes: 8 }
    })
    expect(s.due?.suggestion?.minutes).toBeLessThanOrEqual(8)
  })

  test('before a meeting: never, only when nearly full, or always', () => {
    const half = [iv('slaying', 0, null)]
    const meeting = [ev('meeting', 45, 90)]
    expect(state(35, half, meeting).due).toBeNull()
    expect(state(35, half, meeting, { ...smart, breakBeforeMeeting: 'always' }).due?.reason).toBe(
      'before-meeting'
    )
    const nearly = [iv('slaying', 0, null)]
    expect(
      state(56, nearly, [ev('meeting', 64, 90)], { ...smart, breakBeforeMeeting: 'never' }).due
    ).toBeNull()
  })

  test('⟳ swap: the other breaks that fit, the suggestion first', () => {
    const due = state(70, [iv('slaying', 0, null)]).due
    expect(due?.options[0]).toEqual(due?.suggestion)
    expect(due?.options.map((o) => o.break.id)).toEqual(['walk', 'nothing', 'stretch', 'eyes'])
  })

  test('not the break you just had', () => {
    const log = [iv('slaying', 0, 70), iv('break', 70, 84, 'walk'), iv('slaying', 84, null)]
    expect(state(154, log).due?.suggestion?.break.id).not.toBe('walk')
  })

  test('Later: nothing due until then', () => {
    expect(state(70, [iv('slaying', 0, null)], [], smart, { laterUntil: at(75) }).due).toBeNull()
    expect(state(76, [iv('slaying', 0, null)], [], smart, { laterUntil: at(75) }).due?.reason).toBe(
      'full'
    )
  })
})

describe('Pomodoro', () => {
  const pomo: RestSettings = { ...DEFAULT_REST_SETTINGS, rhythm: 'pomodoro' }

  test('the clock to the next break; due when it runs out, the slot as long as the break', () => {
    expect(state(10, [iv('slaying', 0, null)], [], pomo)).toMatchObject({
      level: null,
      untilBreakMs: 15 * MIN,
      due: null
    })
    const s = state(25, [iv('slaying', 0, null)], [], pomo)
    expect(s.due).toMatchObject({ reason: 'clock', budget: { minMinutes: 5, maxMinutes: 5 } })
    expect(s.due?.suggestion?.minutes).toBe(5)
  })

  test('the long one every 4th break', () => {
    const log = [
      iv('slaying', 0, null),
      iv('break', 25, 30, 'stretch'),
      iv('break', 55, 60, 'walk'),
      iv('break', 85, 90, 'nothing')
    ]
    expect(state(115, log, [], pomo).due).toMatchObject({
      reason: 'clock',
      budget: { targetMinutes: 15 }
    })
  })
})

describe('planned breaks (a rest event)', () => {
  test('due when it starts, its break and length; gone once a break was taken in it', () => {
    const plan = [ev('rest', 30, 40, 'walk')]
    const s = state(31, [iv('slaying', 0, null)], plan)
    expect(s.due).toMatchObject({ reason: 'planned', held: false })
    expect(s.due?.suggestion).toMatchObject({ break: { id: 'walk' }, minutes: 10 })
    expect(s.due?.options[0]?.break.id).toBe('walk')
    expect(s.due?.options.filter((o) => o.break.id === 'walk')).toHaveLength(1)
    const taken = [iv('slaying', 0, null), iv('break', 31, 32, 'walk')]
    expect(state(33, taken, plan).due).toBeNull()
  })
})

describe('the calendar', () => {
  test('now and next skip ignored events; warned warnMinutes before a meeting or a rest', () => {
    const events = [ev('ignore', 0, 600), ev('focus', 0, 20), ev('meeting', 28, 60)]
    const s = state(19, [iv('slaying', 0, null)], events)
    expect(s.now?.id).toBe('focus-0')
    expect(s.next?.id).toBe('meeting-28')
    expect(s.warn).toBe(true)
    expect(state(17, [iv('slaying', 0, null)], events).warn).toBe(false)
  })
})
