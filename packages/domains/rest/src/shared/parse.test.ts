import { describe, expect, it } from 'vitest'
import { DEFAULT_BREAKS, DEFAULT_CALENDAR_RULES, DEFAULT_REST_SETTINGS } from './defaults'
import { parseBreak, parseRestSettings, REST_LIMITS, restFromLegacySession } from './parse'

describe('parseRestSettings', () => {
  it('nothing saved: the defaults', () => {
    expect(parseRestSettings(undefined)).toEqual(DEFAULT_REST_SETTINGS)
    expect(parseRestSettings('junk')).toEqual(DEFAULT_REST_SETTINGS)
  })

  it('keeps every valid value', () => {
    const saved = {
      rhythm: 'pomodoro',
      pomodoro: { workMinutes: 50, shortBreakMinutes: 10, longBreakMinutes: 30, longEvery: 3 },
      smart: { fullAfterMinutes: 90, meetingSpeed: 0.25, awayAfterMinutes: 10 },
      show: 'after-task',
      breakBeforeMeeting: 'always',
      warnMinutes: 5,
      breaks: [DEFAULT_BREAKS[1]],
      calendarRules: [DEFAULT_CALENDAR_RULES[0]]
    }
    expect(parseRestSettings(saved)).toEqual(saved)
  })

  it('an unknown or out-of-range value: its default, or clamped into range', () => {
    const parsed = parseRestSettings({
      rhythm: 'sometimes',
      pomodoro: { workMinutes: 1000, shortBreakMinutes: 'x', longBreakMinutes: 0, longEvery: 2.6 },
      smart: { fullAfterMinutes: 5, meetingSpeed: 3, awayAfterMinutes: -1 },
      show: 'loud',
      breakBeforeMeeting: 'maybe',
      warnMinutes: 99
    })
    expect(parsed.rhythm).toBe('smart')
    expect(parsed.pomodoro).toEqual({
      workMinutes: REST_LIMITS.workMinutes.max,
      shortBreakMinutes: 5,
      longBreakMinutes: REST_LIMITS.longBreakMinutes.min,
      longEvery: 3
    })
    expect(parsed.smart).toEqual({
      fullAfterMinutes: REST_LIMITS.fullAfterMinutes.min,
      meetingSpeed: 1,
      awayAfterMinutes: REST_LIMITS.awayAfterMinutes.min
    })
    expect(parsed.show).toBe('nudge')
    expect(parsed.breakBeforeMeeting).toBe('nearly-full')
    expect(parsed.warnMinutes).toBe(REST_LIMITS.warnMinutes.max)
  })

  it('no breaks left is a choice; a broken list: the defaults', () => {
    expect(parseRestSettings({ breaks: [] }).breaks).toEqual([])
    expect(parseRestSettings({ breaks: 'x' }).breaks).toEqual(DEFAULT_BREAKS)
    expect(parseRestSettings({ calendarRules: [] }).calendarRules).toEqual([])
    expect(parseRestSettings({ calendarRules: 3 }).calendarRules).toEqual(DEFAULT_CALENDAR_RULES)
  })

  it('drops broken breaks and a second break with the same id', () => {
    const ok = DEFAULT_BREAKS[0]
    expect(
      parseRestSettings({ breaks: [ok, { ...ok, name: 'Again' }, { id: 'x' }, 7] }).breaks
    ).toEqual([ok])
  })

  it('drops broken calendar rules and conditions', () => {
    const rules = parseRestSettings({
      calendarRules: [
        { id: 'a', kind: 'focus', conditions: [{ field: 'title', op: 'is', value: 'Deep' }] },
        { id: 'b', kind: 'party', conditions: [] },
        {
          id: 'c',
          kind: 'ignore',
          conditions: [
            { field: 'attendees', op: 'at-least', value: 3 },
            { field: 'attendees', op: 'about', value: 3 },
            { field: 'type', value: 'birthday' },
            { field: 'response', values: ['declined', null, 'nope'] },
            { field: 'free' },
            { field: 'calendar', value: 'work@x' },
            { field: 'color', value: '5' },
            { field: 'all-day' }
          ]
        }
      ]
    }).calendarRules
    expect(rules).toEqual([
      { id: 'a', kind: 'focus', conditions: [{ field: 'title', op: 'is', value: 'Deep' }] },
      {
        id: 'c',
        kind: 'ignore',
        conditions: [
          { field: 'attendees', op: 'at-least', value: 3 },
          { field: 'response', values: ['declined', null] },
          { field: 'free' },
          { field: 'calendar', value: 'work@x' },
          { field: 'color', value: '5' },
          { field: 'all-day' }
        ]
      }
    ])
  })
})

describe('parseBreak', () => {
  it('a valid break as it is', () => {
    for (const b of DEFAULT_BREAKS) expect(parseBreak(b)).toEqual(b)
  })

  it('needs an id and a name', () => {
    expect(parseBreak({ ...DEFAULT_BREAKS[1], id: '' })).toBeNull()
    expect(parseBreak({ ...DEFAULT_BREAKS[1], name: '  ' })).toBeNull()
  })

  it('lengths in range and in order: min ≤ preferred ≤ max', () => {
    const b = parseBreak({
      ...DEFAULT_BREAKS[1],
      minMinutes: 20,
      maxMinutes: 10,
      preferredMinutes: 99
    })
    expect(b).toMatchObject({ minMinutes: 10, maxMinutes: 20, preferredMinutes: 20 })
    expect(
      parseBreak({ ...DEFAULT_BREAKS[1], minMinutes: 0, maxMinutes: 9999, preferredMinutes: 'x' })
    ).toMatchObject({
      minMinutes: REST_LIMITS.breakMinutes.min,
      maxMinutes: REST_LIMITS.breakMinutes.max,
      preferredMinutes: REST_LIMITS.breakMinutes.min
    })
  })

  it('an empty calendar name is none; bad hours, steps and sound fall back', () => {
    const b = parseBreak({
      ...DEFAULT_BREAKS[1],
      calendarName: '  ',
      hours: { from: -1, to: 'x' },
      steps: [{ label: 'Breathe in', seconds: 4 }, { label: 'x', seconds: 0 }, 'y'],
      sound: 'gong',
      enabled: 'yes',
      movesYou: 1
    })
    expect(b).toMatchObject({
      calendarName: null,
      hours: null,
      steps: [{ label: 'Breathe in', seconds: 4 }],
      sound: 'chime',
      enabled: true,
      movesYou: false
    })
  })
})

describe('restFromLegacySession: the session length before rhythms', () => {
  it('no limit: rhythm off', () => {
    expect(restFromLegacySession(0)).toMatchObject({ rhythm: 'off' })
  })

  it('a length: Pomodoro with that much work', () => {
    const rest = restFromLegacySession(50)
    expect(rest.rhythm).toBe('pomodoro')
    expect(rest.pomodoro.workMinutes).toBe(50)
    expect(rest.show).toBe('nudge')
  })

  it('nothing saved: the defaults', () => {
    expect(restFromLegacySession(undefined)).toEqual(DEFAULT_REST_SETTINGS)
    expect(restFromLegacySession('x')).toEqual(DEFAULT_REST_SETTINGS)
  })
})
