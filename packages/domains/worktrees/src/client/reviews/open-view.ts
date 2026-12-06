/**
 * Opening the review inbox from elsewhere (the Reviews space block's rows, "N more",
 * its one-row style, a review notification): the one place that knows which view is
 * "the Pull requests view".
 *
 * - The first view (in the sidebar's order) whose layout — its saved one, else the one
 *   its preset seeds — holds a Pull requests panel (kind {@link PRS_PANEL_KIND}).
 * - None: one is made from the Reviews template — the same path as Settings › Views ›
 *   New view › Reviews (`createView(undefined, 'reviews')`) — and opened.
 * - Views off ("Use views" in Settings › Views): nothing opens; a toast offers to turn
 *   them on, which then opens (or makes) the view.
 *
 * A PR url also asks the panel to show that PR ({@link requestReviewPr}).
 *
 * @module worktrees/client/reviews/open-view
 */
import { toast } from '@slayzone/ui'
import { useTabStore, type ViewDef } from '@slayzone/tabs-state'
import { viewPresetLayout } from '@slayzone/task-contracts'
import { requestReviewPr } from './selection'

/** The panel kind of the Pull requests view panel. */
export const PRS_PANEL_KIND = 'prs'

/** The view to open the inbox in: the first holding a Pull requests panel; null: none. */
export function findReviewsViewId(views: readonly ViewDef[]): string | null {
  for (const view of views) {
    const layout = view.layout ?? viewPresetLayout(view.preset)
    // A string compare: the kind is new, older saved layouts don't know it.
    if (Object.values(layout.instances).some((i) => (i.kind as string) === PRS_PANEL_KIND))
      return view.id
  }
  return null
}

/**
 * Show the Pull requests view in Home, `prUrl` picked when given, making the view from
 * the Reviews template when there is none. False (and a toast offering to turn views
 * on) when views are off.
 */
export function openReviewsView(prUrl?: string): boolean {
  const store = useTabStore.getState()
  if (!store.viewsEnabled) {
    toast('Pull requests open in a view, and views are off', {
      id: 'reviews-views-off',
      // Long enough to read and act on.
      duration: 10_000,
      action: {
        label: 'Turn on views',
        onClick: () => {
          useTabStore.getState().setViewsEnabled(true)
          openReviewsView(prUrl)
        }
      }
    })
    return false
  }
  if (prUrl) requestReviewPr(prUrl)
  const id = findReviewsViewId(store.views)
  // createView shows the new view at once.
  if (id) store.openView(id)
  else store.createView(undefined, 'reviews')
  return true
}
