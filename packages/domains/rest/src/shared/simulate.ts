import { restState, type DueReason } from './rest-state'
import { MIN } from './timeline'
import type { ClassifiedEvent, RestInterval, RestSettings } from './types'

export interface SimulateInput {
  settings: RestSettings
  events: readonly ClassifiedEvent[]
  from: number
  to: number
  /** Local time at `from`, minutes after midnight (break hours). */
  localMinuteAtFrom: number
  /** One point of the series per step; default a minute. */
  stepMs?: number
}

export interface SimulatedBreak {
  start: number
  end: number
  reason: DueReason
  /** The break taken; null: a plain timer (none of yours fit). */
  breakId: string | null
}

export interface Simulation {
  intervals: RestInterval[]
  breaks: SimulatedBreak[]
  /**
   * How far toward the next break, 0–1, every step: the meter (Smart) or the clock
   * (Pomodoro); null with the rhythm off.
   */
  series: Array<{ t: number; level: number | null }>
}

/**
 * A stretch of time as the rhythm would run it for someone who slays all along and
 * takes each break the moment it shows (held through meetings), for as long as it
 * offers: the settings' live preview.
 */
export function simulateRest(input: SimulateInput): Simulation {
  const { settings, events, from, to } = input
  const step = input.stepMs ?? MIN
  const intervals: RestInterval[] = [{ kind: 'slaying', start: from, end: null }]
  const breaks: SimulatedBreak[] = []
  const series: Simulation['series'] = []
  let breakEnd: number | null = null

  for (let t = from; ; t = Math.min(to, t + step)) {
    const open = intervals[intervals.length - 1]
    if (breakEnd !== null && t >= breakEnd) {
      open.end = breakEnd
      intervals.push({ kind: 'slaying', start: breakEnd, end: null })
      breakEnd = null
    }
    const localMinute = (input.localMinuteAtFrom + Math.floor((t - from) / MIN)) % (24 * 60)
    const state = restState({
      settings,
      intervals,
      events,
      now: t,
      localMinute,
      laterUntil: null
    })
    const due = breakEnd === null ? state.due : null
    if (due && !due.held && t < to) {
      const minutes = Math.max(1 / 60, due.suggestion?.minutes ?? due.budget.targetMinutes)
      const end = t + minutes * MIN
      const breakId = due.suggestion?.break.id ?? null
      intervals[intervals.length - 1].end = t
      intervals.push({ kind: 'break', start: t, end: null, breakId })
      breaks.push({ start: t, end, reason: due.reason, breakId })
      breakEnd = end
    }
    series.push({ t, level: levelOf(state, settings) })
    if (t >= to) break
  }
  const last = intervals[intervals.length - 1]
  last.end = breakEnd !== null ? Math.min(breakEnd, to) : to
  return { intervals, breaks, series }
}

function levelOf(state: ReturnType<typeof restState>, settings: RestSettings): number | null {
  if (state.rhythm === 'smart') return state.level
  if (state.rhythm === 'off' || state.untilBreakMs === null) return null
  const work = settings.pomodoro.workMinutes * MIN
  return Math.min(1, Math.max(0, 1 - state.untilBreakMs / work))
}
