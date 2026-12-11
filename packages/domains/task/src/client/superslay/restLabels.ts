import type { BreakBeforeMeeting, BreakShow, RestRhythm } from '@slayzone/rest'

export const RHYTHM_LABELS: Record<RestRhythm, string> = {
  off: 'Off',
  pomodoro: '🍅 Pomodoro',
  smart: '🔋 Smart'
}

export const SHOW_OPTIONS: ReadonlyArray<{ key: BreakShow; label: string }> = [
  { key: 'nudge', label: 'A nudge' },
  { key: 'after-task', label: 'After this task' },
  { key: 'right-away', label: 'Right away' }
]

export const BEFORE_MEETING_OPTIONS: ReadonlyArray<{ key: BreakBeforeMeeting; label: string }> = [
  { key: 'never', label: 'Never' },
  { key: 'nearly-full', label: 'If nearly due' },
  { key: 'always', label: 'Always' }
]

/** A length in minutes as shown: "20 s", "5 min", "1 h 30". */
export function minutesLabel(minutes: number): string {
  if (minutes < 1) return `${Math.round(minutes * 60)} s`
  const m = Math.round(minutes)
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  return m % 60 ? `${h} h ${m % 60}` : `${h} h`
}

/** A break's length range: "5 min", "3–8 min". */
export function rangeLabel(min: number, max: number): string {
  if (Math.abs(min - max) < 1e-9) return minutesLabel(min)
  if (min >= 1 && max < 60) return `${Math.round(min)}–${Math.round(max)} min`
  return `${minutesLabel(min)} – ${minutesLabel(max)}`
}

/** Minutes after midnight as "13:05". */
export const clockLabel = (minute: number): string =>
  `${String(Math.floor(minute / 60) % 24).padStart(2, '0')}:${String(Math.round(minute % 60)).padStart(2, '0')}`

/** Settings › Rest. */
export function openRestSettings(): void {
  window.dispatchEvent(
    new CustomEvent('open-settings', { detail: { kind: 'prefs', page: 'rest' } })
  )
}
