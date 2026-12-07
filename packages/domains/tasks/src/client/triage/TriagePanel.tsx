/**
 * The Triage view panel (kind `triage`): {@link TriageList} in the panel's frame. The
 * composing app injects it as a view's `triage` panel, with the app's one board data
 * (every hub's tasks and projects) and what sends an action to a task's hub.
 *
 * @module tasks/client/triage/TriagePanel
 */
import { PanelFrame } from '@slayzone/task/client'
import { TriageList, type TriageListProps } from './TriageList'

export interface TriagePanelProps extends TriageListProps {
  panelId: string
}

export function TriagePanel({ panelId, ...list }: TriagePanelProps): React.JSX.Element {
  return (
    <PanelFrame
      kind="triage"
      panelId={panelId}
      testId="view-triage-panel"
      className="@container flex overflow-hidden"
    >
      <TriageList {...list} />
    </PanelFrame>
  )
}
