import type { Project } from '@slayzone/projects-contracts'
import type { ComponentType, RefAttributes } from 'react'
import {
  Activity as ActivityIcon,
  AlignLeft,
  Cpu,
  FileCode,
  FileText,
  GitBranch,
  Globe,
  ListChecks,
  ListTree,
  Paperclip,
  Settings2,
  SquareTerminal,
  Terminal as TerminalIcon,
  type LucideIcon
} from 'lucide-react'
import type { DetectedRepo } from '@slayzone/projects-contracts'
import type {
  ArtifactsSidebarState,
  GitTabId,
  SettingsCardId,
  Task,
  TaskArtifact,
  UpdateTaskInput
} from '@slayzone/task-contracts'
import type { ChatArtifactCardProps } from '@slayzone/task-terminals/client'
import type { LayoutPanelKindDef } from '../layout/LayoutHostContext'

export type { ChatArtifactCardProps }

/**
 * The task page's panel kinds: what each kind of panel is (label, icon, shortcut,
 * keep-alive policy), plus the panels other features inject into the page.
 *
 * The kinds' components live in ./kinds (PANEL_KIND_COMPONENTS), keyed by the same
 * PanelKind, so this module stays light: the composing app imports it at boot to
 * call registerTaskPanels(), before any panel code is needed.
 */

// --- Kinds -----------------------------------------------------------------------

export type PanelKind =
  | 'agent'
  | 'terminal'
  | 'browser'
  | 'web'
  | 'editor'
  | 'artifacts'
  | 'artifact'
  | 'git'
  | 'settings'
  | 'processes'
  | 'activity'

/** What closing a panel tab may need to know about the instance being closed. */
export interface PanelCloseContext {
  panelId: string
  /** The kind's first instance (legacy id): its state is the task's and outlives the panel. */
  primary: boolean
  /** Whether the instance's agent session (its pty) is running right now. */
  isSessionLive: () => Promise<boolean>
}

/** A confirmation to show before a panel tab closes. */
export interface PanelCloseConfirm {
  title: string
  description: string
  confirmLabel: string
}

/**
 * A task panel kind: what the layout engine needs of it (label, icon, keep-alive,
 * suspense, multi-instance; `LayoutPanelKindDef`) plus the task page's own.
 */
export interface PanelKindDef extends LayoutPanelKindDef {
  kind: PanelKind
  /**
   * The panel id of the kind's first instance — what `panel_visibility`,
   * `panel_sizes`, ownership, `data-panel-id`, `focusedPanel` and the shortcuts use.
   * Null for `web`: each configured web panel has its own id (`web:*`).
   */
  primaryPanelId: string | null
  /** Shortcut that toggles the panel. Web panels carry theirs in panel_config. */
  shortcutId: string | null
  /** May show in a secondary "Open in new window" frame. The agent never does. */
  secondaryWindow: boolean
  /**
   * More than one instance may exist ("New <kind> panel"): each keeps its own state
   * (docs/plans/panel-model.md step 7). Settings: one panel per pick of cards
   * (`existingInstanceFor` shows the one with the same cards).
   */
  multiInstance: boolean
  /**
   * Its header holds just its name on the left: as a group's shown tab, the group's
   * tabs take the name's place (PanelHeaderTitle). Otherwise they get a row of their
   * own at the top of its frame, above a header that uses its left side.
   */
  groupTabsInHeader?: true
  /**
   * Asked before a tab of this kind closes (× , ⌘W, the tab menu's Close). A
   * confirmation it returns is shown first; null closes right away.
   */
  onCloseRequest?: (ctx: PanelCloseContext) => Promise<PanelCloseConfirm | null>
}

/**
 * Agents and terminals: confirm while a session runs (closing a tab must not feel
 * like losing it). The primary agent's session is the task's: it keeps running and
 * the next agent panel shows it again. Any other agent/terminal panel's sessions end
 * with it.
 */
async function confirmLiveAgentClose(ctx: PanelCloseContext): Promise<PanelCloseConfirm | null> {
  if (!(await ctx.isSessionLive())) return null
  if (!ctx.primary)
    return {
      title: 'Close the panel?',
      description:
        'Its sessions are still running. Closing the panel ends them and closes its terminal tabs.',
      confirmLabel: 'Close and end sessions'
    }
  return {
    title: 'Close the agent?',
    description:
      'Its session is still running. Closing the panel keeps the session; add an Agent panel (⋮ → Add panel) to show it again.',
    confirmLabel: 'Close'
  }
}

/** The Settings panel's cards' icons (a panel of one card shows its card's). */
export const SETTINGS_CARD_ICONS: Record<SettingsCardId, LucideIcon> = {
  description: AlignLeft,
  subtasks: ListChecks,
  artifacts: Paperclip,
  details: ListTree
}

export const PANEL_KINDS = {
  agent: {
    kind: 'agent',
    primaryPanelId: 'terminal',
    label: 'Agent',
    icon: TerminalIcon,
    iconClassName: 'text-agent',
    shortcutId: 'panel-terminal',
    keepAlive: 'mounted',
    suspense: false,
    secondaryWindow: false,
    multiInstance: true,
    onCloseRequest: confirmLiveAgentClose
  },
  terminal: {
    kind: 'terminal',
    primaryPanelId: null,
    label: 'Terminal',
    icon: SquareTerminal,
    iconClassName: 'text-success',
    shortcutId: null,
    keepAlive: 'mounted',
    suspense: false,
    secondaryWindow: false,
    multiInstance: true,
    onCloseRequest: confirmLiveAgentClose
  },
  browser: {
    kind: 'browser',
    primaryPanelId: 'browser',
    label: 'Browser',
    icon: Globe,
    iconClassName: 'text-info',
    shortcutId: 'panel-browser',
    keepAlive: 'mounted',
    suspense: true,
    secondaryWindow: true,
    multiInstance: true
  },
  editor: {
    kind: 'editor',
    primaryPanelId: 'editor',
    label: 'Editor',
    icon: FileCode,
    iconClassName: 'text-chart-4',
    shortcutId: 'panel-editor',
    keepAlive: 'activity',
    suspense: true,
    secondaryWindow: true,
    multiInstance: true
  },
  artifacts: {
    kind: 'artifacts',
    primaryPanelId: 'artifacts',
    label: 'Artifacts',
    icon: Paperclip,
    iconClassName: 'text-chart-5',
    shortcutId: 'panel-artifacts',
    keepAlive: 'activity',
    suspense: true,
    secondaryWindow: true,
    multiInstance: true
  },
  artifact: {
    kind: 'artifact',
    primaryPanelId: null,
    label: 'Artifact',
    icon: FileText,
    iconClassName: 'text-chart-5',
    shortcutId: null,
    keepAlive: 'activity',
    suspense: true,
    secondaryWindow: true,
    multiInstance: true
  },
  web: {
    kind: 'web',
    primaryPanelId: null,
    label: 'Web',
    icon: Globe,
    iconClassName: 'text-info',
    shortcutId: null,
    keepAlive: 'mounted',
    suspense: false,
    secondaryWindow: true,
    multiInstance: true
  },
  git: {
    kind: 'git',
    primaryPanelId: 'diff',
    label: 'Git',
    icon: GitBranch,
    iconClassName: 'text-warning',
    shortcutId: 'panel-git',
    keepAlive: 'activity',
    suspense: true,
    secondaryWindow: true,
    multiInstance: true
  },
  settings: {
    kind: 'settings',
    primaryPanelId: 'settings',
    label: 'Settings',
    icon: Settings2,
    iconClassName: 'text-muted-foreground',
    shortcutId: 'panel-settings',
    keepAlive: 'activity',
    suspense: false,
    secondaryWindow: true,
    // Each Settings panel shows all of Settings or its own cards (`settingsCards`):
    // one panel per pick.
    multiInstance: true,
    groupTabsInHeader: true
  },
  processes: {
    kind: 'processes',
    primaryPanelId: 'processes',
    label: 'Processes',
    icon: Cpu,
    iconClassName: 'text-chart-3',
    shortcutId: 'panel-processes',
    keepAlive: 'activity',
    suspense: false,
    secondaryWindow: true,
    multiInstance: true,
    groupTabsInHeader: true
  },
  activity: {
    kind: 'activity',
    primaryPanelId: 'activity',
    label: 'Activity',
    icon: ActivityIcon,
    iconClassName: 'text-muted-foreground',
    shortcutId: null,
    keepAlive: 'activity',
    suspense: false,
    secondaryWindow: true,
    multiInstance: true
  }
} as const satisfies { [K in PanelKind]: PanelKindDef & { kind: K } } as {
  readonly [K in PanelKind]: PanelKindDef & { kind: K }
}

// --- Injected panels ---------------------------------------------------------------

/**
 * Panels and data hooks the task page embeds from features built ON TOP of task
 * (artifacts, git, integrations). Task owns this contract; the composing app injects
 * the real implementations once via registerTaskPanels() — so task never imports
 * those features (they import task). Each feature ships its half of the binding
 * (`@slayzone/task-artifacts/task-panels`, `@slayzone/worktrees/task-panels`,
 * `@slayzone/integrations/task-panels`).
 *
 * Types are the minimal, structurally compatible surface the page uses.
 */

export interface ArtifactsPanelHandle {
  selectArtifact: (id: string) => void
  createArtifact: () => void
  toggleSearch: () => void
  /** Show or hide the file tree (⇧⌘X, routed here by the page). */
  toggleSidebar: () => void
  /** Show or hide the file tree (⇧⌘X opening the panel: closed). Pinned: no tree. */
  setSidebarVisible: (visible: boolean) => void
}

export interface ArtifactsPanelProps {
  taskId: string
  isResizing?: boolean
  initialActiveArtifactId?: string | null
  onActiveArtifactIdChange?: (id: string | null) => void
  initialSidebarState?: ArtifactsSidebarState | null
  onSidebarStateChange?: (state: Required<ArtifactsSidebarState>) => void
  /** Fill: the file takes over this panel. The panel's own; no `onFillChange` = local. */
  fill?: boolean
  onFillChange?: (fill: boolean) => void
  /** Open a URL in the task's in-app browser (⌘-clicked links). */
  onOpenUrl?: (url: string) => void
  /** Share one file with people (T-100). Absent: no Share entry. */
  onShareArtifact?: (artifact: { id: string; title: string }) => void
  /** A View member's panel (T-100): files open and download, nothing changes them. */
  readOnly?: boolean
  /**
   * Show this one artifact only (an Artifact panel): no sidebar, no selection —
   * the panel is about this file. Read at mount; a different id remounts.
   */
  pinnedArtifactId?: string
  /** "Open in its own panel" on a file (an Artifact panel for it). Absent: no entry. */
  onOpenInOwnPanel?: (artifact: { id: string; title: string }) => void
  /** Open another task (a linked entry's own task). Absent: no entry. */
  onOpenTask?: (taskId: string) => void
}

export interface UnifiedGitPanelHandle {
  switchToTab: (tab: GitTabId) => void
  getActiveTab: () => GitTabId
}

export interface UnifiedGitPanelProps {
  task?: Task | null
  projectId: string
  projectPath: string | null
  completedStatus?: string
  visible: boolean
  pollIntervalMs?: number
  defaultTab?: GitTabId
  onTabChange?: (tab: GitTabId) => void
  /** The tabs this panel shows (its own pick), or null: every tab the Git settings show. */
  tabs?: readonly GitTabId[] | null
  /** Change this panel's own tabs (null = every tab). Absent: no Tabs menu. */
  onTabsChange?: (tabs: GitTabId[] | null) => void
  onUpdateTask?: (data: UpdateTaskInput) => Promise<Task>
  onTaskUpdated?: (task: Task) => void
  detectedRepos?: DetectedRepo[]
  selectedRepoName?: string | null
  isRepoStale?: boolean
  onRepoChange?: (repoName: string) => void
}

/** The title row's PR chip (`TaskPanels.TaskPrChip`). */
export interface TaskPrChipProps {
  task: Task
  /** The repo the task's PR is read in (the Git panel's). */
  projectPath: string | null
  /** The task's tab is on screen: the chip polls its PR (and warms the panel) only then. */
  visible: boolean
  /** The Pull request panel is showing: the chip is "on". */
  active: boolean
  /** Show the Pull request panel, or hide it while it shows. */
  onToggle: () => void
  /**
   * An open PR gh found for the task's branch while the task links none: offered as a
   * task finding (the badge's "Link to task").
   */
  onBranchPr?: (pr: {
    url: string
    number: number
    repo: string
    title?: string
    branch?: string
  }) => void
}

export interface ExternalSyncCardProps {
  taskId: string
  onUpdate: (task: Task) => void
}

export interface TaskPanels {
  TaskAutomationsCard?: ComponentType<{
    taskId: string
    projectId: string
    originId?: string | null
    columns?: Project['columns_config']
    canEdit: boolean
  }>
  /** Lazy component — keep it code-split on the app side. */
  ArtifactsPanel: ComponentType<ArtifactsPanelProps & RefAttributes<ArtifactsPanelHandle>>
  /** Lazy component — keep it code-split on the app side. */
  UnifiedGitPanel: ComponentType<UnifiedGitPanelProps & RefAttributes<UnifiedGitPanelHandle>>
  useArtifacts: (taskId: string | null | undefined) => {
    artifacts: TaskArtifact[]
    /** Own and linked (other tasks' entries shown in this one). */
    shownArtifacts: TaskArtifact[]
  }
  useProjectRepos: (
    projectPath: string | null,
    taskBoundPath: string | null,
    projectId?: string,
    /** A task's page: scanned on the task's computer, not the project's. */
    taskId?: string
  ) => {
    repos: readonly DetectedRepo[]
    /** The list answered (or failed), or there is no project to list. */
    settled: boolean
  }
  /**
   * Child repos of a project directory, discovered on the machine that owns it
   * (`taskId` routes the scan to the task's computer, else `projectId` to the
   * project's). Empty while `projectPath` is null.
   */
  useDetectedRepos: (
    projectPath: string | null,
    projectId?: string,
    taskId?: string
  ) => DetectedRepo[]
  /**
   * The task's pull request in its title row (state, number, review, checks): its
   * `pr_url`, else the PR of its branch. Renders nothing while the task has none.
   * Lazy component — keep it code-split on the app side.
   */
  TaskPrChip: ComponentType<TaskPrChipProps>
  /** External sync links (Linear/GitHub/Jira) pinned above the settings cards. */
  ExternalSyncCard: ComponentType<ExternalSyncCardProps>
  /**
   * An artifact the agent created, inline in the task's chat under the turn that made it
   * (`ChatArtifactHostContext`). Lazy component — keep it code-split on the app side.
   */
  ChatArtifactCard: ComponentType<ChatArtifactCardProps>
}

let registered: TaskPanels | null = null

/**
 * Called ONCE by the composing app at module scope, before its first render. The
 * page calls the injected hooks, so they must be the same functions on every
 * render for the app's lifetime — a module-level registration (not a context,
 * whose value may change) is what makes that hold. Re-registering the same
 * object is a no-op; a different one throws.
 */
export function registerTaskPanels(panels: TaskPanels): void {
  if (registered && registered !== panels) {
    throw new Error('registerTaskPanels: task panels are already registered')
  }
  registered = panels
}

/** The app-registered panels. Throws if the app never called registerTaskPanels. */
export function getTaskPanels(): TaskPanels {
  if (!registered) throw new Error('getTaskPanels: the app must call registerTaskPanels first')
  return registered
}

/**
 * The artifacts a task shows: its own and those linked into it from other tasks (the
 * injected `useArtifacts`, fixed for the app's lifetime — see registerTaskPanels). A
 * linked one opens, titles a panel and resolves a link like an own one.
 */
export function useTaskArtifacts(taskId: string | null | undefined): { artifacts: TaskArtifact[] } {
  return { artifacts: getTaskPanels().useArtifacts(taskId).shownArtifacts }
}

/** The injected `useProjectRepos` (fixed for the app's lifetime — see registerTaskPanels). */
export function useTaskProjectRepos(
  projectPath: string | null,
  taskBoundPath: string | null,
  projectId?: string,
  taskId?: string
): ReturnType<TaskPanels['useProjectRepos']> {
  return getTaskPanels().useProjectRepos(projectPath, taskBoundPath, projectId, taskId)
}

/** The injected `useDetectedRepos` (fixed for the app's lifetime — see registerTaskPanels). */
export function useTaskDetectedRepos(
  projectPath: string | null,
  projectId?: string,
  taskId?: string
): DetectedRepo[] {
  return getTaskPanels().useDetectedRepos(projectPath, projectId, taskId)
}
