import { describe, expect, test } from 'vitest'
import { classifyEvent, classifyEvents } from './calendar'
import { DEFAULT_BREAKS, DEFAULT_CALENDAR_RULES } from './defaults'
import type { BreakDef, CalendarEvent, CalendarRule } from './types'

const T = Date.parse('2026-12-11T10:00:00Z')
const event = (patch: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id: 'e1',
  title: 'Design review',
  start: T,
  end: T + 45 * 60_000,
  type: 'default',
  calendarId: 'primary',
  color: null,
  attendees: 3,
  response: 'accepted',
  free: false,
  allDay: false,
  ...patch
})
const walk: BreakDef = {
  ...DEFAULT_BREAKS.find((b) => b.id === 'walk')!,
  calendarName: 'Slay: walk'
}

describe('classifyEvent', () => {
  test('no rule matches: a meeting', () => {
    expect(classifyEvent(event(), [], [])).toMatchObject({ kind: 'meeting', breakId: null })
  })

  test('the first rule whose conditions all hold wins', () => {
    const rules: CalendarRule[] = [
      {
        id: 'a',
        conditions: [
          { field: 'title', op: 'contains', value: 'review' },
          { field: 'attendees', op: 'at-most', value: 1 }
        ],
        kind: 'off'
      },
      {
        id: 'b',
        conditions: [{ field: 'title', op: 'starts-with', value: 'design' }],
        kind: 'focus'
      },
      { id: 'c', conditions: [], kind: 'rest' }
    ]
    expect(classifyEvent(event(), rules, []).kind).toBe('focus')
    expect(classifyEvent(event({ attendees: 0 }), rules, []).kind).toBe('off')
    expect(classifyEvent(event({ title: 'Standup' }), rules, []).kind).toBe('rest')
  })

  test('title matching ignores case and outer spaces', () => {
    const rule = (op: 'is' | 'starts-with' | 'contains', value: string): CalendarRule[] => [
      { id: 'r', conditions: [{ field: 'title', op, value }], kind: 'focus' }
    ]
    expect(
      classifyEvent(event({ title: '  Slay: Focus ' }), rule('is', 'slay: focus'), []).kind
    ).toBe('focus')
    expect(
      classifyEvent(event({ title: 'Slay: focus · api' }), rule('is', 'slay: focus'), []).kind
    ).toBe('meeting')
    expect(
      classifyEvent(event({ title: 'SLAY: focus · api' }), rule('starts-with', 'Slay: focus'), [])
        .kind
    ).toBe('focus')
    expect(classifyEvent(event({ title: 'Team LUNCH' }), rule('contains', 'lunch'), []).kind).toBe(
      'focus'
    )
  })

  test('type, calendar, color, response, free and all-day conditions', () => {
    const one = (c: CalendarRule['conditions'][number]): CalendarRule[] => [
      { id: 'r', conditions: [c], kind: 'off' }
    ]
    expect(
      classifyEvent(
        event({ type: 'outOfOffice' }),
        one({ field: 'type', value: 'outOfOffice' }),
        []
      ).kind
    ).toBe('off')
    expect(
      classifyEvent(event({ calendarId: 'work' }), one({ field: 'calendar', value: 'work' }), [])
        .kind
    ).toBe('off')
    expect(classifyEvent(event({ color: '5' }), one({ field: 'color', value: '5' }), []).kind).toBe(
      'off'
    )
    expect(
      classifyEvent(
        event({ response: 'declined' }),
        one({ field: 'response', values: ['declined'] }),
        []
      ).kind
    ).toBe('off')
    expect(
      classifyEvent(event({ response: null }), one({ field: 'response', values: [null] }), []).kind
    ).toBe('off')
    expect(classifyEvent(event({ free: true }), one({ field: 'free' }), []).kind).toBe('off')
    expect(classifyEvent(event({ allDay: true }), one({ field: 'all-day' }), []).kind).toBe('off')
    expect(classifyEvent(event(), one({ field: 'all-day' }), []).kind).toBe('meeting')
  })

  test("an event titled a break's calendar name is that break, planned, before any rule", () => {
    const rules: CalendarRule[] = [{ id: 'r', conditions: [], kind: 'focus' }]
    expect(classifyEvent(event({ title: ' slay: WALK ' }), rules, [walk])).toMatchObject({
      kind: 'rest',
      breakId: 'walk'
    })
  })

  test('a switched-off break is no calendar name', () => {
    expect(
      classifyEvent(event({ title: 'Slay: walk' }), [], [{ ...walk, enabled: false }]).breakId
    ).toBeNull()
  })
})

describe('the default rules', () => {
  const kind = (patch: Partial<CalendarEvent>) =>
    classifyEvent(event(patch), DEFAULT_CALENDAR_RULES, []).kind

  test('Slay: focus / Slay: rest titles, Google focus time, lunch, out of office', () => {
    expect(kind({ title: 'Slay: focus · auth' })).toBe('focus')
    expect(kind({ title: 'Slay: rest' })).toBe('rest')
    expect(kind({ type: 'focusTime', title: 'Deep work' })).toBe('focus')
    expect(kind({ title: 'Lunch with Sam' })).toBe('rest')
    expect(kind({ type: 'outOfOffice', title: 'Vacation' })).toBe('off')
  })

  test('declined, free and all-day events are ignored; anything else is a meeting', () => {
    expect(kind({ response: 'declined' })).toBe('ignore')
    expect(kind({ free: true })).toBe('ignore')
    expect(kind({ allDay: true })).toBe('ignore')
    expect(kind({ type: 'workingLocation' })).toBe('ignore')
    expect(kind({})).toBe('meeting')
  })
})

test('classifyEvents keeps the events in start order', () => {
  const later = event({ id: 'b', start: T + 3_600_000, end: T + 7_200_000 })
  expect(classifyEvents([later, event()], [], []).map((e) => e.id)).toEqual(['e1', 'b'])
})
