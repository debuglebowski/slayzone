import { breakpoints, covers, isAway, MIN, settle, type Span } from './timeline'
import type { PomodoroLevers, RestInterval } from './types'

export interface PomodoroInput {
  intervals: readonly RestInterval[]
  levers: PomodoroLevers
  /** Idle this long pauses the clock (the Smart lever, one setting for both). */
  awayAfterMinutes: number
  now: number
}

export interface PomodoroState {
  /** Slaying since the last break. */
  workedMs: number
  /** Until the next break is due; 0: due. */
  untilBreakMs: number
  next: 'short' | 'long'
}

/**
 * The clock: slaying minutes since the last break (time outside SuperSlay, and idle
 * past `awayAfterMinutes`, not counted). A break starts it again, and so does idle as
 * long as a short break. Every `longEvery`-th break is long; a rest as long as the long
 * break starts that count again.
 */
export function pomodoroState(input: PomodoroInput): PomodoroState {
  const { levers, now } = input
  const spans = settle(input.intervals, now)
  const awayMs = input.awayAfterMinutes * MIN
  const rests = spans
    .filter((s) => s.kind === 'break' || isAway(s, levers.shortBreakMinutes * MIN))
    .sort((a, b) => a.end - b.end)

  let sinceLong = 0
  for (const r of rests)
    sinceLong = r.end - r.start >= levers.longBreakMinutes * MIN ? 0 : sinceLong + 1
  const next = sinceLong % levers.longEvery === levers.longEvery - 1 ? 'long' : 'short'

  const from = rests.length
    ? Math.max(...rests.map((r) => r.end))
    : Math.min(now, ...spans.map((s) => s.start))
  const workedMs = from >= now ? 0 : working(spans, from, now, awayMs)
  return { workedMs, untilBreakMs: Math.max(0, levers.workMinutes * MIN - workedMs), next }
}

/** Slaying time between `from` and `to`, breaks and long idle left out. */
function working(spans: readonly Span[], from: number, to: number, awayMs: number): number {
  const points = breakpoints(spans, [], from, to)
  let ms = 0
  for (let p = 1; p < points.length; p++) {
    const mid = (points[p - 1] + points[p]) / 2
    const resting = spans.some((s) => covers(s, mid) && (s.kind === 'break' || isAway(s, awayMs)))
    if (!resting && spans.some((s) => s.kind === 'slaying' && covers(s, mid)))
      ms += points[p] - points[p - 1]
  }
  return ms
}
