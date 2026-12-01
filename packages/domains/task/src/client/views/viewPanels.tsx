import { Activity, Bot, Clock, FileText, Globe, Inbox, LayoutList, Paperclip } from 'lucide-react'
import { artifactIdOf, webPageLabel, type ViewPanelKind } from '@slayzone/task-contracts'
import type {
  LayoutPanelKindDef,
  LayoutPanelProps,
  LayoutPanelRegistry
} from '../layout/LayoutHostContext'
import { PanelFrame } from '../layout/PanelFrame'
import { InboxPanel } from './InboxPanel'
import { TimelinePanel } from './TimelinePanel'
import { OrchestratorPanel } from './OrchestratorPanel'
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
 * host renders. Inbox, Activity and Timeline read across tasks; Tasks is the Home board,
 * Artifacts / Artifact are the view's own files (the task's artifact panels, on the
 * view's owner id), and Orchestrator is a task's own agent panel (the task page hosted
 * in the view): those are injected by the composing app (`registerViewPanels`,
 * ./viewInjected), since they are built on top of task.
 */

/** A view panel kind: what the layout engine needs, and its place in Add panel. */
export interface ViewPanelKindDef extends LayoutPanelKindDef {
  /** Add panel's section. */
  group: 'Attention' | 'Tasks' | 'Orchestration' | 'Pages & files'
  /** A word on what it shows, beside its name in Add panel. */
  hint?: string
}

/** Add panel's sections, in order. */
export const VIEW_PANEL_GROUPS: readonly ViewPanelKindDef['group'][] = [
  'Attention',
  'Tasks',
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
    group: 'Attention',
    hint: 'questions + updates'
  },
  tasks: {
    label: 'Tasks',
    icon: LayoutList,
    iconClassName: 'text-chart-2',
    keepAlive: 'activity',
    suspense: false,
    multiInstance: true,
    group: 'Tasks',
    hint: 'list · board · map'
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
    group: 'Orchestration',
    hint: 'chat'
  },
  timeline: {
    label: 'Timeline',
    icon: Clock,
    iconClassName: 'text-info',
    keepAlive: 'activity',
    suspense: false,
    multiInstance: true,
    group: 'Attention',
    hint: 'waiting on you'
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
    group: 'Pages & files',
    hint: 'all on this view'
  },
  artifact: {
    label: 'Artifact',
    icon: FileText,
    iconClassName: 'text-chart-5',
    keepAlive: 'activity',
    suspense: true,
    multiInstance: true,
    group: 'Pages & files'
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
  const { scope } = useViewContext()
  const Tasks = injectedViewPanels()?.tasks
  return Tasks ? (
    <Tasks {...props} projectId={scope} />
  ) : (
    <Missing panelId={props.panelId} kind="tasks" />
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

export const VIEW_PANEL_REGISTRY: LayoutPanelRegistry<ViewPanelKind> = {
  defs: VIEW_KIND_DEFS,
  components: {
    inbox: InboxPanel,
    tasks: TasksKind,
    activity: ViewActivityPanel,
    timeline: TimelinePanel,
    orchestrator: OrchestratorPanel,
    web: ViewWebPanel,
    artifacts: ArtifactsViewKind,
    artifact: ArtifactViewKind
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
