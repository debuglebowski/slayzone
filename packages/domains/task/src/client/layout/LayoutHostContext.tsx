import { createContext, use } from 'react'
import type { ComponentType, ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import type { LayoutTerminalTab, PanelInstance } from '@slayzone/task-contracts'
import type { PanelGroupTabs } from './strip'

/**
 * The layout host: what the generic layout engine (TaskLayoutView, its columns,
 * tab groups and strips, PanelFrame, the drag layer) reads from the page that
 * hosts it. The task page provides one built from its own state; any other
 * workspace with panels (a view, docs/plans/spaces-and-views.md) provides its own,
 * with its own panel kinds. The engine never reads a host's own context: what a
 * host's panel bodies need they read from the host (the task's: TaskPageContext,
 * which the registry's `PanelScope` re-provides per panel).
 */

/**
 * What a panel does while its host is not the one in view (a task tab in the
 * background).
 * - `activity`: wrapped in React <Activity>, hidden (effects unmounted, state kept).
 * - `mounted`: stays mounted and rendered; the kind parks itself. Browser and web
 *   keep their WebContentsView painting off-screen (Activity's cleanup would destroy
 *   the view and reset playback); the agent's terminal takes `isActive` itself.
 */
export type PanelKeepAlive = 'activity' | 'mounted'

/** What a panel kind is to the layout engine. A host's kind table may say more. */
export interface LayoutPanelKindDef {
  label: string
  icon: LucideIcon
  /**
   * Theme-token text colour of the kind's icon where kinds are told apart at a
   * glance (group toggles, an Add panel menu).
   */
  iconClassName: string
  keepAlive: PanelKeepAlive
  /** Wrapped in Suspense with the panel skeleton (its content is code-split). */
  suspense: boolean
  /** More than one instance may exist ("New <kind> panel"). */
  multiInstance: boolean
  /**
   * As the shown tab of a group, its header holds the group's tabs (a header that
   * holds just the panel's name); otherwise they get a row of their own (PanelFrame).
   */
  groupTabsInHeader?: boolean
}

/** Props every panel kind component takes: which panel instance it renders. */
export interface LayoutPanelProps {
  /** The instance id (`instance.id`): a task's primary instance's is its legacy panel id. */
  panelId: string
  instance: PanelInstance
}

/** What a kind's tab accessory gets: the instance, and whether its tab is the active one. */
export interface PanelTabAccessoryProps {
  instance: PanelInstance
  selected: boolean
}

/** What a panel tab may name besides the instance: the host's web panels and artifacts. */
export interface PanelTabNames {
  webPanels: readonly { id: string; name: string }[]
  artifacts?: readonly { id: string; title: string }[]
  terminalTabs?: readonly LayoutTerminalTab[]
}

/** Another panel like an existing one: what its tab menu's "New <label> panel" adds. */
export interface LayoutNewPanel<K extends string = string> {
  kind: K
  label: string
  settings?: Record<string, unknown>
}

/** Wraps every placed panel; `active` is false for a background tab. */
export interface LayoutPanelScopeProps {
  active: boolean
  children: ReactNode
}

/**
 * A host's panel kinds, keyed by kind. Hosts define theirs once at module scope
 * (a stable object: the engine reads it during render).
 */
export interface LayoutGroupHeaderProps {
  group: PanelGroupTabs
  /** Panel whose own controls go at the right of this group's strip. */
  controlsId: string
}

export interface LayoutPanelRegistry<K extends string = string> {
  defs: { readonly [P in K]: LayoutPanelKindDef }
  components: { readonly [P in K]: ComponentType<LayoutPanelProps> }
  /** Extra controls a kind puts on its tab in a tab strip, beside the name. */
  tabAccessories: { readonly [P in K]?: ComponentType<PanelTabAccessoryProps> }
  /** A panel tab's label and icon (also the drag chip's). */
  tabMeta: (
    instance: PanelInstance,
    names: PanelTabNames
  ) => { label: string; icon: ComponentType<{ className?: string }> }
  GroupHeader?: ComponentType<LayoutGroupHeaderProps>
  groupHeaderFor?: (instance: PanelInstance | undefined) => boolean
  closeTabInMenu?: (instance: PanelInstance) => boolean
  /** The tab menu's "New <label> panel": null (or absent) when the kind stays single. */
  newPanelLike?: (instance: PanelInstance, names: PanelTabNames) => LayoutNewPanel<K> | null
  /**
   * Wraps each placed panel inside the engine's per-panel providers: the host
   * re-provides its own context there (the task page: inactive for a background tab).
   */
  PanelScope?: ComponentType<LayoutPanelScopeProps>
  /**
   * Wraps each panel's body inside its frame (the task's: the panel ⋯ menu its header
   * reads). `enabled`: the frame has chrome (not the explode-mode cell).
   */
  PanelBody?: ComponentType<LayoutPanelBodyProps>
}

export interface LayoutPanelBodyProps {
  panelId: string
  enabled: boolean
  children: ReactNode
}

/** Who owns a panel across windows: a panel open in another window shows a stub here. */
export interface LayoutPanelOwnership {
  hasOtherOwner: (panelId: string) => boolean
  claim: (panelId: string) => unknown
  claimAndCloseOther: (panelId: string) => unknown
}

/** The host's panel bookkeeping: ownership, focus, resolved sizes and adding panels. */
export interface LayoutHostPanels<K extends string = string> {
  ownership: LayoutPanelOwnership
  /** The panel holding focus, by panel id. */
  focusedPanel: string | null
  multipleVisiblePanels: boolean
  resolvedWidths: Record<string, number>
  panelOrderIdx: Record<string, number>
  /** New panels may be added here, and panels moved (their header drags them). */
  canAddPanels: boolean
  /**
   * Add a new instance of `kind`: a tab in `nextTo`'s group, else a new column;
   * `split`: shown beside `nextTo`, in its pill.
   * (Method syntax: a host's narrower kind union still fits `LayoutHost<string>`.)
   */
  addPanel(
    kind: K,
    nextTo?: string,
    settings?: Record<string, unknown>,
    opts?: { split?: boolean }
  ): void
  /** Merge into an instance's settings. */
  updateInstanceSettings(instanceId: string, patch: Record<string, unknown>): void
}

export interface LayoutHost<K extends string = string> {
  /** The host is in view (a task tab in the background: false). */
  isActive: boolean | undefined
  /** Owns keyboard shortcuts. */
  shortcutActive: boolean | undefined
  /** False for a viewer: nothing offers an edit. */
  canEdit: boolean
  panels: LayoutHostPanels<K>
  /** What tab labels may name (see `LayoutPanelRegistry.tabMeta`). */
  tabNames: PanelTabNames
  registry: LayoutPanelRegistry<K>
}

const LayoutHostContext = createContext<LayoutHost | null>(null)

export function LayoutHostProvider<K extends string>({
  value,
  children
}: {
  value: LayoutHost<K>
  children: ReactNode
}): React.JSX.Element {
  return <LayoutHostContext value={value}>{children}</LayoutHostContext>
}

/** The enclosing layout host. The layout engine renders only inside one. */
export function useLayoutHost(): LayoutHost {
  const value = use(LayoutHostContext)
  if (!value) throw new Error('useLayoutHost: no LayoutHostProvider above this layout')
  return value
}

/** A kind the host has a component for (a newer app's kind renders nothing here). */
export function hasPanelKind<K extends string>(
  registry: LayoutPanelRegistry<K>,
  kind: string
): kind is K {
  return Object.hasOwn(registry.components, kind)
}

/** Kind `kind`'s definition; throws for a kind the host does not have. */
export function panelKindDef(registry: LayoutPanelRegistry, kind: string): LayoutPanelKindDef {
  if (!Object.hasOwn(registry.defs, kind))
    throw new Error(`panelKindDef: the layout host has no panel kind "${kind}"`)
  return registry.defs[kind]
}
