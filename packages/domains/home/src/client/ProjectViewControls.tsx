import type { ReactNode } from 'react'
import { AlertTriangle, Lock } from 'lucide-react'
import { Button } from '@slayzone/ui'
import type { Project } from '@slayzone/projects-contracts'
import { placementOn } from '@slayzone/projects-contracts'
import {
  ProjectLockPopover,
  ProjectLockScreen,
  clearLockOverrides,
  useProjectLockState
} from '@slayzone/projects'

/**
 * A project's Home controls in the title row of a view scoped to it (the project
 * dashboard): its lock.
 */
export interface ProjectViewControlsProps {
  project: Project
  onUpdateProject: (project: Project) => void
}

export function ProjectViewControls({
  project,
  onUpdateProject
}: ProjectViewControlsProps): React.JSX.Element {
  const { overrideActive } = useProjectLockState(project)
  return (
    <div className="flex shrink-0 items-center gap-1">
      {overrideActive && (
        <Button
          variant="ghost"
          size="sm"
          className="h-7 gap-1.5 px-2 text-xs font-medium text-amber-600 dark:text-amber-400"
          onClick={() => {
            clearLockOverrides(project.id)
            onUpdateProject(project)
          }}
        >
          <Lock className="size-3.5" />
          Re-lock
        </Button>
      )}
      <ProjectLockPopover project={project} onUpdated={onUpdateProject} />
      <div aria-hidden className="mx-1 h-4 w-px bg-border" />
    </div>
  )
}

/**
 * A project dashboard's page while its project cannot be worked in, as the project's
 * Home showed it: the lock screen in place of everything, or its missing folder under
 * the title row. Otherwise the page itself (with the last refresh's failures, if any).
 */
export interface ProjectViewGateProps {
  project: Project | null
  header: ReactNode
  children: ReactNode
  /** The project's folder is missing (or outside its computer's allowed folders). */
  pathMissing: boolean
  pathRefused: boolean
  onFixPath: () => void
  refreshErrors: string[]
  onUpdateProject: (project: Project) => void
}

export function ProjectViewGate({
  project,
  header,
  children,
  pathMissing,
  pathRefused,
  onFixPath,
  refreshErrors,
  onUpdateProject
}: ProjectViewGateProps): React.JSX.Element {
  const { locked } = useProjectLockState(project)
  if (project && locked && project.lock_config)
    return (
      <div className="flex min-h-0 flex-1 flex-col p-4">
        <ProjectLockScreen
          // Fresh countdown per project + lock: remaining is sampled at mount.
          key={`${project.id}:${project.lock_config.locked_until ?? ''}`}
          project={project}
          lockedUntil={project.lock_config.locked_until}
          schedule={project.lock_config.schedule}
          onUnlocked={onUpdateProject}
        />
      </div>
    )
  return (
    <>
      {header}
      {refreshErrors.length > 0 && (
        <p role="alert" className="mx-4 mt-2 text-sm text-destructive">
          Couldn’t refresh: {refreshErrors.join(', ')}. Some data may be out of date.
        </p>
      )}
      {project && pathMissing ? (
        <div className="flex flex-1 items-center justify-center">
          <div className="space-y-4 text-center">
            <AlertTriangle className="mx-auto h-8 w-8 text-amber-500" />
            <p className="text-lg font-medium">
              {pathRefused
                ? 'Project folder is outside the folders this computer allows'
                : 'Project path not found'}
            </p>
            <p className="text-sm text-muted-foreground">
              <code className="rounded bg-muted px-2 py-1">
                {placementOn(project, project.resolved_computer_id)?.path}
              </code>
            </p>
            <Button onClick={onFixPath}>Update path</Button>
          </div>
        </div>
      ) : (
        children
      )}
    </>
  )
}
