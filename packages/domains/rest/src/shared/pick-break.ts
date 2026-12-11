import type { BreakDef } from './types'

/** Still this long (no break that moved you, never away): a break that moves you. */
export const MOVE_AFTER_MINUTES = 120

/** How long a break may be: the slot (Pomodoro), or what rest needs and time allows (Smart). */
export interface BreakBudget {
  minMinutes: number
  maxMinutes: number
  targetMinutes: number
}

export interface PickContext {
  /** Break ids taken, latest first. */
  recent: readonly string[]
  stillForMinutes: number
  /** Local time, minutes after midnight. */
  localMinute: number
  /** Left out: the ones already offered (⟳ swap). */
  exclude: readonly string[]
}

export interface PickedBreak {
  break: BreakDef
  minutes: number
}

const EPS = 1e-9

function inHours(hours: BreakDef['hours'], minute: number): boolean {
  if (!hours) return true
  return hours.from <= hours.to
    ? minute >= hours.from && minute < hours.to
    : minute >= hours.from || minute < hours.to
}

/**
 * The break to suggest: one switched on, in its hours, not left out, whose length
 * range meets the budget. Still for long: one that moves you, if any. Not the last
 * one taken, if another fits. Of those, the one whose length (its preferred, kept
 * inside both ranges) is closest to the target; ties go to the list's order.
 */
export function pickBreak(
  breaks: readonly BreakDef[],
  budget: BreakBudget,
  ctx: PickContext
): PickedBreak | null {
  let fits: PickedBreak[] = []
  for (const b of breaks) {
    if (!b.enabled || ctx.exclude.includes(b.id) || !inHours(b.hours, ctx.localMinute)) continue
    const lo = Math.max(b.minMinutes, budget.minMinutes)
    const hi = Math.min(b.maxMinutes, budget.maxMinutes)
    if (lo > hi + EPS) continue
    fits.push({ break: b, minutes: Math.min(hi, Math.max(lo, b.preferredMinutes)) })
  }
  if (ctx.stillForMinutes >= MOVE_AFTER_MINUTES && fits.some((f) => f.break.movesYou))
    fits = fits.filter((f) => f.break.movesYou)
  const last = ctx.recent[0]
  if (fits.some((f) => f.break.id !== last)) fits = fits.filter((f) => f.break.id !== last)
  const off = (f: PickedBreak): number => Math.abs(f.minutes - budget.targetMinutes)
  return fits.reduce<PickedBreak | null>(
    (best, f) => (best && off(best) <= off(f) + EPS ? best : f),
    null
  )
}

/**
 * Every break that fits, best first: each one the pick once the ones before it were
 * offered (⟳ swap goes down this list).
 */
export function rankBreaks(
  breaks: readonly BreakDef[],
  budget: BreakBudget,
  ctx: PickContext
): PickedBreak[] {
  const out: PickedBreak[] = []
  const exclude = [...ctx.exclude]
  for (;;) {
    const next = pickBreak(breaks, budget, { ...ctx, exclude })
    if (!next) return out
    out.push(next)
    exclude.push(next.break.id)
  }
}
