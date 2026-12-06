import { HubTooOld } from '../../HubTooOld'
import { useHubHasFeature } from '../../useHubHasFeature'
import { PanelFrame } from '../PanelFrame'
import { useTaskPageContext } from '../TaskPageContext'
import { TaskActivityFeed } from './TaskActivityFeed'
import type { PanelKindProps } from './types'

/** The task's Activity (`activity`): its agents' reports (`TaskActivityFeed`). */
export function ActivityKind({ panelId }: PanelKindProps): React.JSX.Element {
  const { task } = useTaskPageContext()
  const hasReports = useHubHasFeature('task-reports')
  return (
    <PanelFrame
      kind="activity"
      panelId={panelId}
      testId="task-activity-panel"
      className="overflow-hidden flex flex-col"
    >
      {hasReports === false && <HubTooOld what="Agents' reports" />}
      <TaskActivityFeed taskId={task.id} enabled={hasReports === true} answerHere />
    </PanelFrame>
  )
}
