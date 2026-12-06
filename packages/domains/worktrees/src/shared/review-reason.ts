/**
 * Why a PR is in its section, in one short word: the coloured status word of every
 * review-inbox surface — the Pull requests panel's rows and board cards, the Reviews
 * space block's rows (like "asks" on a Needs-you task). One source, so they all say the
 * same thing.
 *
 * Pure and client-safe.
 *
 * @module worktrees/shared/review-reason
 */
import type { ReviewPr, ReviewSection } from './review-prs'

/** The word's colour: the attention colour for "act on it", red, green, merged, muted. */
export type ReviewReasonTone = 'warning' | 'destructive' | 'success' | 'merged' | 'muted'

export interface ReviewReason {
  label: string
  tone: ReviewReasonTone
}

/**
 * - needs:   `team` (asked of a team I am in), `re-review` (asked again after I
 *            reviewed), else `review`
 * - ret:     `changes`
 * - ready:   `checks failing`, else `approved`
 * - wait:    `waiting`
 * - drafts:  `draft`
 * - merging: `merged`, else `queue #n`
 *
 * `viewer`: the signed-in GitHub login (null: unknown, so never `re-review`).
 */
export function reviewReasonOf(
  pr: Pick<ReviewPr, 'requestedOfMe' | 'reviews' | 'checks' | 'state' | 'mergeQueuePosition'>,
  section: ReviewSection,
  viewer: string | null
): ReviewReason {
  switch (section) {
    case 'needs': {
      if (pr.requestedOfMe === 'team') return { label: 'team', tone: 'warning' }
      const me = viewer?.toLowerCase()
      const reviewed = !!me && pr.reviews.some((r) => r.login.toLowerCase() === me)
      return { label: reviewed ? 're-review' : 'review', tone: 'warning' }
    }
    case 'ret':
      return { label: 'changes', tone: 'destructive' }
    case 'ready':
      return pr.checks.state === 'FAILURE'
        ? { label: 'checks failing', tone: 'destructive' }
        : { label: 'approved', tone: 'success' }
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
