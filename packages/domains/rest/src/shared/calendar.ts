import type {
  BreakDef,
  CalendarCondition,
  CalendarEvent,
  CalendarRule,
  ClassifiedEvent
} from './types'

const norm = (s: string): string => s.trim().toLowerCase()

function holds(c: CalendarCondition, e: CalendarEvent): boolean {
  switch (c.field) {
    case 'title': {
      const title = norm(e.title)
      const value = norm(c.value)
      if (c.op === 'is') return title === value
      if (c.op === 'starts-with') return title.startsWith(value)
      return title.includes(value)
    }
    case 'type':
      return e.type === c.value
    case 'calendar':
      return e.calendarId === c.value
    case 'color':
      return e.color === c.value
    case 'attendees':
      return c.op === 'at-least' ? e.attendees >= c.value : e.attendees <= c.value
    case 'response':
      return c.values.includes(e.response)
    case 'free':
      return e.free
    case 'all-day':
      return e.allDay
  }
}

/**
 * What an event is to Slay Mode. Titled a break's calendar name: that break, planned
 * (a rest). Else the first rule whose conditions all hold. Else a meeting.
 */
export function classifyEvent(
  event: CalendarEvent,
  rules: readonly CalendarRule[],
  breaks: readonly BreakDef[]
): ClassifiedEvent {
  const title = norm(event.title)
  const planned = breaks.find((b) => b.enabled && b.calendarName && norm(b.calendarName) === title)
  if (planned) return { ...event, kind: 'rest', breakId: planned.id }
  const rule = rules.find((r) => r.conditions.every((c) => holds(c, event)))
  return { ...event, kind: rule?.kind ?? 'meeting', breakId: null }
}

/** Every event classified, in start order. */
export function classifyEvents(
  events: readonly CalendarEvent[],
  rules: readonly CalendarRule[],
  breaks: readonly BreakDef[]
): ClassifiedEvent[] {
  return events
    .map((e) => classifyEvent(e, rules, breaks))
    .sort((a, b) => a.start - b.start || a.end - b.end)
}

/** What a Google OAuth client ID looks like (the Google app saved in Settings). */
export const GOOGLE_CLIENT_ID_RE = /^[\w.-]+\.apps\.googleusercontent\.com$/
