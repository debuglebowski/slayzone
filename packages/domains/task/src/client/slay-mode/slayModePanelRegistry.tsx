import { createContext, use, useMemo, type ReactNode } from 'react'
import { AppWindow, Bot, History, LayoutList } from 'lucide-react'
import type { SlayModePanel } from '@slayzone/tabs-state'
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
 * Slay Mode's panels as the layout engine's panel kinds (its layout host's registry):
 * the queue, the task being slain, an agent, the history — Slay Mode's own, their
 * content from SlayModeView — and a view's Timeline panel.
 */
export type SlayModePanelKind =
  | 'slay-mode-queue'
  | 'slay-mode-task'
  | 'slay-mode-agent'
  | 'slay-mode-history'
  | 'timeline'

/** What Slay Mode's own panels show; `isActive`: not a tab in the background. */
export type SlayModePanelContent = {
  readonly [P in Exclude<SlayModePanel, 'timeline'>]: (isActive: boolean) => ReactNode
}

export const SlayModePanelContentContext = createContext<SlayModePanelContent | null>(null)

const DEFS: { readonly [K in SlayModePanelKind]: LayoutPanelKindDef } = {
  'slay-mode-queue': {
    label: 'Queue',
    icon: LayoutList,
    iconClassName: 'text-chart-2',
    keepAlive: 'activity',
    suspense: false,
    multiInstance: false
  },
  'slay-mode-task': {
    label: 'Task',
    icon: AppWindow,
    iconClassName: 'text-info',
    // A task's whole page: it stays mounted in a hidden tab, like a Portal's.
    keepAlive: 'mounted',
    suspense: false,
    multiInstance: false
  },
  'slay-mode-agent': {
    label: 'Agent',
    icon: Bot,
    iconClassName: 'text-agent',
    // A task's agent: it stays mounted in a hidden tab and parks itself.
    keepAlive: 'mounted',
    suspense: false,
    multiInstance: false
  },
  'slay-mode-history': {
    label: 'History',
    icon: History,
    iconClassName: 'text-chart-5',
    keepAlive: 'activity',
    suspense: false,
    multiInstance: false
  },
  timeline: { ...VIEW_KIND_DEFS.timeline, multiInstance: false }
}

/** One of Slay Mode's own panels: its content, in the frame every panel renders in. */
function ownPanel(panel: Exclude<SlayModePanel, 'timeline'>, kind: SlayModePanelKind) {
  return function SlayModeOwnPanel({ panelId }: LayoutPanelProps): React.JSX.Element {
    const content = use(SlayModePanelContentContext)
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

export const SLAY_MODE_PANEL_REGISTRY: LayoutPanelRegistry<SlayModePanelKind> = {
  defs: DEFS,
  components: {
    'slay-mode-queue': ownPanel('queue', 'slay-mode-queue'),
    'slay-mode-task': ownPanel('task', 'slay-mode-task'),
    'slay-mode-agent': ownPanel('agent', 'slay-mode-agent'),
    'slay-mode-history': ownPanel('history', 'slay-mode-history'),
    timeline: TimelinePanel
  },
  tabAccessories: {},
  tabMeta: (instance) => {
    const def = DEFS[instance.kind as SlayModePanelKind] ?? DEFS['slay-mode-task']
    return { label: instance.name ?? def.label, icon: def.icon }
  },
  // Each panel is there once: none to add.
  newPanelLike: () => null
}
