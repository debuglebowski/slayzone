/**
 * The rest model's words. Times are epoch milliseconds; lengths the user sets are
 * minutes, as the settings show them.
 */

/** How SuperSlay paces breaks: none, a fixed clock, or the rest meter. */
export type RestRhythm = 'off' | 'pomodoro' | 'smart'

export interface PomodoroLevers {
  /** Slaying minutes before a break is due. */
  workMinutes: number
  shortBreakMinutes: number
  longBreakMinutes: number
  /** Every Nth break is the long one. */
  longEvery: number
}

export interface SmartLevers {
  /** Minutes of slaying that take the meter from empty to full. */
  fullAfterMinutes: number
  /** How fast slaying fills the meter during a meeting, 0–1 (0.5: half speed). */
  meetingSpeed: number
  /** Idle this long (or longer) counts as being away: it rests you. */
  awayAfterMinutes: number
}

/** Before a meeting, when a break comes early: never, when the meter is nearly full, always. */
export type BreakBeforeMeeting = 'never' | 'nearly-full' | 'always'

export interface BreakStep {
  label: string
  seconds: number
}

/** One kind of break the user takes. */
export interface BreakDef {
  id: string
  name: string
  icon: string
  /** A calendar event titled this (case and outer spaces ignored) is this break, planned. */
  calendarName: string | null
  minMinutes: number
  maxMinutes: number
  preferredMinutes: number
  /** Gets you moving: picked when you have sat still for long. */
  movesYou: boolean
  /** Guided steps; none: just a timer. */
  steps: BreakStep[]
  /** Only offered between these local times (minutes after midnight); null: any time. */
  hours: { from: number; to: number } | null
  sound: 'chime' | 'none'
  enabled: boolean
}

// ── Calendar ────────────────────────────────────────────────────────────────────

/** Google Calendar's event types the model tells apart. */
export type CalendarEventType = 'default' | 'focusTime' | 'outOfOffice' | 'workingLocation'

/** How the user answered an invitation; null: their own event. */
export type CalendarResponse = 'accepted' | 'tentative' | 'declined' | 'needsAction' | null

export interface CalendarEvent {
  id: string
  title: string
  start: number
  end: number
  type: CalendarEventType
  calendarId: string
  /** The event's color id, as the calendar gives it; null: the calendar's color. */
  color: string | null
  /** Other people invited (the user not counted). */
  attendees: number
  response: CalendarResponse
  /** Shown as free (Google's "transparent"), not busy. */
  free: boolean
  allDay: boolean
}

/** What a calendar event is to SuperSlay. Fixed: the user's rules pick one per event. */
export type CalendarKind = 'meeting' | 'focus' | 'rest' | 'off' | 'ignore'

export type CalendarCondition =
  | { field: 'title'; op: 'is' | 'starts-with' | 'contains'; value: string }
  | { field: 'type'; value: CalendarEventType }
  | { field: 'calendar'; value: string }
  | { field: 'color'; value: string }
  | { field: 'attendees'; op: 'at-least' | 'at-most'; value: number }
  /** The user's answer is one of these (null in the list: their own event). */
  | { field: 'response'; values: CalendarResponse[] }
  | { field: 'free' }
  | { field: 'all-day' }

/** Every condition holds (an empty list: always) → the event is this kind. */
export interface CalendarRule {
  id: string
  conditions: CalendarCondition[]
  kind: CalendarKind
}

/** An event with what it is to SuperSlay; a planned break names its break. */
export interface ClassifiedEvent extends CalendarEvent {
  kind: CalendarKind
  breakId: string | null
}

// ── What happened ───────────────────────────────────────────────────────────────

/**
 * What the user did, as the hub logs it. `end` null: still going (until `now`).
 * `slaying`: SuperSlay open. `break`: a break taken. `away`: the computer idle.
 */
export interface RestInterval {
  kind: 'slaying' | 'break' | 'away'
  start: number
  end: number | null
  /** A break: which one was taken; null: a plain timer. */
  breakId?: string | null
}

// ── Settings ────────────────────────────────────────────────────────────────────

/** How a due break shows: a pill to take or leave, the break screen after this task, or at once. */
export type BreakShow = 'nudge' | 'after-task' | 'right-away'

/** The user's rest settings: one set per user. */
export interface RestSettings {
  rhythm: RestRhythm
  pomodoro: PomodoroLevers
  smart: SmartLevers
  show: BreakShow
  breakBeforeMeeting: BreakBeforeMeeting
  /** Minutes before a meeting (or a planned rest) SuperSlay says it is coming. */
  warnMinutes: number
  breaks: BreakDef[]
  calendarRules: CalendarRule[]
}
