/**
 * The calendar event SuperSlay's header names: the one going on, else the next soon.
 */
import { describe, expect, it } from 'vitest'
import type { ClassifiedEvent } from '@slayzone/rest'
import { DEFAULT_CALENDAR_RULES } from '@slayzone/rest'
import { conditionLabel, headerEvent, localClock, ruleLabel } from './restLabels'

const MIN = 60_000
const NOW = new Date(2026, 11, 11, 10, 0).getTime()
const ev = (patch: Partial<ClassifiedEvent>): ClassifiedEvent => ({
  id: 'e',
  title: 'Design review',
  start: NOW + 8 * MIN,
  end: NOW + 38 * MIN,
  type: 'default',
  calendarId: 'c',
  color: null,
  attendees: 3,
  response: 'accepted',
  free: false,
  allDay: false,
  kind: 'meeting',
  breakId: null,
  ...patch
})

describe('headerEvent', () => {
  it('names the next one: in minutes within the hour, else at its time', () => {
    expect(headerEvent({ now: null, next: ev({}) }, NOW)).toMatchObject({
      current: false,
      when: 'in 8 min'
    })
    const later = ev({ start: NOW + 90 * MIN })
    expect(headerEvent({ now: null, next: later }, NOW)?.when).toBe(`at ${localClock(later.start)}`)
    expect(headerEvent({ now: null, next: ev({ start: NOW + 10_000 }) }, NOW)?.when).toBe('now')
  })

  it('the one going on first, until when it ends', () => {
    const cur = ev({ id: 'now', kind: 'focus', start: NOW - MIN, end: NOW + 45 * MIN })
    expect(headerEvent({ now: cur, next: ev({}) }, NOW)).toMatchObject({
      event: { id: 'now' },
      current: true,
      when: `until ${localClock(cur.end)}`
    })
  })

  it('names no Off event, nothing far off, nothing without a state', () => {
    expect(headerEvent({ now: ev({ kind: 'off', start: NOW - MIN }), next: null }, NOW)).toBeNull()
    expect(headerEvent({ now: null, next: ev({ start: NOW + 9 * 60 * MIN }) }, NOW)).toBeNull()
    expect(headerEvent(null, NOW)).toBeNull()
  })
})

describe('rule labels', () => {
  it('reads every condition out', () => {
    expect(DEFAULT_CALENDAR_RULES.map((r) => ruleLabel(r.conditions))).toEqual([
      'title starts with “Slay: focus”',
      'title starts with “Slay: rest”',
      'Google type is Out of office',
      'I declined',
      'Google type is Working location',
      'all day',
      'shown as free',
      'Google type is Focus time',
      'title contains “lunch”'
    ])
    expect(conditionLabel({ field: 'attendees', op: 'at-least', value: 1 })).toBe(
      'at least 1 other invited'
    )
    expect(conditionLabel({ field: 'response', values: ['needsAction', null] })).toBe(
      "I haven't answered or my own event"
    )
    expect(conditionLabel({ field: 'color', value: '11' })).toBe('color is Tomato')
    expect(
      conditionLabel({ field: 'calendar', value: 'team@x' }, (id) =>
        id === 'team@x' ? 'Team' : id
      )
    ).toBe('calendar is Team')
    expect(ruleLabel([])).toBe('anything')
  })
})
