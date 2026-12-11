import type { ClassifiedEvent, RestInterval } from './types'

export const MIN = 60_000

/** An interval with its end settled: an open one runs until `now`. */
export interface Span {
  kind: RestInterval['kind']
  start: number
  end: number
  breakId: string | null
}

/** The log with every end settled; empty and backwards intervals dropped. */
export function settle(intervals: readonly RestInterval[], now: number): Span[] {
  const out: Span[] = []
  for (const iv of intervals) {
    const end = iv.end ?? now
    if (end > iv.start)
      out.push({ kind: iv.kind, start: iv.start, end, breakId: iv.breakId ?? null })
  }
  return out
}

export const covers = (a: { start: number; end: number }, t: number): boolean =>
  a.start <= t && t < a.end

/** Idle that counts as away: at least `awayMs` long, all of it. */
export const isAway = (s: Span, awayMs: number): boolean =>
  s.kind === 'away' && s.end - s.start >= awayMs

/**
 * The moments anything starts or ends, between `from` and `to` (both included),
 * sorted: between two of them nothing changes.
 */
export function breakpoints(
  spans: readonly Span[],
  events: readonly ClassifiedEvent[],
  from: number,
  to: number,
  extra: readonly number[] = []
): number[] {
  const set = new Set<number>([from, to, ...extra])
  for (const x of [...spans, ...events]) {
    if (x.start > from && x.start < to) set.add(x.start)
    if (x.end > from && x.end < to) set.add(x.end)
  }
  return [...set].filter((t) => t >= from && t <= to).sort((a, b) => a - b)
}
