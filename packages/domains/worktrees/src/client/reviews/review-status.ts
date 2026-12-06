/**
 * What the Pull requests panel says about one PR, in a word or two: the reason it sits
 * in its section (review, re-review, team, changes, approved, check failing, waiting,
 * draft, merged, queue #n) and its tone. Pure, so the row, the board card and the
 * Reviews space block read the same words.
 *
 * @module worktrees/client/reviews/review-status
 */
import type { ReviewPr, ReviewSection } from '../../shared/review-prs'

export type ReviewTone = 'attention' | 'bad' | 'good' | 'merged' | 'muted'

export interface ReviewStatusWord {
  label: string
  tone: ReviewTone
}

/**
 * - needs:   `team` (asked of a team I am in), `re-review` (I reviewed it before and am
 *            asked again), else `review`
 * - ret:     `changes`
 * - ready:   `check failing` when a check fails, else `approved`
 * - wait:    `waiting`
 * - drafts:  `draft`
 * - merging: `merged`, or `queue #n`
 */
export function reviewStatusWord(
  pr: Pick<ReviewPr, 'requestedOfMe' | 'reviews' | 'checks' | 'state' | 'mergeQueuePosition'>,
  section: ReviewSection,
  viewer: string | null
): ReviewStatusWord {
  switch (section) {
    case 'needs': {
      if (pr.requestedOfMe === 'team') return { label: 'team', tone: 'attention' }
      const mine = viewer
        ? pr.reviews.some((r) => r.login.toLowerCase() === viewer.toLowerCase())
        : false
      return { label: mine ? 're-review' : 'review', tone: 'attention' }
    }
    case 'ret':
      return { label: 'changes', tone: 'bad' }
    case 'ready':
      return pr.checks.state === 'FAILURE'
        ? { label: 'check failing', tone: 'bad' }
        : { label: 'approved', tone: 'good' }
    case 'wait':
      return { label: 'waiting', tone: 'muted' }
    case 'drafts':
      return { label: 'draft', tone: 'muted' }
    case 'merging':
      return pr.state === 'MERGED' || pr.mergeQueuePosition === null
        ? { label: 'merged', tone: 'merged' }
        : { label: `queue #${pr.mergeQueuePosition}`, tone: 'merged' }
  }
}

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
