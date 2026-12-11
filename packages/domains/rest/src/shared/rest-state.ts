import { meterFullAt, meterLevel, RECOVERY_RATIO } from './meter'
import { rankBreaks, type BreakBudget, type PickContext, type PickedBreak } from './pick-break'
import { pomodoroState } from './pomodoro'
import { covers, isAway, MIN, settle } from './timeline'
import type { ClassifiedEvent, RestInterval, RestRhythm, RestSettings } from './types'

/** “Nearly full”: the meter (or the Pomodoro clock) this far along. */
export const NEARLY_FULL = 0.75
/** A meeting starting within this many minutes brings a nearly due break forward. */
export const PULL_FORWARD_MINUTES = 15
/** With no meeting ahead, a Smart break is at most this long. */
const SMART_MAX_MINUTES = 60

export interface RestStateInput {
  settings: RestSettings
  intervals: readonly RestInterval[]
  /** The calendar, classified (`classifyEvents`). */
  events: readonly ClassifiedEvent[]
  now: number
  /** Local time, minutes after midnight. */
  localMinute: number
  /** “Later” pressed: no break due until then. */
  laterUntil: number | null
}

/** Why a break is due: planned in the calendar, the meter full, the clock out, a meeting soon. */
export type DueReason = 'planned' | 'full' | 'clock' | 'before-meeting'

export interface DueBreak {
  reason: DueReason
  budget: BreakBudget
  /** The break to offer; null: none of yours fits (a plain timer). */
  suggestion: PickedBreak | null
  /** The breaks to offer, `suggestion` first: what ⟳ swap goes through. */
  options: PickedBreak[]
  /** In a meeting or focus time: not shown until it ends. */
  held: boolean
}

export interface RestState {
  rhythm: RestRhythm
  /** Smart: how full the meter is; else null. */
  level: number | null
  /** Until the next break is due (Smart: if you keep slaying); null: Off, or not within a day. */
  untilBreakMs: number | null
  due: DueBreak | null
  /** The calendar event going on now, and the next one (ignored ones left out). */
  now: ClassifiedEvent | null
  next: ClassifiedEvent | null
  /** The next one is a meeting or a rest, starting within `warnMinutes`. */
  warn: boolean
}

const blocks = (e: ClassifiedEvent): boolean => e.kind === 'meeting' || e.kind === 'focus'

/** Where SuperSlay's rest stands now: the meter or clock, a break due, the calendar around it. */
export function restState(input: RestStateInput): RestState {
  const { settings, now } = input
  const events = input.events.filter((e) => e.kind !== 'ignore')
  const current = events.find((e) => covers(e, now)) ?? null
  const next = events.find((e) => e.start > now) ?? null
  const warn =
    !!next &&
    (next.kind === 'meeting' || next.kind === 'rest') &&
    next.start - now <= settings.warnMinutes * MIN
  const base = { rhythm: settings.rhythm, now: current, next, warn }
  if (settings.rhythm === 'off') return { ...base, level: null, untilBreakMs: null, due: null }

  const spans = settle(input.intervals, now)
  const awayMs = settings.smart.awayAfterMinutes * MIN
  const ctx = pickContext(input, spans, awayMs)
  const holding = events.some((e) => blocks(e) && covers(e, now))
  const nextBlock = events.find((e) => blocks(e) && e.start > now) ?? null
  const untilBlockMin = nextBlock ? (nextBlock.start - now) / MIN : null

  let level: number | null = null
  let untilBreakMs: number | null
  let progress: number
  let restMinutes: number
  let isDue: boolean
  let slot: BreakBudget
  if (settings.rhythm === 'smart') {
    const meter = { intervals: input.intervals, events, levers: settings.smart, now }
    level = meterLevel(meter)
    const fullAt = meterFullAt(meter)
    untilBreakMs = fullAt === null ? null : fullAt - now
    progress = level
    isDue = level >= 1
    restMinutes = (level * settings.smart.fullAfterMinutes) / RECOVERY_RATIO
    slot = {
      minMinutes: 0,
      maxMinutes: untilBlockMin ?? SMART_MAX_MINUTES,
      targetMinutes: restMinutes
    }
  } else {
    const p = settings.pomodoro
    const clock = pomodoroState({
      intervals: input.intervals,
      levers: p,
      awayAfterMinutes: settings.smart.awayAfterMinutes,
      now
    })
    untilBreakMs = clock.untilBreakMs
    progress = clock.workedMs / (p.workMinutes * MIN)
    isDue = clock.untilBreakMs <= 0
    restMinutes = clock.next === 'long' ? p.longBreakMinutes : p.shortBreakMinutes
    slot = { minMinutes: restMinutes, maxMinutes: restMinutes, targetMinutes: restMinutes }
  }

  const later = input.laterUntil !== null && now < input.laterUntil
  const due = later ? null : (planned() ?? clockOrFull() ?? beforeMeeting())
  return { ...base, level, untilBreakMs, due }

  function planned(): DueBreak | null {
    const plan = events.find((e) => e.kind === 'rest' && covers(e, now))
    if (!plan || spans.some((s) => s.kind === 'break' && s.start >= plan.start)) return null
    const minutes = (plan.end - plan.start) / MIN
    const budget = { minMinutes: 0, maxMinutes: minutes, targetMinutes: minutes }
    const def = plan.breakId ? settings.breaks.find((b) => b.id === plan.breakId) : undefined
    const others = rankBreaks(settings.breaks, budget, { ...ctx, exclude: def ? [def.id] : [] })
    const options = def ? [{ break: def, minutes }, ...others] : others
    return { reason: 'planned', budget, ...offer(options), held: false }
  }

  function clockOrFull(): DueBreak | null {
    if (!isDue) return null
    const reason = settings.rhythm === 'smart' ? 'full' : 'clock'
    return { reason, budget: slot, ...offer(rankBreaks(settings.breaks, slot, ctx)), held: holding }
  }

  function beforeMeeting(): DueBreak | null {
    const mode = settings.breakBeforeMeeting
    if (
      mode === 'never' ||
      holding ||
      untilBlockMin === null ||
      untilBlockMin > PULL_FORWARD_MINUTES
    )
      return null
    if (mode === 'nearly-full' && progress < NEARLY_FULL) return null
    const justRested = spans.some(
      (s) => s.kind === 'break' && now - s.end < PULL_FORWARD_MINUTES * MIN
    )
    if (justRested) return null
    const budget = { minMinutes: 0, maxMinutes: untilBlockMin, targetMinutes: restMinutes }
    const options = rankBreaks(settings.breaks, budget, ctx)
    return options.length
      ? { reason: 'before-meeting', budget, ...offer(options), held: false }
      : null
  }
}

const offer = (options: PickedBreak[]): Pick<DueBreak, 'suggestion' | 'options'> => ({
  suggestion: options[0] ?? null,
  options
})

/** What the break pick needs: the breaks taken (latest first), how long since you moved, the time. */
function pickContext(
  input: RestStateInput,
  spans: ReturnType<typeof settle>,
  awayMs: number
): PickContext {
  const taken = spans.filter((s) => s.kind === 'break').sort((a, b) => b.start - a.start)
  const moves = new Set(input.settings.breaks.filter((b) => b.movesYou).map((b) => b.id))
  const moved = spans.filter(
    (s) => (s.kind === 'break' && s.breakId && moves.has(s.breakId)) || isAway(s, awayMs)
  )
  const since = moved.length
    ? Math.max(...moved.map((s) => s.end))
    : Math.min(input.now, ...spans.map((s) => s.start))
  return {
    recent: taken.flatMap((s) => (s.breakId ? [s.breakId] : [])),
    stillForMinutes: (input.now - since) / MIN,
    localMinute: input.localMinute,
    exclude: []
  }
}
