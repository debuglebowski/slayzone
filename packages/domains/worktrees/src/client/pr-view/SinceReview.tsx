import { History } from 'lucide-react'
import { cn } from '@slayzone/ui'
import type { SinceReviewRange } from './pr-view-model'

/**
 * Whether the Diff tab shows "Since my last review": the viewer's own pick, else on
 * by default whenever there is such a range (they reviewed before and commits landed
 * since). Never without a range.
 */
export function showSinceReview(picked: boolean | null, since: SinceReviewRange | null): boolean {
  if (!since) return false
  return picked ?? true
}

/** The Diff toolbar's one-click range; clicking it again goes back to the whole PR. */
export function SinceReviewChip({
  since,
  active,
  onPick
}: {
  since: SinceReviewRange | null
  active: boolean
  onPick: (on: boolean) => void
}) {
  if (!since) return null
  return (
    <button
      type="button"
      data-testid="pr-diff-since-review"
      aria-pressed={active}
      onClick={() => onPick(!active)}
      title={
        active
          ? 'Showing what changed since your last review — click for the whole PR'
          : `Show only what changed since your last review (${since.base.slice(0, 7)})`
      }
      className={cn(
        'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors',
        active
          ? 'border-primary text-foreground'
          : 'border-transparent text-muted-foreground hover:bg-accent hover:text-foreground'
      )}
    >
      <History className="h-3.5 w-3.5" />
      Since my last review
      {since.newCommits !== null && (
        <span className="rounded-full bg-primary px-1.5 text-[10px] leading-4 text-primary-foreground tabular-nums">
          {since.newCommits}
        </span>
      )}
    </button>
  )
}

/** "2 new commits" since the viewer's last review — beside a re-approve. */
export function NewSinceReviewBadge({
  since,
  className
}: {
  since: SinceReviewRange | null
  className?: string
}) {
  if (!since) return null
  const text =
    since.newCommits === null
      ? 'New changes'
      : `${since.newCommits} new commit${since.newCommits === 1 ? '' : 's'}`
  return (
    <span
      data-testid="pr-new-since-review"
      title="Landed since your last review"
      className={cn(
        'shrink-0 rounded-full bg-primary/15 px-1.5 text-[10px] font-medium leading-4 text-primary',
        className
      )}
    >
      {text}
    </span>
  )
}
