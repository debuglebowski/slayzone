import { breakpoints, covers, isAway, MIN, settle, type Span } from './timeline'
import type { ClassifiedEvent, RestInterval, SmartLevers } from './types'

/** Resting empties the meter this many times as fast as slaying fills it (25 min work : 5 min rest). */
export const RECOVERY_RATIO = 5

/** How far ahead `meterFullAt` looks before it says never. */
const HORIZON_MS = 24 * 60 * MIN

export interface MeterInput {
  intervals: readonly RestInterval[]
  events: readonly ClassifiedEvent[]
  levers: SmartLevers
  now: number
}

type Mode = 'fill' | 'meeting' | 'rest' | 'hold'

/**
 * What the meter does at `t`. A break or being away rests you. Slaying (SuperSlay open)
 * fills it, slower in a meeting. A rest event rests you unless you slay through it.
 * Anything else (SuperSlay closed, no break) leaves it.
 */
function modeAt(
  t: number,
  spans: readonly Span[],
  events: readonly ClassifiedEvent[],
  awayMs: number
): Mode {
  if (spans.some((s) => covers(s, t) && (s.kind === 'break' || isAway(s, awayMs)))) return 'rest'
  if (spans.some((s) => s.kind === 'slaying' && covers(s, t)))
    return events.some((e) => e.kind === 'meeting' && covers(e, t)) ? 'meeting' : 'fill'
  if (events.some((e) => e.kind === 'rest' && covers(e, t))) return 'rest'
  return 'hold'
}

/** The change in level over `ms` in a mode. */
function delta(mode: Mode, ms: number, levers: SmartLevers): number {
  const fullMs = levers.fullAfterMinutes * MIN
  if (mode === 'fill') return ms / fullMs
  if (mode === 'meeting') return (ms * levers.meetingSpeed) / fullMs
  if (mode === 'rest') return -(ms * RECOVERY_RATIO) / fullMs
  return 0
}

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x))

/** The level at each of `samples` (sorted), the meter empty before the log starts. */
function levelsAt(input: MeterInput, samples: readonly number[]): number[] {
  if (!samples.length) return []
  const spans = settle(input.intervals, input.now)
  const awayMs = input.levers.awayAfterMinutes * MIN
  const first = Math.min(samples[0], ...spans.map((s) => s.start))
  const last = samples[samples.length - 1]
  const points = breakpoints(spans, input.events, first, last, samples)
  const out: number[] = []
  let level = 0
  let i = 0
  for (let p = 0; p < points.length; p++) {
    const t = points[p]
    if (p > 0) {
      const a = points[p - 1]
      level = clamp01(
        level + delta(modeAt((a + t) / 2, spans, input.events, awayMs), t - a, input.levers)
      )
    }
    while (i < samples.length && samples[i] === t) {
      out.push(level)
      i++
    }
  }
  return out
}

/** How full the meter is at `at` (default: now), 0–1. */
export function meterLevel(input: MeterInput, at: number = input.now): number {
  return levelsAt(input, [at])[0]
}

/** The level every `stepMs` from `from` to `to`, both included: the meter's graph. */
export function meterSeries(
  input: MeterInput,
  from: number,
  to: number,
  stepMs: number
): Array<{ t: number; level: number }> {
  const samples: number[] = []
  for (let t = from; t < to; t += stepMs) samples.push(t)
  samples.push(to)
  const levels = levelsAt(input, samples)
  return samples.map((t, k) => ({ t, level: levels[k] }))
}

/**
 * When the meter will be full if you keep slaying from now (slower through the
 * meetings ahead); now if it already is; null if not within a day.
 */
export function meterFullAt(input: MeterInput): number | null {
  const level = meterLevel(input)
  if (level >= 1) return input.now
  let need = 1 - level
  const end = input.now + HORIZON_MS
  const points = breakpoints([], input.events, input.now, end)
  for (let p = 1; p < points.length; p++) {
    const a = points[p - 1]
    const b = points[p]
    const mid = (a + b) / 2
    const mode = input.events.some((e) => e.kind === 'meeting' && covers(e, mid))
      ? 'meeting'
      : 'fill'
    const gain = delta(mode, b - a, input.levers)
    if (gain >= need) return Math.round(a + (need / gain) * (b - a))
    need -= gain
  }
  return null
}
