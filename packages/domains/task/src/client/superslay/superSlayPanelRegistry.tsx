import { createContext, use, useMemo, type ReactNode } from 'react'
import { AppWindow, Bot, History, LayoutList } from 'lucide-react'
import type { SuperSlayPanel } from '@slayzone/tabs-state'
import type {
  LayoutPanelKindDef,
  LayoutPanelProps,
  LayoutPanelRegistry
} from '../layout/LayoutHostContext'
import { useLayoutHost } from '../layout/LayoutHostContext'
import { PanelFrame } from '../layout/PanelFrame'
import { TimelinePanel } from '../views/TimelinePanel'
import { VIEW_KIND_DEFS } from '../views/viewPanels'

/**
 * SuperSlay's panels as the layout engine's panel kinds (its layout host's registry):
 * the queue, the task being slain, an agent, the history — SuperSlay's own, their
 * content from SuperSlayView — and a view's Timeline panel.
 */
export type SuperSlayPanelKind =
  | 'superslay-queue'
  | 'superslay-task'
  | 'superslay-agent'
  | 'superslay-history'
  | 'timeline'

/** What SuperSlay's own panels show; `isActive`: not a tab in the background. */
export type SuperSlayPanelContent = {
  readonly [P in Exclude<SuperSlayPanel, 'timeline'>]: (isActive: boolean) => ReactNode
}

export const SuperSlayPanelContentContext = createContext<SuperSlayPanelContent | null>(null)

const DEFS: { readonly [K in SuperSlayPanelKind]: LayoutPanelKindDef } = {
  'superslay-queue': {
    label: 'Queue',
    icon: LayoutList,
    iconClassName: 'text-chart-2',
    keepAlive: 'activity',
    suspense: false,
    multiInstance: false
  },
  'superslay-task': {
    label: 'Task',
    icon: AppWindow,
    iconClassName: 'text-info',
    // A task's whole page: it stays mounted in a hidden tab, like a Portal's.
    keepAlive: 'mounted',
    suspense: false,
    multiInstance: false
  },
  'superslay-agent': {
    label: 'Agent',
    icon: Bot,
    iconClassName: 'text-agent',
    // A task's agent: it stays mounted in a hidden tab and parks itself.
    keepAlive: 'mounted',
    suspense: false,
    multiInstance: false
  },
  'superslay-history': {
    label: 'History',
    icon: History,
    iconClassName: 'text-chart-5',
    keepAlive: 'activity',
    suspense: false,
    multiInstance: false
  },
  timeline: { ...VIEW_KIND_DEFS.timeline, multiInstance: false }
}

/** One of SuperSlay's own panels: its content, in the frame every panel renders in. */
function ownPanel(panel: Exclude<SuperSlayPanel, 'timeline'>, kind: SuperSlayPanelKind) {
  return function SuperSlayOwnPanel({ panelId }: LayoutPanelProps): React.JSX.Element {
    const content = use(SuperSlayPanelContentContext)
    const { isActive } = useLayoutHost()
    // Only this panel's own content: a move re-renders the task panel, not the agent or
    // the history (the context object is new whenever any panel's content is).
    const render = content?.[panel]
    const active = isActive !== false
    const body = useMemo(() => render?.(active), [render, active])
    return (
      <PanelFrame
        kind={kind}
        panelId={panelId}
        // The task's frame: thicker, glowing while the keys are the task's (index.css).
        frameClassName={panel === 'task' ? 'border-3' : undefined}
        className="flex flex-col overflow-hidden"
      >
        {body}
      </PanelFrame>
    )
  }
}

export const SUPERSLAY_PANEL_REGISTRY: LayoutPanelRegistry<SuperSlayPanelKind> = {
  defs: DEFS,
  components: {
    'superslay-queue': ownPanel('queue', 'superslay-queue'),
    'superslay-task': ownPanel('task', 'superslay-task'),
    'superslay-agent': ownPanel('agent', 'superslay-agent'),
    'superslay-history': ownPanel('history', 'superslay-history'),
    timeline: TimelinePanel
  },
  tabAccessories: {},
  tabMeta: (instance) => {
    const def = DEFS[instance.kind as SuperSlayPanelKind] ?? DEFS['superslay-task']
    return { label: instance.name ?? def.label, icon: def.icon }
  },
  // Each panel is there once: none to add.
  newPanelLike: () => null
}
