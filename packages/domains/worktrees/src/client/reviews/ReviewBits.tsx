/**
 * Small pieces the review inbox's surfaces share: a PR's state icon (open, draft,
 * queued, merged) and its status word in colour.
 *
 * @module worktrees/client/reviews/ReviewBits
 */
import { GitMerge } from 'lucide-react'
import { cn } from '@slayzone/ui'
import type { ReviewPr, ReviewSection } from '../../shared/review-prs'
import { reviewReasonOf, type ReviewReasonTone } from '../../shared/review-reason'
import { PrStateIcon } from '../pr-state-icon'

export const REVIEW_TONE_TEXT: Record<ReviewReasonTone, string> = {
  warning: 'text-warning',
  destructive: 'text-destructive',
  success: 'text-success',
  merged: 'text-primary',
  muted: 'text-muted-foreground'
}

/** Open, draft, merged — and a queued PR as merging. */
export function ReviewStateIcon({
  pr,
  className
}: {
  pr: Pick<ReviewPr, 'state' | 'isDraft' | 'mergeQueuePosition'>
  className?: string
}): React.JSX.Element {
  if (pr.state === 'OPEN' && pr.mergeQueuePosition !== null)
    return (
      <GitMerge
        aria-label="In the merge queue"
        className={cn('h-3.5 w-3.5 shrink-0 text-primary', className)}
      />
    )
  return <PrStateIcon state={pr.state} isDraft={pr.isDraft} className={className} />
}

/** The status word (review, changes, approved, queue #2…), in its tone. */
export function ReviewStatusTag({
  pr,
  section,
  viewer,
  className
}: {
  pr: ReviewPr
  section: ReviewSection
  viewer: string | null
  className?: string
}): React.JSX.Element {
  const word = reviewReasonOf(pr, section, viewer)
  return (
    <span
      data-testid="prs-status-word"
      className={cn('shrink-0 font-medium', REVIEW_TONE_TEXT[word.tone], className)}
    >
      {word.label}
    </span>
  )
}
