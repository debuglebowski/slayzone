import { PR_MERGE_MARKS_DONE_SETTING } from '@slayzone/task-contracts'
import { ON_OFF_OPTIONS, ProjectOverrideRow } from './ProjectOverrideRow'

/**
 * Hub task settings a project may set for itself, shown on the project's Tasks tab
 * under its own task automation. Renders inside the project's hub scope.
 */
export function ProjectTaskSettings({ projectId }: { projectId: string }) {
  return (
    <div className="space-y-3" data-testid="project-task-settings">
      <div className="text-sm font-medium">Pull requests</div>
      <div className="divide-y rounded-lg border">
        <ProjectOverrideRow
          projectId={projectId}
          settingKey={PR_MERGE_MARKS_DONE_SETTING}
          label="Mark task done when its PR merges"
          help="Move a task to its done column when its pull request is merged. Checked every few minutes; a task you reopen stays open."
          options={ON_OFF_OPTIONS}
          fallback="1"
        />
      </div>
    </div>
  )
}
