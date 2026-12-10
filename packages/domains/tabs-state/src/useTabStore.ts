import { create } from 'zustand'
import { subscribeWithSelector } from 'zustand/middleware'
import { shallow } from 'zustand/shallow'
import { getHubIdForTask, hubAllows, useHubRegistryStore } from '@slayzone/transport/client'
import { getHubClient, getTrpcClient, type TabsStateTrpcClient } from './trpc'
import { startOpenTabsSync } from './open-tabs-sync'
import { DEFAULT_SIDEBAR_FOOTER_PINS, footerPinsWithNewDefaults, parsePins } from './footer-pins'
import type { LayoutLeftoversPreference, TaskStatus } from '@slayzone/task-contracts'
import type { ColumnConfig } from '@slayzone/projects-contracts'
import type { TreeGroupBy, TreeOrderBy, TreeOrderDir } from './tree-display'
import {
  CLASSIC_SPACE_ID,
  classicSpace,
  copySpace,
  defaultSpaces,
  ensureVisibleSpace,
  loadClassicSpace,
  loadSpaces,
  moveBlockTo,
  newBlock,
  newSpaceId,
  patchBlock,
  primaryProjectsBlock,
  resetSpace,
  setSeparatorAfter,
  type SeparatorScope,
  shownSpace,
  cloneBlock,
  TODAY_SPACE_ID,
  uniqueSpaceName,
  validActiveSpaceId,
  visibleSpaces,
  type BlockPatch,
  type ProjectsBlockConfig,
  type Space,
  type SpaceBlock,
  type SpaceBlockType,
  type SpaceIcon,
  type SpaceSwitcher
} from './spaces'
import { DEFAULT_SPACES_STUDIO, parseSpacesStudio, type SpacesStudioState } from './spaces-studio'
import {
  cleanViewPatch,
  dashboardProjectOf,
  dashboardViewId,
  newViewFrom,
  newViewId,
  parseViews,
  uniqueViewName,
  defaultViews,
  type ViewDef,
  type ViewIcon,
  type ViewSettingsPatch,
  type ViewTemplate
} from './views'
import type { TaskLayout } from '@slayzone/task-contracts'
import {
  deleteFolder,
  importHubGroups,
  renameFolder,
  type HubProjectGroups,
  type ProjectFolders
} from './project-folders'

export type ActiveView = 'tabs' | 'leaderboard' | 'usage-analytics' | 'context'

export type { TreeGroupBy, TreeOrderBy, TreeOrderDir }

export type TaskHeaderPanelMode = 'tabs' | 'menu'
export type TaskHeaderAlign = 'left' | 'right'
/**
 * How an unread task becomes read: `manual` = the task header's Mark read button
 * clears the flag; `auto` = navigating into the task clears it.
 */
export type MarkReadMode = 'manual' | 'auto'

// Tab type (matches TabBar.tsx in app)
export type Tab =
  | { type: 'home' }
  | {
      type: 'task'
      taskId: string
      title: string
      status?: TaskStatus
      isSubTask?: boolean
      isTemporary?: boolean
      /**
       * The hub that owns the task, recorded once its task has been seen (and
       * saved with the tabs). A tab is closed for a missing task only once THIS
       * hub has answered — another hub answering first proves nothing. Absent
       * (not seen yet, or saved before it was recorded) = wait for every hub.
       */
      hubId?: string
    }

type TaskTab = Extract<Tab, { type: 'task' }>

/**
 * An entry on the reopen (⌘⇧T) stack. `discarded` marks a tab whose close also
 * deleted its task — a temporary task has no home outside its tab. Reopening it
 * restores the task first, on `discarded.hubId`: the hub the close deleted it on
 * (absent = default hub), captured then because a deleted task drops out of the
 * hub-ownership map.
 */
export type ClosedTab = TaskTab & { discarded?: { hubId?: string } }

/**
 * Brings a `discarded` task back on its hub. Resolves to the restored task, or
 * null when it's gone for good (e.g. purged at boot). Throws when the restore
 * couldn't be attempted (hub unreachable) — the entry then stays on the stack.
 */
export type ClosedTabRestorer = (tab: ClosedTab) => Promise<TaskLookupTask | null>

export interface TaskLookupTask {
  id: string
  title?: string
  status?: TaskStatus
  parent_id?: string | null
  is_temporary?: boolean | number | null
  project_id?: string
  has_worktree?: boolean
}

/**
 * A task's worktree path as the client has it (§9 Phase 7d: read from the task's
 * computer; the board row carries none). Undefined = not known. Installed by the app
 * (from its path cache); only used to place a new tab next to its checkout siblings.
 */
let worktreePathOf: (task: TaskLookupTask) => string | null | undefined = () => undefined
export function setTabWorktreePathResolver(
  resolver: (task: TaskLookupTask) => string | null | undefined
): void {
  worktreePathOf = resolver
}

export interface TaskLookupProject {
  id: string
  path?: string | null
  /** Kanban column set — App.tsx reads it off the lookup to pick a status when
   *  converting a temporary task. */
  columns_config?: ColumnConfig[] | null
  /** Multi-hub: owning hub id (App fills it from useTasksData.hubIdByProject).
   *  Absent → default hub, so single-hub warm-pool routing is unchanged. */
  hubId?: string
}

/**
 * Callers hand in whole `Task` / `Project` records; the field sets above are
 * the only ones this store (or its readers) touch, and structural typing lets
 * the rest ride along untouched.
 */
export interface TaskLookup {
  tasks: TaskLookupTask[]
  projects: TaskLookupProject[]
}

/**
 * A change to the active space's Projects block (`primaryProjectsBlock`): what "the
 * project tree" settings outside the space builder edit (More › Show all projects,
 * Settings › Layout). `display` merges into the block's own.
 */
export interface ProjectsBlockUpdate {
  look?: ProjectsBlockConfig['look']
  projects?: ProjectsBlockConfig['projects']
  conditions?: ProjectsBlockConfig['conditions']
  subtasks?: ProjectsBlockConfig['subtasks']
  display?: Partial<ProjectsBlockConfig['display']>
}

/**
 * The browser panel's ⋯ items shown on its toolbar until the user changes them, in
 * toolbar order. `url` is the address bar.
 */
export const DEFAULT_BROWSER_TOOLBAR_PINS: readonly string[] = [
  'back',
  'forward',
  'reload',
  'url',
  'pick-element'
]

/**
 * The agent panel's ⋯ items shown on its header until the user changes them, in
 * header order: the buttons the header had before its items became pinnable.
 */
export const DEFAULT_AGENT_HEADER_PINS: readonly string[] = [
  'font-size',
  'sessions',
  'messages',
  'loop',
  'pause',
  'power'
]

/** `id` pinned at the end, or unpinned. */
function togglePin(pins: string[], id: string): string[] {
  return pins.includes(id) ? pins.filter((p) => p !== id) : [...pins, id]
}

/** `id` dropped where `overId` is; unchanged when either isn't pinned. */
function movePin(pins: string[], id: string, overId: string): string[] | null {
  const from = pins.indexOf(id)
  const to = pins.indexOf(overId)
  if (from < 0 || to < 0 || from === to) return null
  const next = [...pins]
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}

/** Saved footer pins with any default the user was never offered (`footer-pins.ts`). */
function footerPinsOf(
  pins: unknown,
  offered: unknown
): { sidebarFooterPins: string[]; sidebarFooterPinsOffered: string[] } {
  const out = footerPinsWithNewDefaults(pins, offered)
  return { sidebarFooterPins: out.pins, sidebarFooterPinsOffered: out.offered }
}

export interface TabState {
  // State
  tabs: Tab[]
  activeTabIndex: number
  activeView: ActiveView
  selectedProjectId: string
  closedTabs: ClosedTab[]
  /**
   * Per hub: its open task tabs as this client and the hub last agreed on (tab-bar
   * order). The base of the three-way merge in `open-tabs-sync.ts`; absent = never
   * synced with that hub.
   */
  openTabsSync: Record<string, string[]>
  projectScopedTabs: boolean
  /**
   * SuperSlay covers the window (`@slayzone/task` `superSlayStore` mirrors it): saved,
   * so a launch or reload reopens it, as it does the last tab and overlay.
   */
  superSlayOpen: boolean
  isLoaded: boolean
  // Registry id of the currently selected sidebar view (default 'projects').
  sidebarView: string
  // Custom pixel width override for the current resizable sidebar view. null = use view default.
  sidebarWidth: number | null
  // When true, the sidebar collapses to a hover-revealed floating panel.
  sidebarAutoHide: boolean
  // Ids of the tree toolbar's More-menu entries pinned to the footer row as buttons,
  // in footer order (`DEFAULT_SIDEBAR_FOOTER_PINS` until changed).
  // An id whose entry isn't offered right now (e.g. Leaderboard without Convex) just
  // shows nothing; it comes back when the entry does.
  sidebarFooterPins: string[]
  // The default footer pins this user has been offered (`footer-pins.ts`): a default
  // added later is pinned once for them, and stays unpinned once they unpin it.
  sidebarFooterPinsOffered: string[]
  // Ids of the browser panel's ⋯ items also shown on its toolbar, in toolbar order
  // (`DEFAULT_BROWSER_TOOLBAR_PINS` until changed). One list for every browser panel.
  browserToolbarPins: string[]
  // Ids of the agent panel's ⋯ items also shown on its header, in header order
  // (`DEFAULT_AGENT_HEADER_PINS` until changed). One list for every agent panel.
  agentHeaderPins: string[]
  // Spaces (`spaces.ts`): the tree sidebar's setups, in switcher order, the one shown,
  // and where the sidebar switches them. Persisted in this same `viewState` slice
  // rather than a settings key of their own: the upgrade from lenses reads the lenses
  // and the `tree*` settings saved here, and one record means one write, one read and
  // one retry path (`loadTabStoreState`).
  spaces: Space[]
  activeSpaceId: string
  spaceSwitcher: SpaceSwitcher
  // Spaces are experimental and off until turned on (Settings › Spaces). Off, the
  // sidebar shows `classicSpace` — the project tree as before spaces — and no switcher;
  // the spaces above stay as they are for when they are turned on again.
  spacesEnabled: boolean
  classicSpace: Space
  // The Spaces studio as it was left (Settings › Spaces): its preview data, zoom and
  // where its canvas was scrolled. Persisted so reopening it finds it unchanged.
  spacesStudio: SpacesStudioState
  // A block to pick in the Spaces studio when it next shows (a Views block's Edit…),
  // used up by the studio. Not persisted.
  studioFocus: { spaceId: string; blockId: string } | null
  // Views (`views.ts`): user-made workspaces the Home tab shows, in sidebar order, and
  // the one it shows (null: today's Home board). Same record as the spaces.
  // Off until turned on (Settings › Views), as spaces are: off, no view shows anywhere
  // (no Views block, Home is the board, a project's 🏠 its board) and none opens; the
  // views stay as they are for when they are turned on again.
  viewsEnabled: boolean
  views: ViewDef[]
  activeViewId: string | null
  // The dashboards saved as views were moved to their projects (once).
  dashboardsMoved: boolean
  // projectId → whether that project's row is expanded in the tree view. Lives
  // here rather than in TreeView component state so a remount (renderer reload,
  // wake from sleep) doesn't silently reset every project to collapsed.
  treeOpenProjects: Record<string, boolean>
  // Tasks block id → the keys of its folded sections. Persisted like
  // `treeOpenProjects`: switching spaces or reloading keeps what was folded.
  taskSectionsCollapsed: Record<string, string[]>
  // Tasks block id → section key → task id → when it arrived in that section (epoch
  // ms; 0 = already there when tracking began). Places arrivals in a manual order
  // (`TasksBlockConfig.arrivals`); persisted so a reload keeps them where they were.
  taskSectionArrivals: Record<string, Record<string, Record<string, number>>>
  // projectId → the keys of its folded tree groups (status column id, `p<n>`
  // priority, pinned/blocked/temp/none). Persisted like `treeOpenProjects`.
  treeGroupsCollapsed: Record<string, string[]>
  // Each slot is a hub ID; rows within a hub retain server order.
  sidebarHubOrder: string[]
  // Explode-mode arrangement. Task ids in the order the user dragged them into,
  // and the ids parked in the header tray. Persisted for the same reason as
  // `treeOpenProjects`: a renderer reload or a restart would otherwise silently
  // throw away a layout the user deliberately built. Reconciled against the open
  // tabs on read, so stale ids from closed tasks are harmless.
  explodeOrder: string[]
  explodeMinimized: string[]
  // Task-detail header layout.
  taskHeaderPanelMode: TaskHeaderPanelMode
  taskHeaderPanelAlign: TaskHeaderAlign
  taskHeaderTitleAlign: TaskHeaderAlign
  /** Switching layout with live panels it has no place for: ask, or always keep as tabs / close. */
  layoutSwitchLeftovers: LayoutLeftoversPreference
  /** How an unread task becomes read (see `MarkReadMode`). */
  markReadMode: MarkReadMode
  /** The task title row shows the task's pull request chip (default on). */
  taskHeaderShowPrChip: boolean
  // projectId → taskId of last active task tab, or 'home' if home tab was last active
  projectLastActiveTab: Record<string, string>

  // Internal — synced by App.tsx, not subscribed to by components
  _taskLookup: TaskLookup

  // Pure tab actions
  setActiveTabIndex: (index: number) => void
  setActiveView: (view: ActiveView) => void
  setSuperSlayOpen: (open: boolean) => void
  setSelectedProjectId: (id: string) => void
  // `opts.home` forces the project's home/kanban tab (used by the Home icon),
  // bypassing the restore-last-active-tab behavior used by rail/folder/search.
  selectProject: (projectId: string, opts?: { home?: boolean }) => void
  setProjectScopedTabs: (enabled: boolean) => void
  toggleProjectScopedTabs: () => void
  setSidebarView: (id: string) => void
  setSidebarWidth: (width: number | null) => void
  setSidebarAutoHide: (enabled: boolean) => void
  /** Pin a More-menu entry to the tree toolbar's footer row, or unpin it. */
  toggleSidebarFooterPin: (id: string) => void
  /** Move a pinned entry to where `overId` is (footer drag and drop). */
  moveSidebarFooterPin: (id: string, overId: string) => void
  /** Show the browser ⋯ item `id` on the toolbar (at the end), or stop showing it. */
  toggleBrowserToolbarPin: (id: string) => void
  /** Drop the pinned browser item `id` where `overId` is on the toolbar. */
  moveBrowserToolbarPin: (id: string, overId: string) => void
  /** Show the agent ⋯ item `id` on the header (at the end), or stop showing it. */
  toggleAgentHeaderPin: (id: string) => void
  /** Drop the pinned agent item `id` where `overId` is on the header. */
  moveAgentHeaderPin: (id: string, overId: string) => void
  setTreeProjectOpen: (projectId: string, open: boolean) => void
  setTaskSectionCollapsed: (blockId: string, sectionKey: string, collapsed: boolean) => void
  /** Replace a Tasks block's arrivals (`taskSectionArrivals`). */
  setTaskSectionArrivals: (
    blockId: string,
    arrivals: Record<string, Record<string, number>>
  ) => void
  setTreeGroupCollapsed: (projectId: string, groupKey: string, collapsed: boolean) => void
  setTreeProjectsOpen: (projectIds: string[], open: boolean) => void
  // Views. `openView` shows one in the Home tab (null: the Home board).
  openView: (id: string | null) => void
  /**
   * Add a view (named after `name`, or "New view" / the template's name), blank or
   * from a template (`VIEW_TEMPLATES`: Reviews), shown at once. Returns its id.
   */
  createView: (name?: string, template?: ViewTemplate) => string
  renameView: (id: string, name: string) => void
  setViewIcon: (id: string, icon: ViewIcon) => void
  /** Change a view's settings (Configure view): projects, task filters, badge, notify, phone, icon. */
  updateView: (id: string, patch: ViewSettingsPatch) => void
  setViewLayout: (id: string, layout: TaskLayout) => void
  /** Show a project's dashboard (its 🏠), which lives on the project. */
  openProjectView: (projectId: string) => void
  /**
   * The dashboards saved as views (`legacyDashboards`) are now on their projects: these
   * leave the views list (one shown is shown as its project's dashboard), and the move
   * is done; any other stays a view filtered to its project.
   */
  finishDashboardMove: (moved: readonly { viewId: string; projectId: string }[]) => void
  /** Copy a view next to it ("<name> copy"). Returns the copy's id (null: no such view). */
  duplicateView: (id: string) => string | null
  deleteView: (id: string) => void
  moveView: (id: string, toIndex: number) => void
  // Spaces. Every edit applies at once: the sidebar always shows the active space.
  /** Show a space in the sidebar. */
  applySpace: (id: string) => void
  /** Show the `index`-th visible space (⌃1–9). Out of range, or spaces off = nothing. */
  applySpaceAt: (index: number) => void
  /** Replace every space (the builder's undo/redo); the active one stays when it can. */
  setSpaces: (spaces: Space[]) => void
  setSpaceSwitcher: (switcher: SpaceSwitcher) => void
  setSpacesEnabled: (enabled: boolean) => void
  /** Views on or off (Settings › Views); off shows the Home board instead of a view. */
  setViewsEnabled: (enabled: boolean) => void
  setSpacesStudio: (patch: Partial<SpacesStudioState>) => void
  /** Ask the Spaces studio to pick this block (it does as it opens, or at once if open). */
  focusStudioBlock: (spaceId: string, blockId: string) => void
  clearStudioFocus: () => void
  /** A new space ("New space") with one heading, shown. Returns its id. */
  createSpace: (name?: string) => string
  /** A copy of a space right after it, shown. Returns its id. */
  duplicateSpace: (id: string) => string
  /** Delete a space; the last one stays. Deleting the shown one shows the first visible. */
  deleteSpace: (id: string) => void
  renameSpace: (id: string, name: string) => void
  setSpaceIcon: (id: string, icon: SpaceIcon) => void
  /** Hide or show a space in the switcher; the last visible one stays. */
  setSpaceHidden: (id: string, hidden: boolean) => void
  /** Add or remove the switcher's separator after a space (`setSeparatorAfter`). */
  setSpaceSeparatorAfter: (id: string, on: boolean, scope?: SeparatorScope) => void
  moveSpace: (id: string, toIndex: number) => void
  /** A built-in back as it ships. */
  resetSpaceToDefault: (id: string) => void
  /** Add a new block of `type` to a space (at `index`, default the end). Returns its id. */
  addBlock: (spaceId: string, type: SpaceBlockType, index?: number) => string | null
  updateBlock: (spaceId: string, blockId: string, patch: BlockPatch) => void
  /** Move a block to `toIndex` in `toSpaceId` (the same space or another). */
  moveBlock: (blockId: string, toSpaceId: string, toIndex: number) => void
  /** A copy of a block right after it. Returns its id. */
  duplicateBlock: (spaceId: string, blockId: string) => string | null
  removeBlock: (spaceId: string, blockId: string) => void
  /** Change the shown space's Projects block (`shownSpace`); nothing when it has none. */
  updateActiveProjectsBlock: (update: ProjectsBlockUpdate) => void
  /** Change a Projects block's folders (`project-folders.ts`); nothing when it is gone. */
  updateProjectFolders: (
    spaceId: string,
    blockId: string,
    change: (folders: ProjectFolders) => ProjectFolders
  ) => void
  /**
   * Hubs whose hub-wide folders (older releases) every Projects block has taken in
   * (`importHubProjectGroups`): each hub's are taken in once.
   */
  importedProjectGroupHubs: string[]
  /**
   * Add the old hub-wide folders of `hubIds` to every Projects block there is (each
   * space's and the plain tree's), then remember those hubs as done.
   */
  importHubProjectGroups: (
    hubIds: readonly string[],
    hub: HubProjectGroups,
    projectIds: readonly string[]
  ) => void
  setSidebarHubOrder: (hubOrder: string[]) => void
  setExplodeArrangement: (arrangement: { order?: string[]; minimized?: string[] }) => void
  setTaskHeaderPanelMode: (mode: TaskHeaderPanelMode) => void
  setTaskHeaderPanelAlign: (align: TaskHeaderAlign) => void
  setTaskHeaderTitleAlign: (align: TaskHeaderAlign) => void
  setLayoutSwitchLeftovers: (pref: LayoutLeftoversPreference) => void
  setMarkReadMode: (mode: MarkReadMode) => void
  setTaskHeaderShowPrChip: (show: boolean) => void
  setTabs: (tabs: Tab[]) => void
  reorderTabs: (from: number, to: number) => void
  openTask: (taskId: string) => void
  openTaskInBackground: (taskId: string) => void
  /** `discarded`: this close also deletes the task (see `ClosedTab`). */
  closeTab: (index: number, discarded?: ClosedTab['discarded']) => void
  closeTabByTaskId: (taskId: string) => void
  goBack: () => void
  /**
   * Reopen the most recently closed tab that still can be, skipping ones already
   * open or whose task is gone. A `discarded` entry is first restored through
   * `restore`; without one it's skipped like any other gone task.
   */
  reopenClosedTab: (restore?: ClosedTabRestorer) => Promise<void>

  // Internal
  _loadState: (state: {
    tabs: Tab[]
    activeTabIndex: number
    activeView?: ActiveView
    superSlayOpen?: boolean
    selectedProjectId: string
    projectScopedTabs?: boolean
    sidebarView?: string
    sidebarWidth?: number | null
    sidebarAutoHide?: boolean
    sidebarFooterPins?: unknown
    sidebarFooterPinsOffered?: unknown
    browserToolbarPins?: unknown
    agentHeaderPins?: unknown
    // Spaces, or — saved by an older release — lenses and `tree*` display settings:
    // read by `loadSpaces`, which validates every value.
    [key: `tree${string}`]: unknown
    spaces?: unknown
    activeSpaceId?: unknown
    spaceSwitcher?: unknown
    spacesEnabled?: unknown
    classicTree?: unknown
    spacesStudio?: unknown
    lenses?: unknown
    activeLensId?: unknown
    viewsEnabled?: unknown
    views?: unknown
    activeViewId?: unknown
    dashboardsMoved?: unknown
    treeOpenProjects?: Record<string, boolean>
    taskSectionsCollapsed?: unknown
    taskSectionArrivals?: unknown
    treeGroupsCollapsed?: unknown
    sidebarHubOrder?: string[]
    importedProjectGroupHubs?: unknown[]
    explodeOrder?: string[]
    explodeMinimized?: string[]
    taskHeaderPanelMode?: TaskHeaderPanelMode
    taskHeaderPanelAlign?: TaskHeaderAlign
    taskHeaderTitleAlign?: TaskHeaderAlign
    layoutSwitchLeftovers?: LayoutLeftoversPreference
    markReadMode?: MarkReadMode
    taskHeaderShowPrChip?: boolean
    projectLastActiveTab?: Record<string, string>
    closedTabs?: ClosedTab[]
    openTabsSync?: Record<string, unknown>
  }) => void
}

/** A persisted `closedTabs` entry, or null when it isn't one. `discarded` drives a
 *  hub write on reopen, so a malformed one is dropped rather than trusted. */
export function parseClosedTab(raw: unknown): ClosedTab | null {
  const t = raw as Partial<ClosedTab> | null
  if (t?.type !== 'task' || typeof t.taskId !== 'string') return null
  const { discarded, ...tab } = t as ClosedTab
  const hubId: unknown = discarded && typeof discarded === 'object' ? discarded.hubId : null
  if (hubId === undefined) return { ...tab, discarded: {} }
  if (typeof hubId === 'string') return { ...tab, discarded: { hubId } }
  return tab
}

function findWorktreeInsertIndex(taskId: string, tabs: Tab[], lookup: TaskLookup): number {
  const task = lookup.tasks.find((t) => t.id === taskId)
  if (!task?.project_id) return tabs.length
  const project = lookup.projects.find((p) => p.id === task.project_id)
  const checkoutOf = (t: TaskLookupTask, p: TaskLookupProject | undefined) =>
    t.has_worktree ? worktreePathOf(t) : p?.path
  const effectivePath = checkoutOf(task, project)
  if (!effectivePath) return tabs.length
  let lastSibling = -1
  for (let i = tabs.length - 1; i >= 0; i--) {
    const tab = tabs[i]
    if (tab.type !== 'task') continue
    const t = lookup.tasks.find((x) => x.id === tab.taskId)
    if (!t?.project_id) continue
    const p = lookup.projects.find((pr) => pr.id === t.project_id)
    const otherPath = checkoutOf(t, p)
    if (otherPath === effectivePath) {
      lastSibling = i
      break
    }
  }
  return lastSibling >= 0 ? lastSibling + 1 : tabs.length
}

/** The persisted `openTabsSync`: hub id → task ids; anything else is dropped. */
function parseOpenTabsSync(value: unknown): Record<string, string[]> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: Record<string, string[]> = {}
  for (const [hubId, ids] of Object.entries(value as Record<string, unknown>)) {
    if (Array.isArray(ids)) out[hubId] = ids.filter((id): id is string => typeof id === 'string')
  }
  return out
}

export const useTabStore = create<TabState>()(
  subscribeWithSelector((set, get) => ({
    tabs: [{ type: 'home' }],
    activeTabIndex: 0,
    activeView: 'tabs' as ActiveView,
    superSlayOpen: false,
    selectedProjectId: '',
    closedTabs: [],
    openTabsSync: {},
    projectScopedTabs: false,
    isLoaded: false,
    sidebarView: 'tree',
    sidebarWidth: null,
    sidebarAutoHide: false,
    sidebarFooterPins: [...DEFAULT_SIDEBAR_FOOTER_PINS],
    sidebarFooterPinsOffered: [...DEFAULT_SIDEBAR_FOOTER_PINS],
    browserToolbarPins: [...DEFAULT_BROWSER_TOOLBAR_PINS],
    agentHeaderPins: [...DEFAULT_AGENT_HEADER_PINS],
    spaces: defaultSpaces(),
    activeSpaceId: TODAY_SPACE_ID,
    spaceSwitcher: 'top' as SpaceSwitcher,
    spacesEnabled: false,
    classicSpace: classicSpace(),
    spacesStudio: DEFAULT_SPACES_STUDIO,
    studioFocus: null,
    viewsEnabled: false,
    views: defaultViews(),
    activeViewId: null,
    dashboardsMoved: false,
    treeOpenProjects: {},
    taskSectionsCollapsed: {},
    taskSectionArrivals: {},
    treeGroupsCollapsed: {},
    sidebarHubOrder: [],
    importedProjectGroupHubs: [],
    explodeOrder: [],
    explodeMinimized: [],
    taskHeaderPanelMode: 'tabs',
    taskHeaderPanelAlign: 'right',
    taskHeaderTitleAlign: 'left',
    layoutSwitchLeftovers: 'ask',
    markReadMode: 'manual',
    taskHeaderShowPrChip: true,
    projectLastActiveTab: {},
    _taskLookup: { tasks: [], projects: [] },

    setActiveTabIndex: (index) => set({ activeTabIndex: index, activeView: 'tabs' }),

    setActiveView: (view) => set({ activeView: view }),

    setSuperSlayOpen: (open) => set({ superSlayOpen: open }),

    setSelectedProjectId: (id) => set({ selectedProjectId: id }),

    selectProject: (projectId, opts) => {
      const { selectedProjectId, projectLastActiveTab, tabs } = get()
      // Home icon (opts.home) always lands on the home/kanban tab, even when
      // switching from another project. Same-project clicks also reset to home.
      if (opts?.home || selectedProjectId === projectId) {
        set({ selectedProjectId: projectId, activeTabIndex: 0, activeView: 'tabs' })
        return
      }
      const last = projectLastActiveTab[projectId]
      if (last && last !== 'home') {
        const idx = tabs.findIndex((t) => t.type === 'task' && t.taskId === last)
        if (idx >= 0) {
          set({ selectedProjectId: projectId, activeTabIndex: idx, activeView: 'tabs' })
          return
        }
      }
      set({ selectedProjectId: projectId, activeTabIndex: 0, activeView: 'tabs' })
    },

    setProjectScopedTabs: (enabled) => set({ projectScopedTabs: enabled }),

    toggleProjectScopedTabs: () => set((s) => ({ projectScopedTabs: !s.projectScopedTabs })),

    setSidebarView: (id) => set({ sidebarView: id }),

    setSidebarWidth: (width) => set({ sidebarWidth: width }),

    setSidebarAutoHide: (enabled) => set({ sidebarAutoHide: enabled }),

    toggleSidebarFooterPin: (id) =>
      set((s) => ({ sidebarFooterPins: togglePin(s.sidebarFooterPins, id) })),

    moveSidebarFooterPin: (id, overId) =>
      set((s) => {
        const next = movePin(s.sidebarFooterPins, id, overId)
        return next ? { sidebarFooterPins: next } : {}
      }),

    toggleBrowserToolbarPin: (id) =>
      set((s) => ({ browserToolbarPins: togglePin(s.browserToolbarPins, id) })),

    moveBrowserToolbarPin: (id, overId) =>
      set((s) => {
        const next = movePin(s.browserToolbarPins, id, overId)
        return next ? { browserToolbarPins: next } : {}
      }),
    toggleAgentHeaderPin: (id) =>
      set((s) => ({ agentHeaderPins: togglePin(s.agentHeaderPins, id) })),
    moveAgentHeaderPin: (id, overId) =>
      set((s) => {
        const next = movePin(s.agentHeaderPins, id, overId)
        return next ? { agentHeaderPins: next } : {}
      }),

    setTreeProjectOpen: (projectId, open) =>
      set((s) => ({ treeOpenProjects: { ...s.treeOpenProjects, [projectId]: open } })),
    setTaskSectionCollapsed: (blockId, sectionKey, collapsed) =>
      set((s) => ({
        taskSectionsCollapsed: toggleKey(s.taskSectionsCollapsed, blockId, sectionKey, collapsed)
      })),
    setTaskSectionArrivals: (blockId, arrivals) =>
      set((s) => ({ taskSectionArrivals: { ...s.taskSectionArrivals, [blockId]: arrivals } })),
    setTreeGroupCollapsed: (projectId, groupKey, collapsed) =>
      set((s) => ({
        treeGroupsCollapsed: toggleKey(s.treeGroupsCollapsed, projectId, groupKey, collapsed)
      })),
    setTreeProjectsOpen: (projectIds, open) =>
      set((s) => ({
        treeOpenProjects: {
          ...s.treeOpenProjects,
          ...Object.fromEntries(projectIds.map((id) => [id, open]))
        }
      })),

    applySpace: (id) => {
      if (get().spaces.some((s) => s.id === id)) set({ activeSpaceId: id })
    },
    applySpaceAt: (index) => {
      if (!get().spacesEnabled) return
      const space = visibleSpaces(get().spaces)[index]
      if (space) get().applySpace(space.id)
    },
    setSpaces: (next) => {
      const spaces = ensureVisibleSpace(next)
      set({ spaces, activeSpaceId: validActiveSpaceId(get().activeSpaceId, spaces) })
    },
    setSpaceSwitcher: (spaceSwitcher) => set({ spaceSwitcher }),
    setSpacesEnabled: (spacesEnabled) => set({ spacesEnabled }),
    setViewsEnabled: (viewsEnabled) =>
      set(viewsEnabled ? { viewsEnabled } : { viewsEnabled, activeViewId: null }),
    setSpacesStudio: (patch) => set((s) => ({ spacesStudio: { ...s.spacesStudio, ...patch } })),
    focusStudioBlock: (spaceId, blockId) => set({ studioFocus: { spaceId, blockId } }),
    clearStudioFocus: () => set({ studioFocus: null }),
    createSpace: (name) => {
      const { spaces } = get()
      const space: Space = {
        id: newSpaceId(),
        name: name?.trim() || uniqueSpaceName(spaces, 'New space'),
        icon: 'layers',
        builtin: null,
        hidden: false,
        blocks: [newBlock('heading', { config: { text: 'Start here' } })]
      }
      set({ spaces: [...spaces, space], activeSpaceId: space.id })
      return space.id
    },
    duplicateSpace: (id) => {
      const { spaces } = get()
      const index = spaces.findIndex((s) => s.id === id)
      if (index < 0) return id
      const copy = copySpace(spaces[index], spaces)
      set({
        spaces: [...spaces.slice(0, index + 1), copy, ...spaces.slice(index + 1)],
        activeSpaceId: copy.id
      })
      return copy.id
    },
    deleteSpace: (id) => {
      const { spaces, activeSpaceId } = get()
      const rest = spaces.filter((s) => s.id !== id)
      if (rest.length === spaces.length || rest.length === 0) return
      const next = ensureVisibleSpace(rest)
      set({
        spaces: next,
        activeSpaceId: activeSpaceId === id ? validActiveSpaceId(null, next) : activeSpaceId
      })
    },
    renameSpace: (id, name) => {
      const trimmed = name.trim()
      if (!trimmed) return
      set({ spaces: get().spaces.map((s) => (s.id === id ? { ...s, name: trimmed } : s)) })
    },
    setSpaceIcon: (id, icon) =>
      set({ spaces: get().spaces.map((s) => (s.id === id ? { ...s, icon } : s)) }),
    setSpaceHidden: (id, hidden) => {
      const { spaces } = get()
      if (hidden && visibleSpaces(spaces).every((s) => s.id === id)) return
      set({ spaces: spaces.map((s) => (s.id === id ? { ...s, hidden } : s)) })
    },
    setSpaceSeparatorAfter: (id, on, scope) =>
      set({ spaces: setSeparatorAfter(get().spaces, id, on, scope) }),
    moveSpace: (id, toIndex) => {
      const spaces = [...get().spaces]
      const from = spaces.findIndex((s) => s.id === id)
      if (from < 0) return
      const [space] = spaces.splice(from, 1)
      spaces.splice(Math.max(0, Math.min(toIndex, spaces.length)), 0, space)
      set({ spaces })
    },
    resetSpaceToDefault: (id) => {
      const { spaces } = get()
      set({ spaces: spaces.map((s) => (s.id === id ? resetSpace(s, spaces) : s)) })
    },
    addBlock: (spaceId, type, index) => {
      const { spaces } = get()
      if (!spaces.some((s) => s.id === spaceId)) return null
      const block: SpaceBlock = newBlock(type)
      set({
        spaces: spaces.map((s) => {
          if (s.id !== spaceId) return s
          const blocks = [...s.blocks]
          blocks.splice(index ?? blocks.length, 0, block)
          return { ...s, blocks }
        })
      })
      return block.id
    },
    updateBlock: (spaceId, blockId, patch) => {
      const patched = (s: Space): Space => ({
        ...s,
        blocks: s.blocks.map((b) => (b.id === blockId ? patchBlock(b, patch) : b))
      })
      if (spaceId === CLASSIC_SPACE_ID) set({ classicSpace: patched(get().classicSpace) })
      else set({ spaces: get().spaces.map((s) => (s.id === spaceId ? patched(s) : s)) })
    },
    moveBlock: (blockId, toSpaceId, toIndex) =>
      set({ spaces: moveBlockTo(get().spaces, blockId, toSpaceId, toIndex) }),
    duplicateBlock: (spaceId, blockId) => {
      const space = get().spaces.find((s) => s.id === spaceId)
      const index = space?.blocks.findIndex((b) => b.id === blockId) ?? -1
      if (!space || index < 0) return null
      const copy = cloneBlock(space.blocks[index])
      set({
        spaces: get().spaces.map((s) =>
          s.id === spaceId
            ? {
                ...s,
                blocks: [...s.blocks.slice(0, index + 1), copy, ...s.blocks.slice(index + 1)]
              }
            : s
        )
      })
      return copy.id
    },
    removeBlock: (spaceId, blockId) =>
      set({
        spaces: get().spaces.map((s) =>
          s.id === spaceId ? { ...s, blocks: s.blocks.filter((b) => b.id !== blockId) } : s
        )
      }),
    updateActiveProjectsBlock: (update) => {
      const space = shownSpace(get())
      const block = primaryProjectsBlock(space)
      if (block) get().updateBlock(space.id, block.id, { config: { ...update } })
    },
    updateProjectFolders: (spaceId, blockId, change) => {
      const space =
        spaceId === CLASSIC_SPACE_ID
          ? get().classicSpace
          : get().spaces.find((s) => s.id === spaceId)
      const block = space?.blocks.find((b) => b.id === blockId)
      if (!block || block.type !== 'projects') return
      const { folders, order } = change({
        folders: block.config.folders,
        order: block.config.order
      })
      get().updateBlock(spaceId, blockId, { config: { folders, order } })
    },
    importHubProjectGroups: (hubIds, hub, projectIds) => {
      const done = new Set(get().importedProjectGroupHubs)
      const fresh = hubIds.filter((id) => !done.has(id))
      if (fresh.length === 0) return
      const importInto = (space: Space): Space => ({
        ...space,
        blocks: space.blocks.map((b) =>
          b.type === 'projects'
            ? {
                ...b,
                config: {
                  ...b.config,
                  ...importHubGroups(
                    { folders: b.config.folders, order: b.config.order },
                    projectIds,
                    hub
                  )
                }
              }
            : b
        )
      })
      set({
        spaces: get().spaces.map(importInto),
        classicSpace: importInto(get().classicSpace),
        importedProjectGroupHubs: [...done, ...fresh]
      })
    },
    openView: (id) => {
      // Views off: none shows (null, the board, still does).
      if (id !== null && !get().viewsEnabled) return
      const known =
        id === null || dashboardProjectOf(id) !== null || get().views.some((v) => v.id === id)
      if (!known) return
      // The Home tab shows views: switching one in brings Home to the front.
      const homeIndex = get().tabs.findIndex((t) => t.type === 'home')
      set({
        activeViewId: id,
        ...(homeIndex >= 0 ? { activeTabIndex: homeIndex, activeView: 'tabs' as ActiveView } : {})
      })
    },
    createView: (name, template = 'blank') => {
      const { views } = get()
      const view = newViewFrom(views, template, name)
      set({ views: [...views, view] })
      get().openView(view.id)
      return view.id
    },
    renameView: (id, name) => {
      const trimmed = name.trim()
      if (!trimmed) return
      set({ views: get().views.map((v) => (v.id === id ? { ...v, name: trimmed } : v)) })
    },
    setViewIcon: (id, icon) =>
      set({ views: get().views.map((v) => (v.id === id ? { ...v, icon } : v)) }),
    updateView: (id, patch) =>
      set({
        views: get().views.map((v) => (v.id === id ? { ...v, ...cleanViewPatch(patch) } : v))
      }),
    setViewLayout: (id, layout) =>
      set({ views: get().views.map((v) => (v.id === id ? { ...v, layout } : v)) }),
    openProjectView: (projectId) => get().openView(dashboardViewId(projectId)),
    finishDashboardMove: (moved) => {
      const { views, activeViewId } = get()
      const gone = new Map(moved.map((d) => [d.viewId, d.projectId]))
      const shown = activeViewId === null ? undefined : gone.get(activeViewId)
      set({
        views: views.filter((v) => !gone.has(v.id)),
        activeViewId: shown ? dashboardViewId(shown) : activeViewId,
        dashboardsMoved: true
      })
    },
    duplicateView: (id) => {
      const { views } = get()
      const index = views.findIndex((v) => v.id === id)
      if (index < 0) return null
      const copy: ViewDef = {
        ...views[index],
        id: newViewId(),
        name: uniqueViewName(views, `${views[index].name} copy`)
      }
      set({ views: [...views.slice(0, index + 1), copy, ...views.slice(index + 1)] })
      return copy.id
    },
    deleteView: (id) => {
      const { views, activeViewId } = get()
      set({
        views: views.filter((v) => v.id !== id),
        activeViewId: activeViewId === id ? null : activeViewId
      })
    },
    moveView: (id, toIndex) => {
      const views = [...get().views]
      const from = views.findIndex((v) => v.id === id)
      if (from < 0) return
      const [view] = views.splice(from, 1)
      views.splice(Math.max(0, Math.min(toIndex, views.length)), 0, view)
      set({ views })
    },
    setSidebarHubOrder: (sidebarHubOrder) => set({ sidebarHubOrder }),
    // Partial on purpose: a drag changes only the order and a minimize changes only
    // the tray, so neither has to restate the other and race it.
    setExplodeArrangement: ({ order, minimized }) =>
      set((s) => ({
        explodeOrder: order ?? s.explodeOrder,
        explodeMinimized: minimized ?? s.explodeMinimized
      })),
    setTaskHeaderPanelMode: (mode) => set({ taskHeaderPanelMode: mode }),
    setTaskHeaderPanelAlign: (align) => set({ taskHeaderPanelAlign: align }),
    setTaskHeaderTitleAlign: (align) => set({ taskHeaderTitleAlign: align }),
    setLayoutSwitchLeftovers: (pref) => set({ layoutSwitchLeftovers: pref }),
    setMarkReadMode: (mode) => set({ markReadMode: mode }),
    setTaskHeaderShowPrChip: (show) => set({ taskHeaderShowPrChip: show }),

    setTabs: (tabs) => set({ tabs }),

    reorderTabs: (fromIndex, toIndex) => {
      const { tabs, activeTabIndex } = get()
      const newTabs = [...tabs]
      const [moved] = newTabs.splice(fromIndex, 1)
      newTabs.splice(toIndex, 0, moved)
      let newActive = activeTabIndex
      if (activeTabIndex === fromIndex) {
        newActive = toIndex
      } else if (fromIndex < activeTabIndex && toIndex >= activeTabIndex) {
        newActive = activeTabIndex - 1
      } else if (fromIndex > activeTabIndex && toIndex <= activeTabIndex) {
        newActive = activeTabIndex + 1
      }
      set({ tabs: newTabs, activeTabIndex: newActive })
    },

    openTask: (taskId) => {
      const { tabs, _taskLookup } = get()
      const existing = tabs.findIndex((t) => t.type === 'task' && t.taskId === taskId)
      if (existing >= 0) {
        set({ activeTabIndex: existing, activeView: 'tabs' })
      } else {
        const task = _taskLookup.tasks.find((t) => t.id === taskId)
        const title = task?.title || 'Task'
        const status = task?.status
        const isSubTask = !!task?.parent_id
        const isTemporary = !!task?.is_temporary
        const newTab: Tab = { type: 'task', taskId, title, status, isSubTask, isTemporary }
        const insertAt = findWorktreeInsertIndex(taskId, tabs, _taskLookup)
        const newTabs = [...tabs]
        newTabs.splice(insertAt, 0, newTab)
        set({ tabs: newTabs, activeTabIndex: insertAt, activeView: 'tabs' })
      }
    },

    openTaskInBackground: (taskId) => {
      const { tabs, _taskLookup } = get()
      const existing = tabs.findIndex((t) => t.type === 'task' && t.taskId === taskId)
      if (existing < 0) {
        const task = _taskLookup.tasks.find((t) => t.id === taskId)
        const title = task?.title || 'Task'
        const status = task?.status
        const isSubTask = !!task?.parent_id
        const isTemporary = !!task?.is_temporary
        const newTab: Tab = { type: 'task', taskId, title, status, isSubTask, isTemporary }
        const insertAt = findWorktreeInsertIndex(taskId, tabs, _taskLookup)
        const newTabs = [...tabs]
        newTabs.splice(insertAt, 0, newTab)
        set({ tabs: newTabs })
      }
    },

    // Note: intentionally does NOT reset activeView — closing a background tab
    // while viewing leaderboard/usage-analytics should not dismiss the overlay.
    closeTab: (index, discarded) => {
      const { tabs, activeTabIndex, closedTabs } = get()
      const tab = tabs[index]
      if (!tab || tab.type !== 'task') return
      const newClosed: ClosedTab[] = [...closedTabs, discarded ? { ...tab, discarded } : tab]
      if (newClosed.length > 20) newClosed.shift()
      const newTabs = tabs.filter((_, i) => i !== index)
      const newActive = activeTabIndex >= index ? Math.max(0, activeTabIndex - 1) : activeTabIndex
      set({ tabs: newTabs, activeTabIndex: newActive, closedTabs: newClosed })
    },

    closeTabByTaskId: (taskId) => {
      const index = get().tabs.findIndex((t) => t.type === 'task' && t.taskId === taskId)
      if (index >= 0) get().closeTab(index)
    },

    goBack: () => {
      const { activeTabIndex } = get()
      if (activeTabIndex > 0) get().closeTab(activeTabIndex)
    },

    reopenClosedTab: async (restore) => {
      for (;;) {
        const { closedTabs, tabs, _taskLookup } = get()
        const tab = closedTabs.at(-1)
        if (!tab) return
        // Pop before any await, so a second ⌘⇧T mid-restore takes the next entry.
        set({ closedTabs: closedTabs.slice(0, -1) })
        if (tabs.some((t) => t.type === 'task' && t.taskId === tab.taskId)) continue
        if (_taskLookup.tasks.some((t) => t.id === tab.taskId)) {
          get().openTask(tab.taskId)
          return
        }
        if (!tab.discarded || !restore) continue
        let restored: TaskLookupTask | null
        try {
          restored = await restore(tab)
        } catch (err) {
          set({ closedTabs: [...get().closedTabs, tab] })
          throw err
        }
        if (!restored) continue
        // The board's lookup only catches up on its next sync; openTask reads the
        // title and temporary-ness from it now.
        const lookup = get()._taskLookup
        if (!lookup.tasks.some((t) => t.id === restored.id)) {
          set({ _taskLookup: { ...lookup, tasks: [restored, ...lookup.tasks] } })
        }
        get().openTask(restored.id)
        return
      }
    },

    _loadState: (state) => {
      // Strip legacy leaderboard/usage-analytics tabs from persisted state
      const rawTabs =
        Array.isArray(state.tabs) && state.tabs.length > 0
          ? state.tabs
          : [{ type: 'home' as const }]
      const validTabs = rawTabs.filter(
        (t: { type: string }) => t.type === 'home' || t.type === 'task'
      )
      if (validTabs.length === 0 || validTabs[0]?.type !== 'home') {
        validTabs.unshift({ type: 'home' })
      }
      // Launch and reload alike reopen where the user left off: the last tab and overlay.
      const clampedIndex = Math.max(0, Math.min(state.activeTabIndex ?? 0, validTabs.length - 1))
      const activeView: ActiveView =
        state.activeView === 'leaderboard' ||
        state.activeView === 'usage-analytics' ||
        state.activeView === 'context'
          ? state.activeView
          : 'tabs'
      // Saved spaces, or the lenses of an older release turned into spaces.
      const { spaces, activeSpaceId, spaceSwitcher } = loadSpaces(state)
      set({
        tabs: validTabs,
        activeTabIndex: clampedIndex,
        activeView,
        superSlayOpen: state.superSlayOpen === true,
        selectedProjectId:
          typeof state.selectedProjectId === 'string' ? state.selectedProjectId : '',
        projectScopedTabs: !!state.projectScopedTabs,
        sidebarView: typeof state.sidebarView === 'string' ? state.sidebarView : 'tree',
        sidebarWidth:
          typeof state.sidebarWidth === 'number' && state.sidebarWidth > 0
            ? state.sidebarWidth
            : null,
        sidebarAutoHide: !!state.sidebarAutoHide,
        ...footerPinsOf(state.sidebarFooterPins, state.sidebarFooterPinsOffered),
        browserToolbarPins: parsePins(state.browserToolbarPins, DEFAULT_BROWSER_TOOLBAR_PINS),
        agentHeaderPins: parsePins(state.agentHeaderPins, DEFAULT_AGENT_HEADER_PINS),
        spaces,
        activeSpaceId,
        spaceSwitcher,
        spacesEnabled: state.spacesEnabled === true,
        classicSpace: loadClassicSpace(state, spaces),
        spacesStudio: parseSpacesStudio(state.spacesStudio),
        ...(() => {
          const views = parseViews(state.views)
          const viewsEnabled = state.viewsEnabled === true
          const activeViewId =
            viewsEnabled &&
            typeof state.activeViewId === 'string' &&
            (dashboardProjectOf(state.activeViewId) !== null ||
              views.some((v) => v.id === state.activeViewId))
              ? state.activeViewId
              : null
          return {
            viewsEnabled,
            views,
            activeViewId,
            dashboardsMoved: state.dashboardsMoved === true
          }
        })(),
        treeOpenProjects:
          state.treeOpenProjects && typeof state.treeOpenProjects === 'object'
            ? state.treeOpenProjects
            : {},
        taskSectionsCollapsed: parseTaskSectionsCollapsed(state.taskSectionsCollapsed, spaces),
        taskSectionArrivals: parseTaskSectionArrivals(state.taskSectionArrivals, spaces),
        treeGroupsCollapsed: parseKeyLists(state.treeGroupsCollapsed),
        // Element-level validation: this JSON is on disk and a malformed entry
        // would flow straight into layout as an undefined task id.
        sidebarHubOrder: Array.isArray(state.sidebarHubOrder)
          ? state.sidebarHubOrder.filter((id): id is string => typeof id === 'string')
          : [],
        importedProjectGroupHubs: Array.isArray(state.importedProjectGroupHubs)
          ? state.importedProjectGroupHubs.filter((id): id is string => typeof id === 'string')
          : [],
        explodeOrder: Array.isArray(state.explodeOrder)
          ? state.explodeOrder.filter((id): id is string => typeof id === 'string')
          : [],
        explodeMinimized: Array.isArray(state.explodeMinimized)
          ? state.explodeMinimized.filter((id): id is string => typeof id === 'string')
          : [],
        taskHeaderPanelMode: state.taskHeaderPanelMode === 'menu' ? 'menu' : 'tabs',
        taskHeaderPanelAlign: state.taskHeaderPanelAlign === 'left' ? 'left' : 'right',
        taskHeaderTitleAlign: state.taskHeaderTitleAlign === 'right' ? 'right' : 'left',
        layoutSwitchLeftovers:
          state.layoutSwitchLeftovers === 'tabs' || state.layoutSwitchLeftovers === 'close'
            ? state.layoutSwitchLeftovers
            : 'ask',
        markReadMode: state.markReadMode === 'auto' ? 'auto' : 'manual',
        taskHeaderShowPrChip: state.taskHeaderShowPrChip !== false,
        projectLastActiveTab:
          state.projectLastActiveTab && typeof state.projectLastActiveTab === 'object'
            ? state.projectLastActiveTab
            : {},
        closedTabs: Array.isArray(state.closedTabs)
          ? state.closedTabs
              .map(parseClosedTab)
              .filter((t): t is ClosedTab => t !== null)
              .slice(-20)
          : [],
        openTabsSync: parseOpenTabsSync(state.openTabsSync),
        isLoaded: true
      })
    }
  }))
)

export async function loadTabStoreState(): Promise<void> {
  if (typeof window === 'undefined') return
  performance.mark('sz:tabStore:start')
  try {
    applySavedViewState(await getTrpcClient().settings.get.query({ key: 'viewState' }))
  } catch {
    // Unreadable is not empty: the app is usable now, but nothing is saved until
    // the saved tabs have been read — or the first tab change would save this
    // boot's (empty) list over every saved tab.
    _persistenceBlocked = true
    useTabStore.setState({ isLoaded: true })
    void retrySavedViewState()
  } finally {
    performance.mark('sz:tabStore:end')
  }
  if (!_persistenceBlocked) startTabSync()
  await restoreActiveSessionTabs()
}

let _stopTabSync: (() => void) | null = null

/**
 * Each task tab with the hub it belongs to: the hub recorded on the tab, else its
 * task's project's hub (`_taskLookup`; a project with none is the default hub's), else
 * unknown — a task not seen yet. A tab opened after the task list loaded has no hub
 * recorded until the list changes again, so the recorded one alone is not enough.
 */
export function resolveTaskTabHubs(
  tabs: readonly Tab[],
  lookup: TaskLookup,
  defaultHubId: string,
  /** The hub that owns a task now (the hub ownership map): it wins — a task moves. */
  ownerOf: (taskId: string) => string | undefined = () => undefined
): { taskId: string; hubId: string | undefined }[] {
  const projectOf = new Map(lookup.tasks.map((t) => [t.id, t.project_id]))
  const hubOfProject = new Map(lookup.projects.map((p) => [p.id, p.hubId ?? defaultHubId]))
  return tabs.flatMap((t) => {
    if (t.type !== 'task') return []
    const projectId = projectOf.get(t.taskId)
    const hubId =
      ownerOf(t.taskId) ?? t.hubId ?? (projectId ? hubOfProject.get(projectId) : undefined)
    return [{ taskId: t.taskId, hubId }]
  })
}

/**
 * Keep this window's task tabs and each hub's open tabs agreeing (`open-tabs-sync.ts`),
 * from the moment the saved tabs are in — before, the empty boot list would only add
 * every hub's tabs on top of the ones about to load. Once per window.
 */
function startTabSync(): void {
  if (_stopTabSync || _persistenceStopped) return
  const taskTabs = (state: TabState) =>
    resolveTaskTabHubs(
      state.tabs,
      state._taskLookup,
      useHubRegistryStore.getState().defaultHubId,
      getHubIdForTask
    )
  // Only a change to which task tabs are open, their order or their hub reaches the
  // sync — not a title or status update.
  const taskTabsKey = (state: TabState): string =>
    taskTabs(state)
      .map((t) => `${t.taskId}@${t.hubId ?? ''}`)
      .join(',')
  _stopTabSync = startOpenTabsSync({
    taskTabs: () => taskTabs(useTabStore.getState()),
    openInBackground: (taskId) => useTabStore.getState().openTaskInBackground(taskId),
    close: (taskId) => useTabStore.getState().closeTabByTaskId(taskId),
    base: (hubId) => useTabStore.getState().openTabsSync[hubId],
    setBase: (hubId, taskIds) =>
      useTabStore.setState((s) => ({ openTabsSync: { ...s.openTabsSync, [hubId]: taskIds } })),
    onTabsChanged: (listener) => useTabStore.subscribe(taskTabsKey, listener)
  })
}

function applySavedViewState(value: string | null | undefined): void {
  if (value) {
    try {
      useTabStore.getState()._loadState(JSON.parse(value))
    } catch {
      // Corrupt: nothing to keep — this boot's state replaces it.
      useTabStore.setState({ isLoaded: true })
    }
  } else {
    useTabStore.getState()._loadState({ tabs: [], activeTabIndex: 0, selectedProjectId: '' })
  }
}

const SAVED_VIEW_STATE_RETRY_MS = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000]

/**
 * Read the saved view state until it answers, then put it back with the task
 * tabs opened meanwhile added on top, and resume saving. Retries for the life of
 * the renderer: giving up would mean either never saving or overwriting.
 */
async function retrySavedViewState(): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    const delay = SAVED_VIEW_STATE_RETRY_MS[Math.min(attempt, SAVED_VIEW_STATE_RETRY_MS.length - 1)]
    await new Promise((resolve) => setTimeout(resolve, delay))
    let value: string | null | undefined
    try {
      value = await getTrpcClient().settings.get.query({ key: 'viewState' })
    } catch {
      continue
    }
    const openedMeanwhile = useTabStore
      .getState()
      .tabs.flatMap((t) => (t.type === 'task' ? [t.taskId] : []))
    applySavedViewState(value)
    _persistenceBlocked = false
    startTabSync()
    const open = new Set(
      useTabStore.getState().tabs.flatMap((t) => (t.type === 'task' ? [t.taskId] : []))
    )
    for (const taskId of openedMeanwhile) {
      if (!open.has(taskId)) useTabStore.getState().openTaskInBackground(taskId)
    }
    return
  }
}

// A task's outer tab can be closed while its agent keeps running — closing a
// tab only drops it from `viewState`, it doesn't touch `terminal_tabs.agent_state`
// (see tab-flags.ts). So the persisted tab list alone can miss live sessions on
// boot. Reopen those as background tabs (no focus steal) so the existing
// `agentState` resume path on `TerminalStarter` picks them back up. Best-effort:
// a failed fetch here must not block boot.
async function restoreActiveSessionTabs(): Promise<void> {
  try {
    const activeIds = await getTrpcClient().taskTerminals.listAutoRestoreTasks.query()
    if (activeIds.length === 0) return
    const openIds = new Set(
      useTabStore
        .getState()
        .tabs.filter((t): t is Extract<Tab, { type: 'task' }> => t.type === 'task')
        .map((t) => t.taskId)
    )
    for (const taskId of activeIds) {
      if (!openIds.has(taskId)) useTabStore.getState().openTaskInBackground(taskId)
    }
  } catch {
    /* best-effort — a missed auto-restore just leaves the task's Start gate showing */
  }
}

/** A folder of one Projects block, as the folder settings dialog holds it. */
interface FolderRef {
  spaceId: string
  blockId: string
  folder: { id: string }
}

/** Rename a Projects block's folder (empty = unnamed). */
export function renameTargetFolder(target: FolderRef, name: string): void {
  useTabStore
    .getState()
    .updateProjectFolders(target.spaceId, target.blockId, (f) =>
      renameFolder(f, target.folder.id, name)
    )
}

/** Delete a Projects block's folder; its projects stay, where it was. */
export function deleteTargetFolder(target: FolderRef): void {
  useTabStore
    .getState()
    .updateProjectFolders(target.spaceId, target.blockId, (f) => deleteFolder(f, target.folder.id))
}

export const tabStoreReady: Promise<void> = Promise.resolve()

// Debounced persistence — subscribe to tab/index/project changes and save
let _debounceTimer: ReturnType<typeof setTimeout> | null = null
let _inflightWrite: Promise<unknown> = Promise.resolve()
let _persistenceStopped = false
/** True while the saved view state has not been read yet (see loadTabStoreState). */
let _persistenceBlocked = false

/**
 * Stop persisting `viewState` for the rest of this renderer's life: drop the pending
 * debounced write and resolve once any write already on the wire has landed. For a
 * caller about to wipe the DB and reload (the e2e `resetApp`): without it, a tab change
 * made just before the wipe is written AFTER it, and the reload restores a deleted task
 * as the active tab.
 */
export async function stopViewStatePersistence(): Promise<void> {
  _persistenceStopped = true
  // Nor change any hub's open tabs: a window that stops saving its layout (a test's
  // teardown) must not close tabs elsewhere as it empties.
  _stopTabSync?.()
  _stopTabSync = null
  if (_debounceTimer) clearTimeout(_debounceTimer)
  _debounceTimer = null
  await _inflightWrite.catch(() => {
    // Only waiting for the write to settle here, not handling its failure.
  })
}

/** `owner → keys` with `key` added (`on`) or removed; an owner left with none is dropped. */
function toggleKey(
  map: Record<string, string[]>,
  owner: string,
  key: string,
  on: boolean
): Record<string, string[]> {
  const keys = (map[owner] ?? []).filter((k) => k !== key)
  if (on) keys.push(key)
  const next = { ...map }
  if (keys.length > 0) next[owner] = keys
  else delete next[owner]
  return next
}

/** A saved `owner → string keys` map; malformed or empty entries dropped. */
function parseKeyLists(raw: unknown, keep?: (owner: string) => boolean): Record<string, string[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, string[]> = {}
  for (const [id, keys] of Object.entries(raw as Record<string, unknown>)) {
    if ((keep && !keep(id)) || !Array.isArray(keys)) continue
    const valid = keys.filter((k): k is string => typeof k === 'string')
    if (valid.length > 0) out[id] = valid
  }
  return out
}

/** Saved folded Tasks sections, for blocks that still exist (a deleted block's go). */
function parseTaskSectionsCollapsed(
  raw: unknown,
  spaces: readonly Space[]
): Record<string, string[]> {
  const blockIds = new Set(spaces.flatMap((s) => s.blocks.map((b) => b.id)))
  return parseKeyLists(raw, (id) => blockIds.has(id))
}

/** Saved arrivals of Tasks sections, for blocks that still exist; malformed entries dropped. */
function parseTaskSectionArrivals(
  raw: unknown,
  spaces: readonly Space[]
): Record<string, Record<string, Record<string, number>>> {
  const isObject = (v: unknown): v is Record<string, unknown> =>
    !!v && typeof v === 'object' && !Array.isArray(v)
  if (!isObject(raw)) return {}
  const blockIds = new Set(spaces.flatMap((s) => s.blocks.map((b) => b.id)))
  const out: Record<string, Record<string, Record<string, number>>> = {}
  for (const [blockId, sections] of Object.entries(raw)) {
    if (!blockIds.has(blockId) || !isObject(sections)) continue
    const block: Record<string, Record<string, number>> = {}
    for (const [key, stamps] of Object.entries(sections)) {
      if (!isObject(stamps)) continue
      const valid: Record<string, number> = {}
      for (const [taskId, at] of Object.entries(stamps))
        if (typeof at === 'number' && Number.isFinite(at) && at >= 0) valid[taskId] = at
      block[key] = valid
    }
    out[blockId] = block
  }
  return out
}

/**
 * What `viewState` saves: the tabs, the sidebar's layout and its spaces, the views and
 * the task-header settings. Older releases also saved lenses and the `tree*` display
 * settings here; `_loadState` still reads them (`loadSpaces`), nothing writes them.
 */
export function persistedViewState(state: TabState) {
  return {
    tabs: state.tabs,
    activeTabIndex: state.activeTabIndex,
    activeView: state.activeView,
    superSlayOpen: state.superSlayOpen,
    selectedProjectId: state.selectedProjectId,
    projectScopedTabs: state.projectScopedTabs,
    sidebarView: state.sidebarView,
    sidebarWidth: state.sidebarWidth,
    sidebarAutoHide: state.sidebarAutoHide,
    sidebarFooterPins: state.sidebarFooterPins,
    sidebarFooterPinsOffered: state.sidebarFooterPinsOffered,
    browserToolbarPins: state.browserToolbarPins,
    agentHeaderPins: state.agentHeaderPins,
    treeOpenProjects: state.treeOpenProjects,
    taskSectionsCollapsed: state.taskSectionsCollapsed,
    taskSectionArrivals: state.taskSectionArrivals,
    treeGroupsCollapsed: state.treeGroupsCollapsed,
    spaces: state.spaces,
    activeSpaceId: state.activeSpaceId,
    spaceSwitcher: state.spaceSwitcher,
    spacesEnabled: state.spacesEnabled,
    classicTree: primaryProjectsBlock(state.classicSpace)?.config,
    spacesStudio: state.spacesStudio,
    viewsEnabled: state.viewsEnabled,
    views: state.views,
    activeViewId: state.activeViewId,
    dashboardsMoved: state.dashboardsMoved,
    sidebarHubOrder: state.sidebarHubOrder,
    importedProjectGroupHubs: state.importedProjectGroupHubs,
    explodeOrder: state.explodeOrder,
    explodeMinimized: state.explodeMinimized,
    taskHeaderPanelMode: state.taskHeaderPanelMode,
    taskHeaderPanelAlign: state.taskHeaderPanelAlign,
    taskHeaderTitleAlign: state.taskHeaderTitleAlign,
    layoutSwitchLeftovers: state.layoutSwitchLeftovers,
    markReadMode: state.markReadMode,
    taskHeaderShowPrChip: state.taskHeaderShowPrChip,
    projectLastActiveTab: state.projectLastActiveTab,
    closedTabs: state.closedTabs,
    openTabsSync: state.openTabsSync
  }
}

useTabStore.subscribe(
  persistedViewState,
  (slice) => {
    if (!useTabStore.getState().isLoaded || _persistenceStopped || _persistenceBlocked) return
    if (_debounceTimer) clearTimeout(_debounceTimer)
    _debounceTimer = setTimeout(() => {
      _debounceTimer = null
      _inflightWrite = getTrpcClient().settings.set.mutate({
        key: 'viewState',
        value: JSON.stringify(slice)
      })
    }, 500)
  },
  { equalityFn: shallow }
)

// Record last active tab per project. Fires when active tab, tabs list,
// or selected project changes. Writes taskId for task tabs, 'home' for home.
useTabStore.subscribe(
  (state) => ({
    activeTabIndex: state.activeTabIndex,
    tabs: state.tabs,
    selectedProjectId: state.selectedProjectId,
    _taskLookup: state._taskLookup
  }),
  ({ activeTabIndex, tabs, selectedProjectId, _taskLookup }) => {
    if (!useTabStore.getState().isLoaded) return
    const tab = tabs[activeTabIndex]
    if (!tab) return
    const current = useTabStore.getState().projectLastActiveTab
    if (tab.type === 'task') {
      const projectId = _taskLookup.tasks.find((t) => t.id === tab.taskId)?.project_id
      if (!projectId) return
      if (current[projectId] === tab.taskId) return
      useTabStore.setState({ projectLastActiveTab: { ...current, [projectId]: tab.taskId } })
    } else if (tab.type === 'home') {
      if (!selectedProjectId) return
      if (current[selectedProjectId] === 'home') return
      useTabStore.setState({ projectLastActiveTab: { ...current, [selectedProjectId]: 'home' } })
    }
  },
  { equalityFn: shallow }
)

// Warm-process gate: push this window's per-project open-task-tab counts to main so it
// keeps exactly one warm agent shell ready per project that has ≥1 open tab. Full snapshot
// each time (idempotent on the main side), debounced to coalesce rapid tab churn.
let _warmDebounceTimer: ReturnType<typeof setTimeout> | null = null

/**
 * This window's open-task-tab counts per project, grouped by the hub that owns
 * each project — or `null` when they cannot be computed yet.
 *
 * Multi-hub: a project's warm shell must be pre-spawned on the hub that OWNS it,
 * so counts are grouped by owning hub and each hub is pushed its own slice. The
 * project→hub map rides `_taskLookup.projects[].hubId` (App fills it); absent →
 * default hub, so single-hub pushes exactly one snapshot = byte-identical.
 *
 * `null` while restored task tabs exist but the task lookup has not loaded yet
 * (renderer boot or reload): counts computed then are all zero, and the hub would
 * tear down every warm agent only to boot them all again a moment later, when
 * the lookup lands and re-fires the push.
 */
export function computeWarmTabCounts(
  tabs: Tab[],
  lookup: TaskLookup
): Map<string | undefined, Record<string, number>> | null {
  if (lookup.tasks.length === 0 && tabs.some((tab) => tab.type === 'task')) return null
  const hubOfProject = new Map(lookup.projects.map((p) => [p.id, p.hubId]))
  const countsByHub = new Map<string | undefined, Record<string, number>>()
  for (const tab of tabs) {
    if (tab.type !== 'task') continue
    const projectId = lookup.tasks.find((t) => t.id === tab.taskId)?.project_id
    if (!projectId) continue
    const hubId = hubOfProject.get(projectId)
    const counts = countsByHub.get(hubId) ?? {}
    counts[projectId] = (counts[projectId] ?? 0) + 1
    countsByHub.set(hubId, counts)
  }
  return countsByHub
}

const WARM_PATH = 'pty.warmSetProjectTabCounts'

/**
 * Push each hub its slice of {@link computeWarmTabCounts}. A hub this connection may
 * not drive the warm pool on (a web session, #164: its scope gate refuses the call)
 * is skipped — warm shells only serve `pty.create`, which that session cannot call.
 */
export async function pushWarmTabCounts(
  countsByHub: Map<string | undefined, Record<string, number>>,
  defaultClient: TabsStateTrpcClient,
  hubClientOf: (hubId: string) => TabsStateTrpcClient | null
): Promise<void> {
  const push = async (client: TabsStateTrpcClient, counts: Record<string, number>) => {
    if (!(await hubAllows(client, WARM_PATH))) return
    await client.pty.warmSetProjectTabCounts.mutate({ counts }).catch(() => {
      // Warm-pool hint only: a hub that is down just misses this snapshot, and the
      // next tab change re-pushes the full one.
    })
  }
  // Push every hub that has open tabs; also push an EMPTY snapshot to hubs that had
  // counts before but no longer do is unnecessary — main is idempotent per-window
  // and each hub only tracks its own projects.
  const pushes = [...countsByHub].map(([hubId, counts]) =>
    push((hubId && hubClientOf(hubId)) || defaultClient, counts)
  )
  // No open task tabs at all → clear the default hub's counts (preserves the prior
  // single-hub behavior of pushing an empty snapshot). Losing it only leaves a stale
  // warm hint until the next tab change.
  if (countsByHub.size === 0) pushes.push(push(defaultClient, {}))
  await Promise.all(pushes)
}

useTabStore.subscribe(
  (state) => ({ tabs: state.tabs, _taskLookup: state._taskLookup }),
  ({ tabs, _taskLookup }) => {
    if (typeof window === 'undefined') return
    const countsByHub = computeWarmTabCounts(tabs, _taskLookup)
    if (!countsByHub) return
    if (_warmDebounceTimer) clearTimeout(_warmDebounceTimer)
    _warmDebounceTimer = setTimeout(() => {
      // getTrpcClient throws until initTrpcClient runs (main.tsx boot). The only
      // firing that can land that early is the module-scope hydration push, whose
      // counts are empty (no _taskLookup yet) — safe to drop; the next tab change
      // re-pushes the full snapshot.
      let defaultClient: TabsStateTrpcClient
      try {
        defaultClient = getTrpcClient()
      } catch {
        return /* tRPC client not ready (boot) */
      }
      void pushWarmTabCounts(countsByHub, defaultClient, (id) => getHubClient(id)?.client ?? null)
    }, 150)
  },
  { equalityFn: shallow }
)
