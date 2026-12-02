import { Suspense, useState } from 'react'
import type { GitTabId, ProjectViewPanelKind, Task } from '@slayzone/task-contracts'
import type { Project } from '@slayzone/projects-contracts'
import { defaultProjectRoot } from '@slayzone/projects-contracts'
import { PanelFrame, useLayoutHost } from '@slayzone/task/client'
import { useTRPCClient } from './trpc'
import { useHomeRepos } from './useHomeRepos'
import { AutomationsPanel, FileEditorView, ProcessesPanel, UnifiedGitPanel } from './lazy'

export interface ProjectViewPanelProps {
  panelId: string
  kind: ProjectViewPanelKind
  /** The view's project (null while the board has not loaded it). */
  project: Project | null
  projects: Project[]
  tasks: Task[]
  onOpenTask: (task: Task) => void
  updateProject: (project: Project) => void
  updateTask: (task: Task) => void
}

const pulse = <div className="h-full animate-pulse rounded bg-muted/30" />

/**
 * One of a project's own panels in its view (docs/plans/spaces-and-views.md): the
 * Editor, Git, Processes and Automations the project's Home showed beside its board,
 * as tabs of the view's layout. Rendered inside the project's hub scope (the caller's),
 * so its repos, files and processes come from the project's own computer.
 */
export function ProjectViewPanel({
  panelId,
  kind,
  project,
  projects,
  tasks,
  onOpenTask,
  updateProject,
  updateTask
}: ProjectViewPanelProps): React.JSX.Element {
  const trpcClient = useTRPCClient()
  const { isActive } = useLayoutHost()
  const { homeResolvedRepo, homeDetectedRepos, handleHomeRepoChange } = useHomeRepos(
    project,
    updateProject
  )
  const [gitTab, setGitTab] = useState<GitTabId | undefined>(undefined)
  const projectId = project?.id ?? ''
  const projectPath = homeResolvedRepo.path ?? defaultProjectRoot(project) ?? null
  return (
    <PanelFrame
      kind={kind}
      panelId={panelId}
      testId={`view-project-${kind}`}
      className="flex flex-col overflow-hidden"
    >
      {!project ? null : kind === 'editor' ? (
        <Suspense>
          <FileEditorView
            projectPath={projectPath ?? ''}
            // The project's files (its path scope): the computer confines every
            // editor path to its folder.
            target={{ projectId }}
          />
        </Suspense>
      ) : kind === 'git' ? (
        <Suspense fallback={pulse}>
          <UnifiedGitPanel
            projectId={projectId}
            projectPath={projectPath}
            visible={!!isActive}
            defaultTab={gitTab}
            onTabChange={setGitTab}
            tasks={tasks}
            projects={projects}
            onTaskClick={onOpenTask}
            onUpdateTask={(data) =>
              trpcClient.task.update.mutate(data).then((t) => {
                updateTask(t)
                return t
              })
            }
            detectedRepos={homeDetectedRepos}
            selectedRepoName={project.selected_repo}
            isRepoStale={homeResolvedRepo.stale}
            onRepoChange={handleHomeRepoChange}
          />
        </Suspense>
      ) : kind === 'processes' ? (
        <Suspense fallback={pulse}>
          <ProcessesPanel taskId={null} projectId={projectId} cwd={projectPath} />
        </Suspense>
      ) : (
        <Suspense fallback={pulse}>
          <AutomationsPanel projectId={projectId} />
        </Suspense>
      )}
    </PanelFrame>
  )
}
