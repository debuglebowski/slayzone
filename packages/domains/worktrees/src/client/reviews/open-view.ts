/**
 * Opening the review inbox from elsewhere (the Reviews space block's rows, "N more",
 * its one-row style): the one place that knows which view is "the Pull requests view".
 *
 * Today: the first view (in the sidebar's order) whose layout — its saved one, else
 * the one its preset seeds — holds a Pull requests panel (kind {@link PRS_PANEL_KIND}).
 * None: a toast says how to get one. A PR url also picks that PR
 * ({@link selectReviewPr}), which the panel reads.
 *
 * @module worktrees/client/reviews/open-view
 */
import { toast } from '@slayzone/ui'
import { useTabStore, type ViewDef } from '@slayzone/tabs-state'
import { viewPresetLayout } from '@slayzone/task-contracts'
import { selectReviewPr } from './selection'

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
 * Show the Pull requests view in Home, `prUrl` picked when given. False (and a toast)
 * when views are off or no view holds a Pull requests panel.
 */
export function openReviewsView(prUrl?: string): boolean {
  const { views, viewsEnabled, openView } = useTabStore.getState()
  const id = viewsEnabled ? findReviewsViewId(views) : null
  if (!id) {
    toast(
      viewsEnabled
        ? 'No Pull requests view yet: add a Pull requests panel to a view'
        : 'Turn on views in Settings › Views to see pull requests'
    )
    return false
  }
  if (prUrl) selectReviewPr(prUrl)
  openView(id)
  return true
}
