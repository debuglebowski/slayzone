import {
  Activity,
  AppWindow,
  Bot,
  Clock,
  Cpu,
  FileCode,
  FileText,
  GitBranch,
  GitPullRequest,
  Globe,
  Inbox,
  LayoutList,
  ListChecks,
  Paperclip,
  Zap
} from 'lucide-react'
import {
  artifactIdOf,
  webPageLabel,
  type ProjectViewPanelKind,
  type ViewPanelKind
} from '@slayzone/task-contracts'
import { soleProjectOf } from '@slayzone/tabs-state'
import type {
  LayoutPanelKindDef,
  LayoutPanelProps,
  LayoutPanelRegistry
} from '../layout/LayoutHostContext'
import { PanelFrame } from '../layout/PanelFrame'
import { InboxPanel } from './InboxPanel'
import { TimelinePanel } from './TimelinePanel'
import { OrchestratorPanel } from './OrchestratorPanel'
import { PortalPanel } from './PortalPanel'
import { ViewActivityPanel } from './ViewActivityPanel'
import { ViewWebPanel } from './ViewWebPanel'
import { useViewContext } from './ViewContext'
import { injectedViewPanels } from './viewInjected'

export {
  registerViewPanels,
  useDeleteView,
  useViewArtifactFiles,
  type InjectedViewPanels,
  type ViewArtifactFile
} from './viewInjected'

/**
 * The panels of a view (docs/plans/spaces-and-views.md, phase 2): what a view's layout
 * host renders. Inbox, Activity and Timeline read across tasks; Pull requests is the
 * review inbox (my PRs across GitHub, injected: built on worktrees); Tasks is the Home board,
 * Artifacts / Artifact are the view's own files (the task's artifact panels, on the
 * view's owner id), Orchestrator is a task's own agent panel (the task page hosted
 * in the view) and Portal a task's whole page. Editor, Git, Processes and Automations
 * are the view's project's own (a view scoped to one project). Those are injected by the composing app
 * (`registerViewPanels`, ./viewInjected), since they are built on top of task.
 */

/** A view panel kind: what the layout engine needs, and its place in Add panel. */
export interface ViewPanelKindDef extends LayoutPanelKindDef {
  /** Add panel's section. */
  group: 'Attention' | 'Tasks' | 'Project' | 'Orchestration' | 'Pages & files'
  /** The shortcut that toggles it (a project dashboard's, as on the project's Home). */
  shortcutId?: string
}

/** Add panel's sections, in order. */
export const VIEW_PANEL_GROUPS: readonly ViewPanelKindDef['group'][] = [
  'Attention',
  'Tasks',
  'Project',
  'Orchestration',
  'Pages & files'
]

export const VIEW_KIND_DEFS: { readonly [K in ViewPanelKind]: ViewPanelKindDef } = {
  inbox: {
    label: 'Inbox',
    icon: Inbox,
    iconClassName: 'text-warning-foreground',
    keepAlive: 'activity',
    suspense: false,
    multiInstance: true,
    group: 'Attention'
  },
  prs: {
    label: 'Pull requests',
    icon: GitPullRequest,
    iconClassName: 'text-success',
    keepAlive: 'activity',
    // Built above task (worktrees' review inbox), injected by the app; its PR view is a
    // lazy chunk of its own.
    suspense: true,
    multiInstance: true,
    group: 'Attention'
  },
  triage: {
    label: 'Triage',
    icon: ListChecks,
    iconClassName: 'text-primary',
    keepAlive: 'activity',
    // Built above task (tasks' triage), injected by the app as a lazy chunk.
    suspense: true,
    multiInstance: true,
    group: 'Attention'
  },
  tasks: {
    label: 'Tasks',
    icon: LayoutList,
    iconClassName: 'text-chart-2',
    keepAlive: 'activity',
    suspense: false,
    multiInstance: true,
    group: 'Tasks'
  },
  activity: {
    label: 'Activity',
    icon: Activity,
    iconClassName: 'text-muted-foreground',
    keepAlive: 'activity',
    suspense: false,
    multiInstance: true,
    group: 'Attention'
  },
  orchestrator: {
    label: 'Orchestrator',
    icon: Bot,
    iconClassName: 'text-agent',
    // A task's agent: it stays mounted in a hidden tab and parks itself, like a task's.
    keepAlive: 'mounted',
    suspense: false,
    multiInstance: true,
    group: 'Orchestration'
  },
  portal: {
    label: 'Portal',
    icon: AppWindow,
    iconClassName: 'text-chart-2',
    // A task's whole page: it stays mounted in a hidden tab, like the task's own tab.
    keepAlive: 'mounted',
    suspense: false,
    multiInstance: true,
    group: 'Tasks'
  },
  timeline: {
    label: 'Timeline',
    icon: Clock,
    iconClassName: 'text-info',
    keepAlive: 'activity',
    suspense: false,
    multiInstance: true,
    group: 'Attention'
  },
  web: {
    label: 'Web page',
    icon: Globe,
    iconClassName: 'text-chart-1',
    keepAlive: 'mounted',
    suspense: false,
    multiInstance: true,
    group: 'Pages & files'
  },
  artifacts: {
    label: 'Artifacts',
    icon: Paperclip,
    iconClassName: 'text-chart-5',
    keepAlive: 'activity',
    // The artifact panels are code-split (task-artifacts), as in a task.
    suspense: true,
    multiInstance: true,
    group: 'Pages & files'
  },
  artifact: {
    label: 'Artifact',
    icon: FileText,
    iconClassName: 'text-chart-5',
    keepAlive: 'activity',
    suspense: true,
    multiInstance: true,
    group: 'Pages & files'
  },
  // The project's own panels (a view scoped to one project), as in the project's Home.
  editor: {
    label: 'Editor',
    icon: FileCode,
    iconClassName: 'text-chart-2',
    // Open files and unsaved edits survive switching tabs.
    keepAlive: 'mounted',
    suspense: true,
    multiInstance: true,
    group: 'Project',
    shortcutId: 'panel-editor'
  },
  git: {
    label: 'Git',
    icon: GitBranch,
    iconClassName: 'text-warning',
    keepAlive: 'activity',
    suspense: true,
    multiInstance: true,
    group: 'Project',
    shortcutId: 'panel-git'
  },
  processes: {
    label: 'Processes',
    icon: Cpu,
    iconClassName: 'text-chart-3',
    keepAlive: 'activity',
    suspense: true,
    multiInstance: true,
    group: 'Project',
    shortcutId: 'panel-processes'
  },
  automations: {
    label: 'Automations',
    icon: Zap,
    iconClassName: 'text-chart-4',
    keepAlive: 'activity',
    suspense: true,
    multiInstance: true,
    group: 'Project',
    shortcutId: 'panel-automations'
  }
}

function Missing({ panelId, kind }: { panelId: string; kind: ViewPanelKind }): React.JSX.Element {
  return (
    <PanelFrame kind={kind} panelId={panelId} className="flex items-center justify-center">
      <span className="text-xs text-muted-foreground">
        {VIEW_KIND_DEFS[kind].label} is not available here.
      </span>
    </PanelFrame>
  )
}

function TasksKind(props: LayoutPanelProps): React.JSX.Element {
  const { projectIds } = useViewContext()
  const Tasks = injectedViewPanels()?.tasks
  return Tasks ? (
    <Tasks {...props} projectIds={projectIds} />
  ) : (
    <Missing panelId={props.panelId} kind="tasks" />
  )
}

/** The review inbox (my pull requests across GitHub), for the view's projects. */
function PrsKind(props: LayoutPanelProps): React.JSX.Element {
  const { projectIds } = useViewContext()
  const Prs = injectedViewPanels()?.prs
  return Prs ? (
    <Prs {...props} projectIds={projectIds} />
  ) : (
    <Missing panelId={props.panelId} kind="prs" />
  )
}

/** Triage: new tasks across the view's projects, to accept, decline, mark or snooze. */
function TriageKind(props: LayoutPanelProps): React.JSX.Element {
  const { projectIds } = useViewContext()
  const Triage = injectedViewPanels()?.triage
  return Triage ? (
    <Triage {...props} projectIds={projectIds} />
  ) : (
    <Missing panelId={props.panelId} kind="triage" />
  )
}

function ArtifactsViewKind(props: LayoutPanelProps): React.JSX.Element {
  const Artifacts = injectedViewPanels()?.artifacts
  return Artifacts ? <Artifacts {...props} /> : <Missing panelId={props.panelId} kind="artifacts" />
}

function ArtifactViewKind(props: LayoutPanelProps): React.JSX.Element {
  const Artifact = injectedViewPanels()?.artifact
  return Artifact ? <Artifact {...props} /> : <Missing panelId={props.panelId} kind="artifact" />
}

/**
 * One of the view's project's own panels; it asks for one project when the view shows
 * several, or all.
 */
function projectKind(kind: ProjectViewPanelKind) {
  return function ProjectViewKind(props: LayoutPanelProps): React.JSX.Element {
    const project = soleProjectOf(useViewContext())
    const Project = injectedViewPanels()?.project
    if (!Project) return <Missing panelId={props.panelId} kind={kind} />
    if (!project)
      return (
        <PanelFrame
          kind={kind}
          panelId={props.panelId}
          className="flex items-center justify-center"
        >
          <span className="px-4 text-center text-xs text-muted-foreground">
            {VIEW_KIND_DEFS[kind].label} shows one project: pick just that one in Configure view.
          </span>
        </PanelFrame>
      )
    return <Project {...props} kind={kind} projectId={project} />
  }
}

export const VIEW_PANEL_REGISTRY: LayoutPanelRegistry<ViewPanelKind> = {
  defs: VIEW_KIND_DEFS,
  components: {
    inbox: InboxPanel,
    prs: PrsKind,
    triage: TriageKind,
    tasks: TasksKind,
    activity: ViewActivityPanel,
    timeline: TimelinePanel,
    orchestrator: OrchestratorPanel,
    portal: PortalPanel,
    web: ViewWebPanel,
    artifacts: ArtifactsViewKind,
    artifact: ArtifactViewKind,
    editor: projectKind('editor'),
    git: projectKind('git'),
    processes: projectKind('processes'),
    automations: projectKind('automations')
  },
  tabAccessories: {},
  tabMeta: (instance, names) => {
    const kind = instance.kind as ViewPanelKind
    const def = VIEW_KIND_DEFS[kind] ?? VIEW_KIND_DEFS.inbox
    const url = typeof instance.settings.url === 'string' ? instance.settings.url : ''
    const file =
      kind === 'artifact'
        ? names.artifacts?.find((a) => a.id === artifactIdOf(instance))?.title
        : undefined
    return {
      label: instance.name ?? (kind === 'web' && url ? webPageLabel(url) : (file ?? def.label)),
      icon: def.icon
    }
  },
  newPanelLike: (instance) => {
    const kind = instance.kind as ViewPanelKind
    // An Artifact panel is about one file: another needs a file (Add panel ▸ Artifact).
    if (kind === 'artifact') return null
    return kind in VIEW_KIND_DEFS ? { kind, label: VIEW_KIND_DEFS[kind].label } : null
  }
}
