/**
 * Opening the Triage view from elsewhere (the Triage space block, a notification): the
 * one place that knows which view is "the Triage view".
 *
 * - The first view (sidebar order) whose layout — its saved one, else the one its
 *   preset seeds — holds a Triage panel ({@link TRIAGE_PANEL_KIND}).
 * - None: one is made from the Triage template (Settings › Views › New view › Triage)
 *   and opened.
 * - Views off: nothing opens; a toast offers to turn them on, which then opens it.
 *
 * A task id also asks the panel to show that task ({@link requestTriageTask}).
 *
 * @module tasks/client/triage/open-view
 */
import { toast } from '@slayzone/ui'
import { useTabStore, type ViewDef } from '@slayzone/tabs-state'
import { viewPresetLayout } from '@slayzone/task-contracts'
import { requestTriageTask } from './selection'

/** The panel kind of the Triage view panel. */
export const TRIAGE_PANEL_KIND = 'triage'

/** The view to triage in: the first holding a Triage panel; null: none. */
export function findTriageViewId(views: readonly ViewDef[]): string | null {
  for (const view of views) {
    const layout = view.layout ?? viewPresetLayout(view.preset)
    if (Object.values(layout.instances).some((i) => (i.kind as string) === TRIAGE_PANEL_KIND))
      return view.id
  }
  return null
}

/**
 * Show the Triage view in Home, `taskId` picked when given, making the view from the
 * Triage template when there is none. False (and a toast offering to turn views on)
 * when views are off.
 */
export function openTriageView(taskId?: string): boolean {
  const store = useTabStore.getState()
  if (!store.viewsEnabled) {
    toast('Triage opens in a view, and views are off', {
      id: 'triage-views-off',
      duration: 10_000,
      action: {
        label: 'Turn on views',
        onClick: () => {
          useTabStore.getState().setViewsEnabled(true)
          openTriageView(taskId)
        }
      }
    })
    return false
  }
  if (taskId) requestTriageTask(taskId)
  const id = findTriageViewId(store.views)
  if (id) store.openView(id)
  else store.createView(undefined, 'triage')
  return true
}
