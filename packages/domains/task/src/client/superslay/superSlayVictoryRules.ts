/**
 * "All slain", the victory moment (`SuperSlayVictory`): the rules behind it.
 * - The celebration: three looks taking turns (`nextVictoryLook`), played only right
 *   after the last task in line was slain (`playsVictory`) — opening SuperSlay on an
 *   empty queue shows it settled.
 * - The card: when the next one is likely back (an agent's stated run, `current_turn_time_estimate_at`),
 *   else how long the queue has been empty, else that no agent runs (`victoryClock`).
 * - The ways on: a break, Triage (`victoryActions`).
 */

export const SUPERSLAY_VICTORY_LOOKS = ['burst', 'trophy', 'dawn'] as const
export type SuperSlayVictoryLook = (typeof SUPERSLAY_VICTORY_LOOKS)[number]

/** The look after `previous`, round the three; Burst first. */
export function nextVictoryLook(previous: SuperSlayVictoryLook | null): SuperSlayVictoryLook {
  const i = previous ? SUPERSLAY_VICTORY_LOOKS.indexOf(previous) : -1
  return SUPERSLAY_VICTORY_LOOKS[(i + 1) % SUPERSLAY_VICTORY_LOOKS.length]
}

/** The moment the last task in line was slain, and the look it plays. */
export interface SuperSlayVictory {
  /** Epoch ms. */
  at: number
  look: SuperSlayVictoryLook
}

/** Shown this long after the moment, the celebration still plays (the panel mounting). */
export const VICTORY_PLAY_WINDOW_MS = 1500

/** Whether all slain, shown at `now`, plays its celebration. */
export function playsVictory(victory: SuperSlayVictory | null, now: number): boolean {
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

export type VictoryAction = 'break' | 'triage'

/**
 * The buttons under the card, in order, and the one that leads. A break due while agents
 * work leads; with none running, Triage leads (there is work to start). No Triage with
 * an empty Inbox.
 */
export function victoryActions({
  breakDue,
  working,
  inbox
}: {
  breakDue: boolean
  working: number
  inbox: number
}): { order: VictoryAction[]; primary: VictoryAction } {
  if (inbox === 0) return { order: ['break'], primary: 'break' }
  return breakDue && working > 0
    ? { order: ['break', 'triage'], primary: 'break' }
    : { order: ['triage', 'break'], primary: 'triage' }
}
