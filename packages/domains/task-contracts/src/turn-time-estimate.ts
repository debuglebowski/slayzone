/**
 * The agent turn time estimates as chips show them (short text, full name in the
 * tooltip). Current: a countdown to `current_turn_time_estimate_at`. Next: the
 * agent's stated `next_turn_time_estimate_minutes`.
 */

const MINUTE = 60_000

function minutesLabel(min: number): string {
  if (min < 60) return `${min}m`
  const h = Math.floor(min / 60)
  const m = min % 60
  return m === 0 ? `${h}h` : `${h}h ${m}m`
}

export interface CurrentTurnTimeEstimateChip {
  text: string
  /** The stated end passed: the turn runs longer than said. */
  overdue: boolean
  title: string
}

/** `turn ~12m left`, or `turn +3m over` once the end passed; null with no estimate. */
export function currentTurnTimeEstimateChip(
  endsAt: number | null | undefined,
  now: number
): CurrentTurnTimeEstimateChip | null {
  if (endsAt == null) return null
  if (endsAt > now) {
    const left = Math.ceil((endsAt - now) / MINUTE)
    return {
      text: `turn ~${minutesLabel(left)} left`,
      overdue: false,
      title: `Current turn time estimate: ~${left} min left`
    }
  }
  const over = Math.floor((now - endsAt) / MINUTE)
  return {
    text: `turn +${minutesLabel(over)} over`,
    overdue: true,
    title: `Current turn time estimate: ${over} min over`
  }
}

/** `next turn ~45m`; null with no estimate. */
export function nextTurnTimeEstimateChip(
  minutes: number | null | undefined
): { text: string; title: string } | null {
  if (minutes == null || minutes <= 0) return null
  return {
    text: `next turn ~${minutesLabel(minutes)}`,
    title: `Next turn time estimate: ~${minutes} min`
  }
}
