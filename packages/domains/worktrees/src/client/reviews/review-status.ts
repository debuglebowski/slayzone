/**
 * Small pure words of the Pull requests panel: which sections show in the attention
 * colour, a PR's age at a glance, when GitHub last answered. A PR's status word is the
 * shared `reviewReasonOf` (`@slayzone/worktrees/shared`), one source for every surface.
 *
 * @module worktrees/client/reviews/review-status
 */
import type { ReviewSection } from '../../shared/review-prs'

/** Sections whose header shows in the attention colour: they wait on me. */
export function isAttentionSection(section: ReviewSection): boolean {
  return section === 'needs' || section === 'ret'
}

/** "now", "5m", "3h", "2d", "4w": how long ago `iso` was, at a glance. */
export function shortAge(iso: string | null, now: number): string {
  const at = iso ? Date.parse(iso) : Number.NaN
  if (!Number.isFinite(at)) return ''
  const minutes = Math.floor(Math.max(0, now - at) / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  return days < 7 ? `${days}d` : `${Math.floor(days / 7)}w`
}

/** "Synced just now" / "Synced 3 min ago" / "Synced 2 h ago". */
export function syncedLabel(iso: string | null, now: number): string {
  const at = iso ? Date.parse(iso) : Number.NaN
  if (!Number.isFinite(at)) return 'Not synced yet'
  const minutes = Math.floor(Math.max(0, now - at) / 60_000)
  if (minutes < 1) return 'Synced just now'
  if (minutes < 60) return `Synced ${minutes} min ago`
  return `Synced ${Math.floor(minutes / 60)} h ago`
}
