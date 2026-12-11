import { DEFAULT_BREAKS, DEFAULT_CALENDAR_RULES, DEFAULT_REST_SETTINGS } from './defaults'
import type {
  BreakBeforeMeeting,
  BreakDef,
  BreakShow,
  BreakStep,
  CalendarCondition,
  CalendarEventType,
  CalendarKind,
  CalendarResponse,
  CalendarRule,
  PomodoroLevers,
  RestRhythm,
  RestSettings,
  SmartLevers
} from './types'

interface Range {
  min: number
  max: number
}

/** What each lever may be set to; a saved value outside is clamped in. */
export const REST_LIMITS = {
  workMinutes: { min: 5, max: 180 },
  shortBreakMinutes: { min: 1, max: 30 },
  longBreakMinutes: { min: 5, max: 60 },
  longEvery: { min: 2, max: 8 },
  fullAfterMinutes: { min: 20, max: 240 },
  meetingSpeed: { min: 0, max: 1 },
  awayAfterMinutes: { min: 1, max: 30 },
  warnMinutes: { min: 0, max: 30 },
  /** A break's length: 20 s (an eye rest) to 2 h. */
  breakMinutes: { min: 1 / 3, max: 120 },
  stepSeconds: { min: 1, max: 3600 }
} as const satisfies Record<string, Range>

export const REST_RHYTHMS: readonly RestRhythm[] = ['off', 'pomodoro', 'smart']
export const BREAK_SHOWS: readonly BreakShow[] = ['nudge', 'after-task', 'right-away']
export const BREAK_BEFORE_MEETING: readonly BreakBeforeMeeting[] = [
  'never',
  'nearly-full',
  'always'
]
export const CALENDAR_KINDS: readonly CalendarKind[] = ['meeting', 'focus', 'rest', 'off', 'ignore']
const EVENT_TYPES: readonly CalendarEventType[] = [
  'default',
  'focusTime',
  'outOfOffice',
  'workingLocation'
]
const RESPONSES: readonly CalendarResponse[] = [
  'accepted',
  'tentative',
  'declined',
  'needsAction',
  null
]

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const oneOf = <T>(list: readonly T[], v: unknown, fallback: T): T =>
  list.includes(v as T) ? (v as T) : fallback

/** `v` if the list has it; else null. */
const pick = <T>(list: readonly T[], v: unknown): T | null =>
  list.includes(v as T) ? (v as T) : null

const clamp = (v: number, r: Range): number => Math.min(r.max, Math.max(r.min, v))

/** A number in range (clamped); not a number: the fallback. Whole numbers when `whole`. */
function num(v: unknown, r: Range, fallback: number, whole = true): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback
  return clamp(whole ? Math.round(v) : v, r)
}

const text = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : null

function parsePomodoro(v: unknown): PomodoroLevers {
  const d = DEFAULT_REST_SETTINGS.pomodoro
  const o = isRecord(v) ? v : {}
  return {
    workMinutes: num(o.workMinutes, REST_LIMITS.workMinutes, d.workMinutes),
    shortBreakMinutes: num(o.shortBreakMinutes, REST_LIMITS.shortBreakMinutes, d.shortBreakMinutes),
    longBreakMinutes: num(o.longBreakMinutes, REST_LIMITS.longBreakMinutes, d.longBreakMinutes),
    longEvery: num(o.longEvery, REST_LIMITS.longEvery, d.longEvery)
  }
}

function parseSmart(v: unknown): SmartLevers {
  const d = DEFAULT_REST_SETTINGS.smart
  const o = isRecord(v) ? v : {}
  return {
    fullAfterMinutes: num(o.fullAfterMinutes, REST_LIMITS.fullAfterMinutes, d.fullAfterMinutes),
    meetingSpeed: num(o.meetingSpeed, REST_LIMITS.meetingSpeed, d.meetingSpeed, false),
    awayAfterMinutes: num(o.awayAfterMinutes, REST_LIMITS.awayAfterMinutes, d.awayAfterMinutes)
  }
}

function parseStep(v: unknown): BreakStep | null {
  if (!isRecord(v)) return null
  const label = text(v.label)
  if (!label || typeof v.seconds !== 'number' || !(v.seconds >= 1)) return null
  return { label, seconds: num(v.seconds, REST_LIMITS.stepSeconds, 1) }
}

const minuteOfDay = (v: unknown): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 24 * 60 ? v : null

/** A saved break, checked; null without an id or a name. Lengths kept min ≤ preferred ≤ max. */
export function parseBreak(v: unknown): BreakDef | null {
  if (!isRecord(v)) return null
  const id = text(v.id)
  const name = text(v.name)
  if (!id || !name) return null
  const r = REST_LIMITS.breakMinutes
  const a = num(v.minMinutes, r, r.min, false)
  const b = num(v.maxMinutes, r, a, false)
  const [lo, hi] = a <= b ? [a, b] : [b, a]
  const from = isRecord(v.hours) ? minuteOfDay(v.hours.from) : null
  const to = isRecord(v.hours) ? minuteOfDay(v.hours.to) : null
  return {
    id,
    name,
    icon: typeof v.icon === 'string' ? v.icon : '',
    calendarName: text(v.calendarName),
    minMinutes: lo,
    maxMinutes: hi,
    preferredMinutes: clamp(num(v.preferredMinutes, r, lo, false), { min: lo, max: hi }),
    movesYou: v.movesYou === true,
    steps: Array.isArray(v.steps) ? v.steps.flatMap((s) => parseStep(s) ?? []) : [],
    hours: from !== null && to !== null && from !== to ? { from, to } : null,
    sound: v.sound === 'none' ? 'none' : 'chime',
    enabled: v.enabled !== false
  }
}

function parseCondition(v: unknown): CalendarCondition | null {
  if (!isRecord(v)) return null
  switch (v.field) {
    case 'title': {
      const value = text(v.value)
      const op = pick(['is', 'starts-with', 'contains'] as const, v.op)
      return value && op ? { field: 'title', op, value } : null
    }
    case 'type':
      return EVENT_TYPES.includes(v.value as CalendarEventType)
        ? { field: 'type', value: v.value as CalendarEventType }
        : null
    case 'calendar':
    case 'color': {
      const value = text(v.value)
      return value ? { field: v.field, value } : null
    }
    case 'attendees': {
      const op = pick(['at-least', 'at-most'] as const, v.op)
      return op && typeof v.value === 'number' && v.value >= 0
        ? { field: 'attendees', op, value: Math.round(v.value) }
        : null
    }
    case 'response': {
      const values = Array.isArray(v.values)
        ? RESPONSES.filter((r) => (v.values as unknown[]).includes(r))
        : []
      return values.length ? { field: 'response', values } : null
    }
    case 'free':
    case 'all-day':
      return { field: v.field }
    default:
      return null
  }
}

function parseRule(v: unknown): CalendarRule | null {
  if (!isRecord(v)) return null
  const id = text(v.id)
  if (!id || !CALENDAR_KINDS.includes(v.kind as CalendarKind)) return null
  return {
    id,
    kind: v.kind as CalendarKind,
    conditions: Array.isArray(v.conditions)
      ? v.conditions.flatMap((c) => parseCondition(c) ?? [])
      : []
  }
}

/** A list of things with ids, each checked, the first of an id kept; not a list: the fallback. */
function parseList<T extends { id: string }>(
  v: unknown,
  parse: (x: unknown) => T | null,
  fallback: T[]
): T[] {
  if (!Array.isArray(v)) return fallback
  const seen = new Set<string>()
  const out: T[] = []
  for (const x of v) {
    const item = parse(x)
    if (!item || seen.has(item.id)) continue
    seen.add(item.id)
    out.push(item)
  }
  return out
}

/** The saved rest settings, every value checked; missing or broken: its default. */
export function parseRestSettings(raw: unknown): RestSettings {
  const d = DEFAULT_REST_SETTINGS
  if (!isRecord(raw)) return d
  return {
    rhythm: oneOf(REST_RHYTHMS, raw.rhythm, d.rhythm),
    pomodoro: parsePomodoro(raw.pomodoro),
    smart: parseSmart(raw.smart),
    show: oneOf(BREAK_SHOWS, raw.show, d.show),
    breakBeforeMeeting: oneOf(BREAK_BEFORE_MEETING, raw.breakBeforeMeeting, d.breakBeforeMeeting),
    warnMinutes: num(raw.warnMinutes, REST_LIMITS.warnMinutes, d.warnMinutes),
    breaks: parseList(raw.breaks, parseBreak, DEFAULT_BREAKS),
    calendarRules: parseList(raw.calendarRules, parseRule, DEFAULT_CALENDAR_RULES)
  }
}

/**
 * Rest settings for a user who set a session length before rhythms: No limit → Off; a
 * length → Pomodoro with that much work. Nothing saved: the defaults.
 */
export function restFromLegacySession(sessionMinutes: unknown): RestSettings {
  const d = DEFAULT_REST_SETTINGS
  if (typeof sessionMinutes !== 'number' || !Number.isFinite(sessionMinutes)) return d
  if (sessionMinutes <= 0) return { ...d, rhythm: 'off' }
  return {
    ...d,
    rhythm: 'pomodoro',
    pomodoro: {
      ...d.pomodoro,
      workMinutes: num(sessionMinutes, REST_LIMITS.workMinutes, d.pomodoro.workMinutes)
    }
  }
}
