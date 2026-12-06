import { GitPullRequest } from 'lucide-react'
import { cn } from '@slayzone/ui'
import { blockTitle, useTabStore, type ReviewsBlock as ReviewsBlockDef } from '@slayzone/tabs-state'
import { reviewReasonOf, type ReviewReasonTone } from '@slayzone/worktrees/shared'
import {
  findReviewsViewId,
  openReviewsView,
  PrStateIcon,
  useReviewPrs,
  useReviewSelection,
  type ReviewPrRow
} from '@slayzone/worktrees/client/reviews'
import type { SidebarViewContext } from '../types'
import { BlockFrame, type BlockHost } from './BlockFrame'
import { reviewsForBlock } from './reviews-block'

/**
 * A space's Reviews block (review-inbox plan, phase 3): my pull requests across GitHub
 * (`useReviewPrs`), those that need me or all of them, of every project or a few.
 *
 * - **List**: a yellow "REVIEWS · n" header like the Needs-you block's, then a row per
 *   PR (state icon, title, why it is here in a coloured word), at most `limit`, then
 *   "N more".
 * - **One row**: like a Views block row: the icon, the title, the count in the
 *   attention colour.
 *
 * A row opens the Pull requests view at that PR; "N more" and the one row open it as it
 * is (`openReviewsView`). The space builder's mock data draws `ctx.reviewsPreview`.
 */

const TONE_CLASS: Record<ReviewReasonTone, string> = {
  warning: 'bg-warning/15 text-warning-foreground',
  destructive: 'bg-destructive/15 text-destructive',
  success: 'bg-success/15 text-success',
  merged: 'bg-primary/15 text-primary',
  muted: 'bg-muted text-muted-foreground'
}

function ReviewRow({
  row,
  viewer,
  active,
  preview
}: {
  row: ReviewPrRow
  viewer: string | null
  active: boolean
  preview: boolean
}): React.JSX.Element {
  const { pr } = row
  const reason = reviewReasonOf(pr, row.section, viewer)
  return (
    <button
      type="button"
      data-testid="sidebar-review-row"
      data-pr-url={pr.url}
      data-section={row.section}
      data-active={active}
      title={`${pr.title} · ${pr.repository} #${pr.number}`}
      onClick={() => !preview && openReviewsView(pr.url)}
      className={cn(
        'mx-1 flex h-8 w-[calc(100%-0.5rem)] items-center gap-2 rounded-md px-2 text-left text-sm text-foreground transition-colors',
        active ? 'bg-accent' : 'hover:bg-accent/50'
      )}
    >
      <PrStateIcon state={pr.state} isDraft={pr.isDraft} />
      <span className="min-w-0 flex-1 truncate">{pr.title}</span>
      <span
        data-testid="sidebar-review-reason"
        className={cn(
          'shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium',
          TONE_CLASS[reason.tone]
        )}
      >
        {reason.label}
      </span>
    </button>
  )
}

export function ReviewsBlock({
  block,
  host,
  ctx
}: {
  block: ReviewsBlockDef
  host: BlockHost
  ctx: SidebarViewContext
}): React.JSX.Element | null {
  const mock = ctx.reviewsPreview
  const live = useReviewPrs({ enabled: !mock })
  const selected = useReviewSelection()
  const views = useTabStore((s) => s.views)
  const viewShown = useTabStore((s) =>
    s.activeView === 'tabs' && s.tabs[s.activeTabIndex]?.type === 'home' ? s.activeViewId : null
  )
  const { style, limit } = block.config
  const rows = reviewsForBlock(mock?.rows ?? live.rows, block.config)
  const viewer = mock ? mock.viewer : live.viewer
  // The Pull requests view is showing: its PR (or, one row, the row itself) is active.
  const inView = viewShown !== null && viewShown === findReviewsViewId(views)
  const emptyText = mock
    ? 'No pull requests'
    : live.unsupported
      ? 'Update this hub to see pull requests'
      : (live.error ?? (live.loading ? 'Loading pull requests…' : 'No pull requests'))

  if (style === 'row')
    return (
      <BlockFrame
        // One row is its own title.
        block={{ ...block, showTitle: false }}
        host={host}
        empty={rows.length === 0 && block.hideWhenEmpty}
        emptyText={emptyText}
        className="mb-3"
      >
        <button
          type="button"
          data-testid="sidebar-reviews-row"
          data-active={inView}
          onClick={() => !host.preview && openReviewsView()}
          className={cn(
            'mx-1 flex h-8 w-[calc(100%-0.5rem)] items-center gap-2 rounded-md px-2 text-left text-sm text-foreground transition-colors',
            inView ? 'bg-accent' : 'hover:bg-accent/50'
          )}
        >
          <GitPullRequest className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">{blockTitle(block)}</span>
          {rows.length > 0 && (
            <span
              data-testid="sidebar-reviews-count"
              data-count={rows.length}
              className="shrink-0 rounded-full bg-warning/15 px-1.5 text-[10px] leading-4 font-semibold tabular-nums text-warning-foreground"
            >
              {rows.length}
            </span>
          )}
        </button>
      </BlockFrame>
    )

  const shown = rows.slice(0, limit)
  const more = rows.length - shown.length
  return (
    <BlockFrame
      block={block}
      host={host}
      count={rows.length}
      empty={rows.length === 0}
      emptyText={emptyText}
      tone="warning"
      className="mb-3 rounded-lg bg-surface-1 pb-1"
    >
      <div data-testid="sidebar-reviews" className="flex flex-col">
        {shown.map((row) => (
          <ReviewRow
            key={row.pr.url}
            row={row}
            viewer={viewer}
            active={inView && selected === row.pr.url}
            preview={host.preview}
          />
        ))}
        {more > 0 && (
          <button
            type="button"
            data-testid="sidebar-reviews-more"
            onClick={() => !host.preview && openReviewsView()}
            className="mx-1 flex h-7 w-[calc(100%-0.5rem)] items-center rounded-md pr-2 pl-[30px] text-left text-xs text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
          >
            {more} more
          </button>
        )}
      </div>
    </BlockFrame>
  )
}
