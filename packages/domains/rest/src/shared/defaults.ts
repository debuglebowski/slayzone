import type { BreakDef, CalendarRule, PomodoroLevers, RestSettings, SmartLevers } from './types'

export const DEFAULT_POMODORO: PomodoroLevers = {
  workMinutes: 25,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  longEvery: 4
}

export const DEFAULT_SMART: SmartLevers = {
  fullAfterMinutes: 70,
  meetingSpeed: 0.5,
  awayAfterMinutes: 5
}

const plain = {
  steps: [],
  hours: null,
  sound: 'chime',
  enabled: true,
  movesYou: false
} as const satisfies Partial<BreakDef>

/** The breaks a new user starts with. */
export const DEFAULT_BREAKS: BreakDef[] = [
  {
    ...plain,
    id: 'eyes',
    name: 'Eye rest',
    icon: '👀',
    calendarName: 'Slay: eyes',
    minMinutes: 1 / 3,
    maxMinutes: 1 / 3,
    preferredMinutes: 1 / 3,
    steps: [{ label: 'Look at something far away', seconds: 20 }]
  },
  {
    ...plain,
    id: 'stretch',
    name: 'Stretch',
    icon: '🙆',
    calendarName: 'Slay: stretch',
    minMinutes: 3,
    maxMinutes: 8,
    preferredMinutes: 5
  },
  {
    ...plain,
    id: 'walk',
    name: 'Walk',
    icon: '🚶',
    calendarName: 'Slay: walk',
    minMinutes: 5,
    maxMinutes: 20,
    preferredMinutes: 10,
    movesYou: true
  },
  {
    ...plain,
    id: 'nothing',
    name: 'Do nothing',
    icon: '☁️',
    calendarName: 'Slay: rest',
    minMinutes: 5,
    maxMinutes: 15,
    preferredMinutes: 8
  }
]

/** Breaks offered to add with one click. */
export const BREAK_SUGGESTIONS: BreakDef[] = [
  {
    ...plain,
    id: 'breathe',
    name: 'Breathe',
    icon: '🫁',
    calendarName: 'Slay: breathe',
    minMinutes: 1,
    maxMinutes: 5,
    preferredMinutes: 2
  },
  {
    ...plain,
    id: 'workout',
    name: 'Workout',
    icon: '🏋️',
    calendarName: 'Slay: workout',
    minMinutes: 7,
    maxMinutes: 20,
    preferredMinutes: 12,
    movesYou: true
  },
  {
    ...plain,
    id: 'meditate',
    name: 'Meditate',
    icon: '🧘',
    calendarName: 'Slay: meditate',
    minMinutes: 5,
    maxMinutes: 20,
    preferredMinutes: 10
  },
  {
    ...plain,
    id: 'coffee',
    name: 'Coffee',
    icon: '☕',
    calendarName: 'Slay: coffee',
    minMinutes: 5,
    maxMinutes: 15,
    preferredMinutes: 10,
    movesYou: true
  },
  {
    ...plain,
    id: 'water',
    name: 'Drink water',
    icon: '💧',
    calendarName: null,
    minMinutes: 1,
    maxMinutes: 3,
    preferredMinutes: 1,
    movesYou: true
  },
  {
    ...plain,
    id: 'outside',
    name: 'Outside',
    icon: '🌳',
    calendarName: 'Slay: outside',
    minMinutes: 10,
    maxMinutes: 30,
    preferredMinutes: 15,
    movesYou: true
  },
  {
    ...plain,
    id: 'lunch',
    name: 'Lunch',
    icon: '🍽',
    calendarName: 'Lunch',
    minMinutes: 30,
    maxMinutes: 60,
    preferredMinutes: 45,
    hours: { from: 11 * 60, to: 14 * 60 }
  }
]

/**
 * The calendar rules a new user starts with, first match wins: the `Slay:` titles,
 * out of office, then what is not really yours (declined, working location, all-day,
 * shown as free), Google's focus time, lunch. Anything else is a meeting.
 */
export const DEFAULT_CALENDAR_RULES: CalendarRule[] = [
  {
    id: 'slay-focus',
    conditions: [{ field: 'title', op: 'starts-with', value: 'Slay: focus' }],
    kind: 'focus'
  },
  {
    id: 'slay-rest',
    conditions: [{ field: 'title', op: 'starts-with', value: 'Slay: rest' }],
    kind: 'rest'
  },
  { id: 'out-of-office', conditions: [{ field: 'type', value: 'outOfOffice' }], kind: 'off' },
  { id: 'declined', conditions: [{ field: 'response', values: ['declined'] }], kind: 'ignore' },
  {
    id: 'working-location',
    conditions: [{ field: 'type', value: 'workingLocation' }],
    kind: 'ignore'
  },
  { id: 'all-day', conditions: [{ field: 'all-day' }], kind: 'ignore' },
  { id: 'free', conditions: [{ field: 'free' }], kind: 'ignore' },
  { id: 'focus-time', conditions: [{ field: 'type', value: 'focusTime' }], kind: 'focus' },
  { id: 'lunch', conditions: [{ field: 'title', op: 'contains', value: 'lunch' }], kind: 'rest' }
]

export const DEFAULT_REST_SETTINGS: RestSettings = {
  rhythm: 'smart',
  pomodoro: DEFAULT_POMODORO,
  smart: DEFAULT_SMART,
  show: 'nudge',
  breakBeforeMeeting: 'nearly-full',
  warnMinutes: 10,
  breaks: DEFAULT_BREAKS,
  calendarRules: DEFAULT_CALENDAR_RULES
}
