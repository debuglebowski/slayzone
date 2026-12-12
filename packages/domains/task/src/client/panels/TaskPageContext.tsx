import { createContext, use } from 'react'
import type { Dispatch, ReactNode, RefObject, SetStateAction } from 'react'
import type { Project } from '@slayzone/projects-contracts'
import type { Tag } from '@slayzone/tags/shared'
import type {
  ArtifactsSidebarState,
  BrowserTabsState,
  GitTabId,
  PanelInstance,
  Task,
  TaskArtifact
} from '@slayzone/task-contracts'
import type { AgentId } from '@slayzone/terminal-contracts'
import type { useAgents, useLoopMode, useSlayNudge } from '@slayzone/terminal'
import type { TerminalContainerHandle } from '@slayzone/task-terminals'
import type { BrowserPanelHandle } from '@slayzone/task-browser'
import type { FileEditorViewHandle } from '@slayzone/file-editor/client'
import type { OpenFileOptions } from '@slayzone/file-editor/shared'
import type { LinkOpenTarget } from '@slayzone/editor'
import type { buildStatusOptions, EditorThemeColors, useAppearance } from '@slayzone/ui'
import type { mainTerminalProps } from '../../shared/main-terminal'
import type { NewPanelChoice } from '../layout/header/NewPanelMenu'
import type { usePanelConfig } from '../usePanelConfig'
import type { UseSubTasksReturn } from '../useSubTasks'
import type { useHeldTaskPath } from '../useTaskPath'
import type { useTaskTerminalSession } from '../task-detail/useTaskTerminalSession'
import type { usePersistenceSaves } from '../task-detail/usePersistenceSaves'
import type { useTaskDoctor } from '../task-detail/useTaskDoctor'
import type { PanelInstanceStateApi } from '../layout/usePanelInstanceState'
import type { InstanceHandles } from './instanceHandles'
import type { ArtifactsPanelHandle, PanelKind, TaskPanels, UnifiedGitPanelHandle } from './registry'

/**
 * What the task page's panels read from the page: the task, the panel strip's state
 * and each kind's handlers. The page owns all of it (its shortcuts, palette commands
 * and pane events drive the same state), builds this value once per render and
 * provides it around the panel strip; each kind in ./kinds reads its own section.
 */

type SetState<T> = Dispatch<SetStateAction<T>>
type Appearance = ReturnType<typeof useAppearance>
type TaskUpdater = (data: {
  id: string
  worktreePath?: string | null
  worktreeParentBranch?: string | null
  baseDir?: string | null
  browserUrl?: string | null
  status?: Task['status']
}) => Promise<Task>

/**
 * The panel strip as the task's panels see it: visibility, sizes, instances. What
 * the layout engine itself reads (ownership across windows, focus, adding a panel
 * like another) it reads from its layout host (layout/LayoutHostContext), which
 * the page provides alongside.
 */
export interface TaskPanelStripContext {
  handlePanelToggle: (panelId: string, active: boolean) => Promise<void>
  containerWidth: number
  resolvedWidths: Record<string, number>
  panelOrderIdx: Record<string, number>
  /**
   * The instance a kind-wide action targets (shortcuts, palette, CLI events): the
   * instance of `kind` focused last while it is still in the layout, else the
   * primary (docs/plans/panel-model.md step 7).
   */
  focusedInstanceOf: (kind: PanelKind) => string | null
  /** The instance's group and tab are shown (or one click away in its strip). */
  isInstanceShown: (instanceId: string) => boolean
  /** Heavy state of non-primary instances (`panel_instance_state`). */
  instanceState: PanelInstanceStateApi
  /** Merge into an instance's settings (e.g. the terminal groups it claims). */
  updateInstanceSettings: (instanceId: string, patch: Record<string, unknown>) => void
  /** New panels may be added here ("New <kind> panel"): see `TaskLayoutApi.supportsInstances`. */
  canAddPanels: boolean
  /**
   * Add a new instance of `kind`: a tab in `nextTo`'s group, else a new column;
   * `split`: shown beside `nextTo`, in its pill. `settings` (a web panel: its
   * `panelId`) go to the new instance.
   */
  addPanel: (
    kind: PanelKind,
    nextTo?: string,
    settings?: Record<string, unknown>,
    opts?: { split?: boolean }
  ) => void
  /** What may be added (the task menu's Add panel, a panel's Split beside / New tab). */
  newPanelChoices: readonly NewPanelChoice[]
  /** The layout's instance `id`. */
  instanceOf: (id: string) => PanelInstance | undefined
}

export interface AgentPanelContext {
  runsAgentsHere: boolean
  canRunOwnAgents: boolean
  projectRoot: string | null
  chosenFolder: string | null
  projectPathMissing: boolean
  workspaceUnreachable: boolean
  taskPathPending: boolean
  taskPathLocation: string | null
  /** Its computer is connected but has not answered yet (asked again meanwhile). */
  taskPathUnanswered: boolean
  taskFolderMissing: boolean
  worktreePath: string | null
  baseDir: string | null
  /** Each agent/terminal instance's container, by instance id. */
  terminalHandles: InstanceHandles<TerminalContainerHandle>
  /** Terminal groups other agent/terminal panels claim: the primary agent hides them. Stable while unchanged. */
  claimedTerminalGroupIds: readonly string[]
  /** The agent/terminal panel that owns terminal shortcuts (⌘T, ⌘D): the one focused last, else the primary agent. */
  terminalShortcutOwner: string
  terminalKey: number
  mainTerminal: ReturnType<typeof mainTerminalProps>
  modes: ReturnType<typeof useAgents>['modes']
  terminalFocusRequestId: number
  handleTerminalReady: (api: {
    sendInput: (text: string) => Promise<void>
    write: (data: string) => Promise<boolean>
    focus: () => void
    clearBuffer: () => Promise<void>
  }) => void
  handleTerminalFocusRequestHandled: (requestId: number) => void
  isMainTabActive: boolean
  setIsMainTabActive: SetState<boolean>
  handleQuickOpenFile: (filePath: string, options?: OpenFileOptions) => void
  handleChatOpenArtifact: (artifactRef: string) => void
  handleChatOpenTask: (taskRef: string) => void
  /**
   * Another place in this window shows the task's main agent (agentPlace.ts): the
   * primary agent panel shows where (`label`; null: not known yet, show nothing) and
   * `take` brings it here. Null: the agent shows here.
   */
  agentElsewhere: { label: string | null; take: () => void } | null
  session: ReturnType<typeof useTaskTerminalSession>
  loop: ReturnType<typeof useLoopMode>
  loopConfigured: boolean
  loopModeAvailable: boolean
  setLoopDialogOpen: SetState<boolean>
  handleLoopConfigChange: (cfg: Task['loop_config'] | null) => void
  slayNudge: ReturnType<typeof useSlayNudge>
  handleModeChange: (mode: AgentId) => Promise<void>
  /**
   * Change agent panel `instanceId`'s provider: the primary switches the task's
   * agent (`task.agent_id`); any other panel its own terminal's mode (terminal_tabs).
   */
  terminalRows?: readonly import('@slayzone/task-contracts').LayoutTerminalTab[]
  closePanelTab: (instanceId: string) => void
  panelSessionEpochs: Record<string, number>
  resetPanelConversation: (tabId: string, mode: AgentId) => Promise<void>
  resumePanelConversation: (
    tabId: string,
    current: AgentId,
    conversationId: string,
    mode: string
  ) => Promise<void>
  setPanelMain: (tabId: string) => Promise<void>
  setPanelProvider: (instanceId: string, mode: AgentId) => Promise<void>
  flagsPopoverOpen: boolean
  setFlagsPopoverOpen: SetState<boolean>
  flagsInputValue: string
  setFlagsInputValue: SetState<string>
  handleFlagsSave: (nextValue: string) => Promise<void>
  /** Save provider `mode`'s flags (the task's own agent restarts; another's are stored). */
  saveProviderFlags: (mode: AgentId, value: string) => Promise<void>
  getProviderFlagsForMode: (task: Task) => string
  handleSetDefaultFlags: () => Promise<void>
  handleInjectTitle: () => Promise<void>
  handleInjectDescription: () => Promise<void>
  handleCopyHistory: () => void
  handleCopyConversationId: () => void
  handleDoctor: ReturnType<typeof useTaskDoctor>['handleDoctor']
  projectFolderPickerOpen: boolean
  setProjectFolderPickerOpen: SetState<boolean>
}

export interface BrowserPanelContext {
  /** Each browser instance's panel, by instance id. */
  browserHandles: InstanceHandles<BrowserPanelHandle>
  /** The tabs browser instance `instanceId` shows (stable while unchanged). */
  browserTabsFor: (instanceId: string) => BrowserTabsState
  /** Browser instance `instanceId`'s panel changed its tabs. */
  handleBrowserTabsChange: (instanceId: string, tabs: BrowserTabsState) => Promise<void>
  handleInsertElementSnippet: (snippet: string) => Promise<void>
  handleScreenshot: (viewId: string) => Promise<void>
}

type PersistenceSaves = ReturnType<typeof usePersistenceSaves>

export interface EditorPanelContext {
  /** Each editor instance's view, by instance id. */
  editorHandles: InstanceHandles<FileEditorViewHandle>
  /** The primary editor's open files (non-primary editors keep theirs in instance state). */
  handleEditorStateChange: PersistenceSaves['handleEditorStateChange']
}

export interface ArtifactsPanelContext {
  /** Each artifacts instance's panel, by instance id. */
  artifactsHandles: InstanceHandles<ArtifactsPanelHandle>
  /** The primary's selection and sidebar (non-primary instances keep theirs in instance state). */
  handleActiveArtifactIdChange: PersistenceSaves['handleActiveArtifactIdChange']
  handleArtifactsSidebarChange: (state: ArtifactsSidebarState) => void
  /** Sharing one file with people (T-100): only on a hub with login. */
  sharingEnabled: boolean
  sharingArtifact: { id: string; title: string } | null
  setSharingArtifact: SetState<{ id: string; title: string } | null>
  /** Show one artifact in an Artifact panel of its own (the one showing it, else a new one). */
  openArtifactInOwnPanel: (artifactId: string, nextTo?: string) => void
}

export interface WebPanelsContext {
  enabledWebPanels: ReturnType<typeof usePanelConfig>['enabledWebPanels']
  handleWebPanelUrlChange: PersistenceSaves['handleWebPanelUrlChange']
  handleWebPanelFaviconChange: PersistenceSaves['handleWebPanelFaviconChange']
}

export interface GitPanelContext {
  /** Each git instance's panel, by instance id. */
  gitHandles: InstanceHandles<UnifiedGitPanelHandle>
  /** The repo a git panel views given its own pick (see gitViewPath); the primary's pick is the page's. */
  gitViewPathFor: (picked: string | null) => string | null
  resolvedGitViewPath: string | null
  completedStatus: string
  gitDefaultTab: GitTabId
  handleGitTabChange: (tab: GitTabId) => void
  viewableRepos: ReturnType<TaskPanels['useProjectRepos']>['repos']
  handleRepoChange: (repoName: string) => void
}

export interface SettingsPanelContext {
  tags: Tag[]
  setTags: SetState<Tag[]>
  taskTagIds: string[]
  handleTagsChange: (newTagIds: string[]) => void
  taskPath: ReturnType<typeof useHeldTaskPath>
  taskPathLocation: string | null
  taskFolderLabel: string
  baseDir: string | null
  isArchived: boolean
  handleUnarchive: () => Promise<void>
  setArchiveDialogOpen: SetState<boolean>
  setDeleteDialogOpen: SetState<boolean>
  /** Opens the task's one snooze dialog (the page's). */
  openSnooze: () => void
  // Cards
  settingsCardsGridRef: RefObject<HTMLDivElement | null>
  settingsCols: number
  descFullHeight: boolean
  descriptionOpen: boolean
  setDescriptionOpen: SetState<boolean>
  descriptionExpanded: boolean
  setDescriptionExpanded: SetState<boolean>
  subTasksOpen: boolean
  setSubTasksOpen: SetState<boolean>
  artifactsOpen: boolean
  setArtifactsOpen: SetState<boolean>
  detailsOpen: boolean
  setDetailsOpen: SetState<boolean>
  // Description
  setDescriptionFullscreen: SetState<boolean>
  descriptionValue: string
  /** The user edited the description (both editors). */
  changeDescription: (markdown: string) => void
  /** Save an unsaved description edit; `markdown` is what the editor held. */
  saveDescription: (markdown?: string) => Promise<void>
  handleUploadImages: (files: File[]) => Promise<{ id: string; title: string }[]>
  handleDescriptionOpenLink: (href: string, target: LinkOpenTarget) => void
  notes: {
    fontFamily: Appearance['notesFontFamily']
    checkedHighlight: Appearance['notesCheckedHighlight']
    showToolbar: Appearance['notesShowToolbar']
    spellcheck: Appearance['notesSpellcheck']
    themeColors: EditorThemeColors
  }
  // Sub-tasks
  statusOptions: ReturnType<typeof buildStatusOptions>
  subTasks: UseSubTasksReturn['subTasks']
  handleSubTaskDragEnd: UseSubTasksReturn['handleDragEnd']
  handleUpdateSubTask: UseSubTasksReturn['updateSubTask']
  handleDeleteSubTask: UseSubTasksReturn['deleteSubTask']
  /** Add a sub-task titled `title` (in the project's default status). */
  createSubTask: (title: string) => Promise<void>
  onNavigateToTask?: (taskId: string) => void
  // Artifacts card
  artifacts: TaskArtifact[]
  /** Show an artifact in the target artifacts panel (opening it). */
  selectArtifactInPanel: (artifactId: string) => void
  /** Start a new artifact in the target artifacts panel (opening it). */
  createArtifactInPanel: () => void
}

export interface ProcessesPanelContext {
  processesCwdUnavailable: string | null
}

export interface TaskPageContextValue {
  task: Task
  project: Project | null
  isActive: boolean | undefined
  /** Owns keyboard shortcuts (explode mode: only the focused cell). */
  shortcutActive: boolean | undefined
  compact: boolean | undefined
  /** A panel boundary or the side panel is being dragged: panels change size. */
  isResizing: boolean
  /**
   * A panel is being dragged to another place (it moves on drop, nothing resizes
   * meanwhile). Native views hide (they would cover the drop outline); terminals
   * stay lit. See `hidesNativeViews`.
   */
  isPanelDragging: boolean
  /** False for a View member (T-100): nothing on the page offers an edit. */
  canEdit: boolean
  /** The task-bound repo path: worktree > resolved child repo > project path. */
  effectiveRepoPath: string | null
  /** The main agent's cwd. Null: nowhere to run (yet). */
  mainAgentCwd: string | null
  /** Open a URL in the task's browser panel (opening the panel). */
  openDevServerInBrowser: (url: string, tabId?: string, isolated?: boolean) => void
  handleTaskUpdate: (updated: Task) => void
  updateTaskAndNotify: TaskUpdater
  getMainSessionId: (taskId: string) => string
  panels: TaskPanelStripContext
  agent: AgentPanelContext
  browser: BrowserPanelContext
  editor: EditorPanelContext
  artifacts: ArtifactsPanelContext
  web: WebPanelsContext
  git: GitPanelContext
  settings: SettingsPanelContext
  processes: ProcessesPanelContext
}

const TaskPageContext = createContext<TaskPageContextValue | null>(null)

export function TaskPageProvider({
  value,
  children
}: {
  value: TaskPageContextValue
  children: ReactNode
}): React.JSX.Element {
  return <TaskPageContext value={value}>{children}</TaskPageContext>
}

/** The enclosing task page. Panels render only inside one. */
export function useTaskPageContext(): TaskPageContextValue {
  const value = use(TaskPageContext)
  if (!value) throw new Error('useTaskPageContext: no TaskPageProvider above this panel')
  return value
}

/**
 * Native views (a browser's WebContentsView, an artifact's webview) hide while
 * panels resize or a panel is dragged: they sit above the page, so they would
 * cover the drop outline, and they cannot follow a resize frame by frame.
 */
export function hidesNativeViews(
  page: Pick<TaskPageContextValue, 'isResizing' | 'isPanelDragging'>
): boolean {
  return page.isResizing || page.isPanelDragging
}
