import type { ComponentType, ReactNode } from 'react'
import type { ProjectViewPanelKind, TaskLayout } from '@slayzone/task-contracts'
import { useTabStore } from '@slayzone/tabs-state'
import type { LayoutPanelProps } from '../layout/LayoutHostContext'
import type { AgentPlace } from '../agentPlace'

/**
 * What the composing app supplies to a view (docs/plans/spaces-and-views.md): the parts
 * built above task — the board, the view's artifact panels and hooks, a task's agent and
 * its whole page.
 * Handed over once at boot, like `taskPanels`.
 */

/** A task's agent shown in a view: its real agent panel (the task page, hosted outside its tab). */
export interface ViewTaskAgentProps {
  taskId: string
  /** Where the agent shows in this window (agentPlace.ts): unique per host. */
  place: AgentPlace
  /** On screen: the view is shown and this panel's tab is the active one. */
  isActive: boolean
  /** A column or divider drag is live: the terminal pauses its refits. */
  isResizing: boolean
}

/**
 * A task's whole page shown in a view (the Portal panel): its own page, hosted outside its
 * tab. The Portal mounts it only while it holds the task's page (taskPagePlace.ts).
 */
export interface ViewTaskPageProps extends ViewTaskAgentProps {
  /** After the task's title in its header: the Portal's task switcher. */
  titleAccessory: ReactNode
  /** What the page's "Close" does (its completed screen): the Portal lets the task go. */
  onClose: () => void
}

/** One of a view's artifacts, as menus and tab labels name it. */
export interface ViewArtifactFile {
  id: string
  title: string
}

export interface InjectedViewPanels {
  /** The Tasks panel: the Home board for `projectIds` (the view's; empty: all projects). */
  tasks: ComponentType<LayoutPanelProps & { projectIds: string[] }>
  /**
   * The Pull requests panel (review inbox: my PRs across GitHub), for `projectIds` (the
   * view's; empty: every project, and PRs of repos no project has).
   */
  prs?: ComponentType<LayoutPanelProps & { projectIds: string[] }>
  /**
   * The Triage panel: new tasks in triage for `projectIds` (the view's; empty: every
   * project), with one-key accept, decline, duplicate and snooze.
   */
  triage?: ComponentType<LayoutPanelProps & { projectIds: string[] }>
  /** All of the view's artifacts, the task's Artifacts panel on the view's own. */
  artifacts?: ComponentType<LayoutPanelProps>
  /** One of the view's artifacts (`settings.artifactId`). */
  artifact?: ComponentType<LayoutPanelProps>
  /** The view's artifacts (Add panel ▸ Artifact, tab labels). */
  useArtifactFiles?: (viewId: string) => readonly ViewArtifactFile[]
  /**
   * What deletes the data a view owns on the hub (its artifacts), before the view
   * itself goes; it rejects when that failed, and the view stays.
   */
  useEraseView?: () => (viewId: string) => Promise<void>
  /** A task's agent: the Orchestrator panel, the chat beside an Inbox question. */
  taskAgent?: ComponentType<ViewTaskAgentProps>
  /** A task's whole page: the Portal panel. */
  taskPage?: ComponentType<ViewTaskPageProps>
  /**
   * A project's own panel (Editor, Git, Processes, Automations) in a view scoped to
   * that project: what the project's Home showed beside its board.
   */
  project?: ComponentType<LayoutPanelProps & { kind: ProjectViewPanelKind; projectId: string }>
  /**
   * A scoped view's project controls in its title row, as the project's Home had them
   * (lock).
   */
  projectControls?: ComponentType<ViewProjectControlsProps>
  /**
   * What stands in for a scoped view's page while its project cannot be worked in: the
   * lock screen (in place of everything), or a missing folder (under the title row).
   */
  projectGate?: ComponentType<{ projectId: string; header: ReactNode; children: ReactNode }>
  /**
   * A project's dashboard (the view its 🏠 opens), kept on the project: its name, its
   * saved layout (unparsed) and what saves one (null: start afresh). Null while the
   * project is not known here.
   */
  useProjectDashboard?: (projectId: string) => ProjectDashboard | null
}

export interface ProjectDashboard {
  name: string
  /** The project's saved dashboard layout, as stored (parse with `parseTaskLayout`). */
  layout: unknown
  save: (layout: TaskLayout | null) => void
}

let injected: InjectedViewPanels | null = null
export function registerViewPanels(panels: InjectedViewPanels): void {
  injected = panels
}
export function injectedViewPanels(): InjectedViewPanels | null {
  return injected
}

/** A task's agent in a view; nothing where the app supplies none (a test host). */
export function ViewTaskAgent(props: ViewTaskAgentProps): React.JSX.Element {
  const TaskAgent = injected?.taskAgent
  return TaskAgent ? (
    <TaskAgent {...props} />
  ) : (
    <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
      The agent is not available here.
    </div>
  )
}

/** A task's whole page in a view; nothing where the app supplies none (a test host). */
export function ViewTaskPage(props: ViewTaskPageProps): React.JSX.Element {
  const TaskPage = injected?.taskPage
  return TaskPage ? (
    <TaskPage {...props} />
  ) : (
    <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
      The task is not available here.
    </div>
  )
}

export interface ViewProjectControlsProps {
  projectId: string
}

/** A scoped view's project controls; nothing where the app supplies none. */
export function ViewProjectControls(props: ViewProjectControlsProps): React.JSX.Element | null {
  const Controls = injected?.projectControls
  return Controls ? <Controls {...props} /> : null
}

/** A scoped view's page behind its project's gate; the page itself where there is none. */
export function ViewProjectGate({
  projectId,
  header,
  children
}: {
  projectId: string | null
  header: ReactNode
  children: ReactNode
}): React.JSX.Element {
  const Gate = injected?.projectGate
  return Gate && projectId ? (
    <Gate projectId={projectId} header={header}>
      {children}
    </Gate>
  ) : (
    <>
      {header}
      {children}
    </>
  )
}

const useNoDashboard = (_projectId: string): ProjectDashboard | null => null

/** A project's dashboard, from the project (none where the app supplies none). */
export function useProjectDashboard(projectId: string): ProjectDashboard | null {
  return (injected?.useProjectDashboard ?? useNoDashboard)(projectId)
}

const NO_FILES: readonly ViewArtifactFile[] = []
const useNoArtifactFiles = (_viewId: string): readonly ViewArtifactFile[] => NO_FILES
const eraseNothing = async (_viewId: string): Promise<void> => undefined
const useNoEraser = (): ((viewId: string) => Promise<void>) => eraseNothing

/** The view's artifacts (none when the app injected no artifact panels). */
export function useViewArtifactFiles(viewId: string): readonly ViewArtifactFile[] {
  return (injected?.useArtifactFiles ?? useNoArtifactFiles)(viewId)
}

/**
 * Deleting a view: what it owns on the hub first (its artifacts, for good), then the
 * view. When the hub part fails the view stays, so nothing is left unreachable.
 */
export function useDeleteView(): (viewId: string) => Promise<void> {
  const erase = (injected?.useEraseView ?? useNoEraser)()
  return async (viewId) => {
    await erase(viewId)
    useTabStore.getState().deleteView(viewId)
  }
}
