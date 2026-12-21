/**
 * "All slain", the victory moment (`SlayModeVictory`): the rules behind it.
 * - The celebration: three looks taking turns (`nextVictoryLook`), played only right
 *   after the last task in line was slain (`playsVictory`) — opening Slay Mode on an
 *   empty queue shows it settled.
 * - The card: when the next one is likely back (an agent's stated run, `current_turn_time_estimate_at`),
 *   else how long the queue has been empty, else that no agent runs (`victoryClock`).
 * - The ways on: a break, Triage (`victoryActions`).
 */

export const SLAY_MODE_VICTORY_LOOKS = ['burst', 'trophy', 'dawn'] as const
export type SlayModeVictoryLook = (typeof SLAY_MODE_VICTORY_LOOKS)[number]

/** The look after `previous`, round the three; Burst first. */
export function nextVictoryLook(previous: SlayModeVictoryLook | null): SlayModeVictoryLook {
  const i = previous ? SLAY_MODE_VICTORY_LOOKS.indexOf(previous) : -1
  return SLAY_MODE_VICTORY_LOOKS[(i + 1) % SLAY_MODE_VICTORY_LOOKS.length]
}

/** The moment the last task in line was slain, and the look it plays. */
export interface SlayModeVictory {
  /** Epoch ms. */
  at: number
  look: SlayModeVictoryLook
}

/** Shown this long after the moment, the celebration still plays (the panel mounting). */
export const VICTORY_PLAY_WINDOW_MS = 1500

/** Whether all slain, shown at `now`, plays its celebration. */
export function playsVictory(victory: SlayModeVictory | null, now: number): boolean {
  return !!victory && now - victory.at <= VICTORY_PLAY_WINDOW_MS
}

export type VictoryClock =
  | { kind: 'eta'; ms: number }
  | { kind: 'empty'; ms: number }
  | { kind: 'idle' }

/**
 * What the card counts. `currentTurnEndsAt`: one entry per agent running (its task's
 * `current_turn_time_estimate_at`); the soonest still ahead is when the next one is likely back. None
 * ahead: how long the queue has been empty (`emptySince`). No agent running: idle.
 */
export function victoryClock({
  currentTurnEndsAt,
  emptySince,
  now
}: {
  currentTurnEndsAt: readonly (number | null | undefined)[]
  emptySince: number
  now: number
}): VictoryClock {
  if (currentTurnEndsAt.length === 0) return { kind: 'idle' }
  const ahead = currentTurnEndsAt.filter((t): t is number => t != null && t > now)
  if (ahead.length) return { kind: 'eta', ms: Math.min(...ahead) - now }
  return { kind: 'empty', ms: Math.max(0, now - emptySince) }
}

/** m:ss, or h:mm:ss from an hour; whole seconds, rounded up (a countdown hits 0:00 at 0). */
export function formatVictoryClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = String(total % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

export type VictoryAction = 'break' | 'triage' | 'refine'

/**
 * The buttons under the card, in order, and the one that leads. A break due while agents
 * work leads; else the work does: Triage, then Refine. No Triage with nothing in triage, no
 * Refine with nothing in Todo or Backlog.
 */
export function victoryActions({
  breakDue,
  working,
  inbox,
  refine = 0
}: {
  breakDue: boolean
  working: number
  inbox: number
  /** Tasks in Todo and Backlog (Refine mode); 0: no Refine. */
  refine?: number
}): { order: VictoryAction[]; primary: VictoryAction } {
  const work: VictoryAction[] = [
    ...(inbox > 0 ? (['triage'] as const) : []),
    ...(refine > 0 ? (['refine'] as const) : [])
  ]
  const order: VictoryAction[] = breakDue && working > 0 ? ['break', ...work] : [...work, 'break']
  return { order, primary: order[0] }
}
