/**
 * Triage (Linear-style, SlayZone-native): new tasks not looked at yet, off the board,
 * worked in the Triage view — accept, decline, mark duplicate, snooze. The rules are
 * `@slayzone/task-contracts` triage.ts (shared with the hub's `task.triage` and the
 * CLI); these are the client surfaces: the view panel, opening the view, its
 * selection, notifications, and the action sent to a task's hub.
 *
 * @module tasks/client/triage
 */
import { lazyWithPreload } from '@slayzone/ui'

export type { TriagePanelProps } from './TriagePanel'
/** The Triage view panel, a lazy chunk of its own: the app injects it as `triage`. */
export const TriagePanel = lazyWithPreload(() =>
  import('./TriagePanel').then((m) => ({ default: m.TriagePanel }))
)
export { TriageList, type TriageListProps } from './TriageList'
export { triageAge, type TriageRequest } from '@slayzone/task-contracts'
export { openTriageView, findTriageViewId, TRIAGE_PANEL_KIND } from './open-view'
export {
  useTriageSelection,
  selectTriageTask,
  getTriageSelection,
  requestTriageTask,
  useTriageRequest,
  clearTriageRequest
} from './selection'
export { triageNoticeStep, triageNoticeText, triageNoticeViews } from './triage-notices'
export { TriageNotifier } from './TriageNotifier'
export { useTriageAction, useTriageUndo, type TriageActionOptions } from './useTriageAction'
