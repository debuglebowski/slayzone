import type {
  BreakBeforeMeeting,
  BreakShow,
  CalendarCondition,
  CalendarEventType,
  CalendarKind,
  CalendarResponse,
  ClassifiedEvent,
  RestRhythm,
  RestState
} from '@slayzone/rest'

export const RHYTHM_LABELS: Record<RestRhythm, string> = {
  off: 'Off',
  pomodoro: '🍅 Pomodoro',
  smart: '🔋 Smart'
}

export const SHOW_OPTIONS: ReadonlyArray<{ key: BreakShow; label: string }> = [
  { key: 'nudge', label: 'A nudge' },
  { key: 'after-task', label: 'After this task' },
  { key: 'right-away', label: 'Right away' }
]

export const BEFORE_MEETING_OPTIONS: ReadonlyArray<{ key: BreakBeforeMeeting; label: string }> = [
  { key: 'never', label: 'Never' },
  { key: 'nearly-full', label: 'If nearly due' },
  { key: 'always', label: 'Always' }
]

/** A length in minutes as shown: "20 s", "5 min", "1 h 30". */
export function minutesLabel(minutes: number): string {
  if (minutes < 1) return `${Math.round(minutes * 60)} s`
  const m = Math.round(minutes)
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  return m % 60 ? `${h} h ${m % 60}` : `${h} h`
}

/** A break's length range: "5 min", "3–8 min". */
export function rangeLabel(min: number, max: number): string {
  if (Math.abs(min - max) < 1e-9) return minutesLabel(min)
  if (min >= 1 && max < 60) return `${Math.round(min)}–${Math.round(max)} min`
  return `${minutesLabel(min)} – ${minutesLabel(max)}`
}

/** Minutes after midnight as "13:05". */
export const clockLabel = (minute: number): string =>
  `${String(Math.floor(minute / 60) % 24).padStart(2, '0')}:${String(Math.round(minute % 60)).padStart(2, '0')}`

/** Settings › Rest. */
export function openRestSettings(): void {
  window.dispatchEvent(
    new CustomEvent('open-settings', { detail: { kind: 'prefs', page: 'rest' } })
  )
}

const MINUTE = 60_000
/** The header names a next event only if it starts within this. */
export const NEXT_EVENT_WITHIN_MS = 8 * 60 * MINUTE

/** A time as the user's clock reads it: "13:05". */
export const localClock = (ms: number): string => {
  const d = new Date(ms)
  return clockLabel(d.getHours() * 60 + d.getMinutes())
}

/** An event as the header shows it (`headerEvent`). */
export interface HeaderEvent {
  event: ClassifiedEvent
  /** Going on now (else next). */
  current: boolean
  /** "until 11:45", "in 8 min", "at 15:00". */
  when: string
}

/**
 * The calendar event SuperSlay's header names: the meeting, focus time or rest going on
 * (until when), else the next one starting within `NEXT_EVENT_WITHIN_MS` (in how long,
 * or at what time from an hour off). Off and ignored events are not named.
 */
export function headerEvent(
  state: Pick<RestState, 'now' | 'next'> | null,
  now: number
): HeaderEvent | null {
  const named = (e: ClassifiedEvent | null): e is ClassifiedEvent =>
    !!e && (e.kind === 'meeting' || e.kind === 'focus' || e.kind === 'rest')
  const cur = state?.now ?? null
  if (named(cur) && cur.end > now)
    return { event: cur, current: true, when: `until ${localClock(cur.end)}` }
  const next = state?.next ?? null
  if (!named(next) || next.start - now > NEXT_EVENT_WITHIN_MS) return null
  const left = next.start - now
  const when =
    left < 30_000
      ? 'now'
      : left < 60 * MINUTE
        ? `in ${Math.max(1, Math.round(left / MINUTE))} min`
        : `at ${localClock(next.start)}`
  return { event: next, current: false, when }
}

// ── Calendar rules ──────────────────────────────────────────────────────────────

export const CALENDAR_KIND_LABELS: Record<CalendarKind, string> = {
  meeting: 'Meeting',
  focus: 'Focus',
  rest: 'Rest',
  off: 'Off',
  ignore: 'Ignore'
}

export const EVENT_TYPE_LABELS: Record<CalendarEventType, string> = {
  default: 'Event',
  focusTime: 'Focus time',
  outOfOffice: 'Out of office',
  workingLocation: 'Working location'
}

/** Google Calendar's event colors, by color id. */
export const EVENT_COLOR_LABELS: Record<string, string> = {
  '1': 'Lavender',
  '2': 'Sage',
  '3': 'Grape',
  '4': 'Flamingo',
  '5': 'Banana',
  '6': 'Tangerine',
  '7': 'Peacock',
  '8': 'Graphite',
  '9': 'Blueberry',
  '10': 'Basil',
  '11': 'Tomato'
}

/** The user's answer to an invitation, as a rule says it (null: their own event). */
export const RESPONSE_LABELS: ReadonlyArray<readonly [CalendarResponse, string]> = [
  ['accepted', 'I accepted'],
  ['tentative', 'I said maybe'],
  ['declined', 'I declined'],
  ['needsAction', "I haven't answered"],
  [null, 'my own event']
]

const TITLE_OPS = { is: 'is', 'starts-with': 'starts with', contains: 'contains' } as const

/** One condition, read out: `title starts with "Slay: focus"`. */
export function conditionLabel(
  c: CalendarCondition,
  calendarName: (id: string) => string = (id) => id
): string {
  switch (c.field) {
    case 'title':
      return `title ${TITLE_OPS[c.op]} “${c.value}”`
    case 'type':
      return `Google type is ${EVENT_TYPE_LABELS[c.value]}`
    case 'calendar':
      return `calendar is ${calendarName(c.value)}`
    case 'color':
      return `color is ${EVENT_COLOR_LABELS[c.value] ?? c.value}`
    case 'attendees':
      return `${c.op === 'at-least' ? 'at least' : 'at most'} ${c.value} other${c.value === 1 ? '' : 's'} invited`
    case 'response':
      return RESPONSE_LABELS.filter(([r]) => c.values.includes(r))
        .map(([, label]) => label)
        .join(' or ')
    case 'free':
      return 'shown as free'
    case 'all-day':
      return 'all day'
  }
}

/** A rule's conditions, read out (all must hold); none: anything. */
export const ruleLabel = (
  conditions: readonly CalendarCondition[],
  calendarName?: (id: string) => string
): string =>
  conditions.length
    ? conditions.map((c) => conditionLabel(c, calendarName)).join(' · ')
    : 'anything'
