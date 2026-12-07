import { TRIAGE_EXTERNAL_SETTING } from '@slayzone/task-contracts'
import { ON_OFF_OPTIONS, ProjectOverrideRow } from './ProjectOverrideRow'

/**
 * Triage settings a project may set for itself, on the project's Tasks tab: whether
 * tasks made from outside its board (the CLI, agents over MCP, a teammate on a shared
 * hub) land in its triage column when they name no status. Off unless switched on.
 * Renders inside the project's hub scope.
 */
export function ProjectTriageSettings({ projectId }: { projectId: string }) {
  return (
    <div className="space-y-3" data-testid="project-triage-settings">
      <div className="text-sm font-medium">Triage</div>
      <div className="divide-y rounded-lg border">
        <ProjectOverrideRow
          projectId={projectId}
          settingKey={TRIAGE_EXTERNAL_SETTING}
          label="New external tasks land in Triage"
          help="Tasks made from outside the board — slay tasks create, agents, a teammate on a shared hub — go to the triage column to be accepted or declined in the Triage view, unless they name a status. Tasks you make on the board never do."
          options={ON_OFF_OPTIONS}
          fallback="0"
        />
      </div>
    </div>
  )
}
