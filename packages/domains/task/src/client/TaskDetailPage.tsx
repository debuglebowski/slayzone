import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
  Suspense,
  type ReactNode
} from 'react'
import {
  Loader2,
  CheckCircle2,
  XCircle,
  Stethoscope,
  Circle,
  CircleDashed,
  Eye
} from 'lucide-react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { mergeTaskRows, useTaskFullRow } from './useTaskFullRow'
import {
  electronBootstrap,
  hubAllows,
  useHubId,
  useHubRegistryStore,
  useSubscription,
  useClientHostEvent,
  useClientSettings
} from '@slayzone/transport/client'
import { terminalOnThisDevice } from './terminal-on-this-device'
import { useTRPC, useTRPCClient } from './trpc'
import { confirmTaskCompletion, isLinkable } from './completeOpenSubtasks'
import { archiveTasks, snoozeTasks, unarchiveTasks } from './taskActions'
import { useArtifactUpload } from '@slayzone/editor/hooks'
import type { Task, PanelVisibility, UpdateTaskInput, GitTabId } from '@slayzone/task-contracts'
import type { TaskTemplate } from '@slayzone/task-contracts'
import { loadSiblingBrowserTabs, type TaskDetailData } from './taskDetailCache'
import {
  hasOwnFolder,
  mainTerminalCwdFrom,
  ownFolderMissing,
  mainTerminalProps,
  taskRepoName,
  taskRepoPath
} from '../shared/main-terminal'
import { useHeldTaskPath, useTaskPath, useTaskPathLocation } from './useTaskPath'
import {
  DEFAULT_TASK_PANEL_VISIBILITY,
  LAYOUT_SHORTCUT_COUNT,
  addUserLayout,
  isLayoutDirty,
  layoutAtShortcut,
  saveLayoutTree,
  PRIMARY_INSTANCE_IDS,
  SECONDARY_WINDOW_PANEL_VISIBILITY,
  browserInstanceOfTab,
  browserTabsForInstance,
  claimedTerminalGroupIds,
  existingInstanceFor,
  findTab,
  isWebPageInstance,
  getProviderFlags,
  instanceHasLiveState as instanceHasStoredLiveState,
  instancesOfKind,
  isInstanceOnScreen,
  isInstanceVisible,
  isClassicShaped,
  isPrimaryInstance,
  addsMainAgent,
  legacyKindOf,
  prPanelOf,
  prPanelSettings,
  priorityOptions,
  removeBrowserInstanceTabs,
  resolveTargetInstance,
  setBrowserTabsForInstance,
  setProviderFlags,
  terminalGroupIdsOf,
  terminalTabIdOf,
  mainAgentTabId,
  mainAgentSessionId,
  type BrowserTab,
  type BrowserTabsState,
  type LayoutDefinition,
  type LayoutLeftovers,
  type PanelInstance,
  type PanelKind as LayoutPanelKind,
  type TaskLayoutChangedEvent
} from '@slayzone/task-contracts'
import type { Tag } from '@slayzone/tags/shared'
import type { Project } from '@slayzone/projects-contracts'
import {
  getDefaultStatus,
  getDoneStatus,
  isCompletedStatus,
  parseEstimateScale,
  placementOn,
  resolveRepoPath,
  taskProjectRoot,
  workComputerId
} from '@slayzone/projects-contracts'
import type { AgentId } from '@slayzone/terminal-contracts'
import {
  Button,
  DevServerToast,
  SplitButton,
  SplitButtonItem,
  webPanelShortcutKeys
} from '@slayzone/ui'
import { toast } from '@slayzone/ui'
import { DeleteTaskDialog } from './DeleteTaskDialog'
import { MoveTaskDialog } from './MoveTaskDialog'
import { DuplicateTaskDialog } from './DuplicateTaskDialog'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@slayzone/ui'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@slayzone/ui'
import { Tooltip, TooltipTrigger, TooltipContent } from '@slayzone/ui'
import { Popover, PopoverContent, PopoverTrigger } from '@slayzone/ui'
import { safeRandomUUID, safeClipboardWriteText } from '@slayzone/ui'
import { TaskComputerChip, useShowsComputerChip } from './TaskComputerChip'
import { TaskStatusMenu } from './TaskStatusMenu'
import { stripMarkdown, getEffectiveRenderMode, RENDER_MODE_INFO } from '@slayzone/task-contracts'
import { useTheme } from '@slayzone/ui'
import { useTabStore } from '@slayzone/tabs-state'
import { useDialogStore, type SearchFileContext } from '@slayzone/dialogs'
import {
  markSkipCache,
  usePty,
  useAgents,
  useLoopMode,
  stripAnsi,
  serializeTerminalHistory,
  LoopModeDialog,
  useSlayNudge,
  PtyStateDot
} from '@slayzone/terminal'
import { isChatSupported, type LoopConfig } from '@slayzone/terminal-contracts'
import {
  type TerminalContainerHandle,
  markForceStart,
  resolveIdRef,
  ChatArtifactHostContext,
  useTerminalGroupsApi,
  useTaskTerminalRows,
  useTerminalTabDeletion,
  useTerminalTabFocusRequest,
  beginModeSwitch
} from '@slayzone/task-terminals'
import {
  buildStatusOptions,
  cn,
  getColumnStatusStyle,
  PriorityIcon,
  useAppearance,
  matchesShortcut,
  useShortcutStore,
  useStableCallback,
  withModalGuard,
  getThemeEditorColors,
  MountWhenOpened,
  type EditorThemeColors
} from '@slayzone/ui'
import type { BrowserPanelHandle } from '@slayzone/task-browser'
import {
  browserViewKeeper,
  getBrowserHost,
  planHubSuppliedUrl,
  queueUntrustedLoad
} from '@slayzone/task-browser'
import type { LinkOpenTarget } from '@slayzone/editor'
import type { FileEditorViewHandle } from '@slayzone/file-editor/client'
import type { OpenFileOptions } from '@slayzone/file-editor/shared'
import { useTrack } from '@slayzone/telemetry/client'
import { useTaskLayout } from './layout/useTaskLayout'
import { isInTabStrip } from './layout/strip'
import { onlyAgentOnScreen, resolveLayoutStrip } from './layout/strip'
import { TaskLayoutView } from './layout/TaskLayoutView'
import { LayoutHostProvider, type LayoutHost } from './layout/LayoutHostContext'
import { usePanelCloseRequest } from './layout/usePanelCloseRequest'
import { usePanelInstanceState } from './layout/usePanelInstanceState'
import { choiceShortcutKind, NewPanelSubmenu, newPanelChoices } from './layout/header/NewPanelMenu'
import { GroupToggles } from './layout/header/GroupToggles'
import { panelDetail } from './layout/header/panelDetail'
import { PanelSettingsDialog, panelSettingsLabel } from './panels/PanelSettingsDialog'
import { LayoutSubmenu } from './layout/header/LayoutMenu'
import { TaskMenu, type WindowAction } from './layout/header/TaskMenu'
import { BackToTodoButton } from './layout/header/BackToTodoButton'
import { offerTaskChangeUndo } from './taskChangeUndo'
import { useTaskInNeedsYou } from './needs-you/useTaskInNeedsYou'
import { SnoozeButton } from './layout/header/SnoozeButton'
import {
  useInSlayMode,
  useSlayModePageAction,
  useSlayModePageWidth,
  SLAY_MODE_READING_WIDTH
} from './slay-mode/slayModePage'
import { landedPatches, type TaskChange, type TaskEditField } from './slay-mode/taskChange'
import { useTaskFieldEdits } from './slay-mode/useTaskFieldEdits'
import { ControlledBySubmenu } from './layout/header/ControlledByMenu'
import { useLayoutSwitch, type LeftoverPanel } from './layout/useLayoutSwitch'
import { SaveLayoutAsDialog } from './layouts/SaveLayoutAsDialog'
import { layoutDialogs } from './layouts/manageLayoutsStore'
import { isClassicCustomized, resolveClientLayouts, useTaskLayouts } from './layouts/useTaskLayouts'
import { columnMoveOf, layoutGroups, type LayoutGroup } from './layout/header/groups'
import { usePanelShortcuts } from './layout/header/usePanelShortcuts'
import {
  isRenderableKind,
  panelEnableId,
  panelTabMeta,
  TASK_FIELD_KINDS
} from './layout/panelTabMeta'
import { InstanceHandles } from './panels/instanceHandles'
import { getTaskPanels, PANEL_KINDS, type PanelKind } from './panels/registry'
import { TASK_PANEL_REGISTRY } from './panels/taskPanelRegistry'
import { usePanelConfig } from './usePanelConfig'
import { useAgentPause } from './useAgentPause'
import { useSubTasks } from './useSubTasks'
import { usePanelOwnership } from './usePanelOwnership'
import { CornerDownRight, SquareArrowOutUpRight } from 'lucide-react'
import { useTaskTagIds } from './useTaskTagIds'
import { useTaskPaletteCommands, type PalettePanel } from './useTaskPaletteCommands'
import { SnoozeDialog } from './SnoozeDialog'
import { useTaskScopedQueriesFreshOnReveal } from './taskScopedQueries'
import {
  markTaskPaneLive,
  opensArtifactPanel,
  receiveTaskPaneEvents,
  sendTaskPaneEvent,
  takeTaskPaneEvents,
  type TaskPaneEvent,
  type TaskPaneEventPayloads
} from './taskPaneEvents'
import { TASK_TAB_PLACE, useAgentPlace, type AgentPlace } from './agentPlace'
import { ownsTaskKeys, useTaskKeysOwner } from './taskKeysOwner'
import { RefScopeContext } from '@slayzone/refs/client'
import {
  useCanEdit,
  useMyRole,
  useRunsAgentsHere,
  useSharingStatus
} from '@slayzone/projects/client'
import { useSharedCardHeights } from './useSharedCardHeights'
import { useHubHasTaskLayout } from './layout/useHubHasTaskLayout'
import { TaskPageProvider, type TaskPageContextValue } from './panels/TaskPageContext'
import { TaskChatMoveProvider } from './TaskChatMoveProvider'
import { useTaskPageActions } from './useTaskPageActions'
import {
  DescriptionDialog,
  useTaskTemplates,
  useTaskDoctor,
  useTaskTitleEditing,
  useDescriptionDraft,
  usePersistenceSaves,
  useDevServerDetection,
  useTaskTerminalSession,
  useWorkspacePathProbe,
  TaskCompletedScreen,
  gitViewPath,
  TaskFindingsBadge,
  TaskIssueChip,
  TaskFindingsCard,
  useTaskFindings,
  useTaskArtifacts,
  useTaskProjectRepos,
  useTaskDetectedRepos,
  type ArtifactsPanelHandle,
  type UnifiedGitPanelHandle
} from './task-detail'

const EMPTY_BROWSER_TABS: BrowserTabsState = { tabs: [], activeTabId: null }
const DEFAULT_BROWSER_TABS: BrowserTabsState = {
  tabs: [{ id: 'default', url: 'about:blank', title: 'New Tab' }],
  activeTabId: 'default'
}

export interface TaskDetailPageProps {
  taskId: string
  /** Live task object from global state (source of truth). */
  task: Task | null
  /** Live project object from global state (source of truth). */
  project: Project | null
  isActive?: boolean
  /** Owns keyboard shortcuts. Defaults to `isActive`. In explode mode, only the focused cell has this true. */
  hasShortcutFocus?: boolean
  compact?: boolean
  zenMode?: boolean
  onBack: () => void
  onTaskUpdated: (task: Task) => void
  onArchiveTask?: (taskId: string) => Promise<void>
  onDeleteTask?: (taskId: string) => Promise<void>
  /** Pins / unpins the task in the sidebar tree (absent: the ⋮ menu offers no Pin). */
  onSetTaskPinned?: (taskId: string, pinned: boolean) => void
  onNavigateToTask?: (taskId: string) => void
  /**
   * Show the project's name in the title row. The caller passes false when the user
   * has only one project (the name says nothing then). Absent = shown.
   */
  showProjectName?: boolean
  /** Keeps a temporary task as a real one; `title` = the name typed into it, if any. */
  onConvertTask?: (task: Task, title?: string) => Promise<Task | void>
  onCloseTab: (taskId: string) => void
  settingsRevision?: number
  terminalFocusRequestId?: number
  onTerminalFocusRequestHandled?: (taskId: string, requestId: number) => void
  isSidePanelResizing?: boolean
  /** Pre-fetched data from Suspense cache. Provided by TaskDetailDataLoader. */
  initialData: TaskDetailData | null
  /** True when this TaskDetailPage is mounted inside a secondary "Open in new window" frame. */
  isSecondaryWindow?: boolean
  /** When provided, called on every panelVisibility change. Lifts state to parent so it
   *  survives remounts triggered by Follow-current-tab swaps. */
  onPanelVisibilityChange?: (visibility: PanelVisibility) => void
  /**
   * The page hosted outside its task tab (docs/plans/spaces-and-views.md, phase 4): a
   * view's Orchestrator panel, the chat beside an Inbox question. It shows the task's
   * agent only — the compact cell without its header — and leaves everything that is
   * the tab's to the tab: shortcuts, palette, CLI-sent panel events, window ownership,
   * the layout. Files, artifacts and links its chat opens open in the task's tab.
   */
  embed?: TaskPageEmbed
}

export interface TaskPageEmbed {
  /** Where its agent shows (`useAgentPlace`): unique per host in this window. */
  place: AgentPlace
  /**
   * What it shows: the agent alone (absent: an Orchestrator panel, the chat beside an
   * Inbox question), or the whole page — a view's Portal panel, which then holds the
   * task's page in this window in place of its tab (taskPagePlace.ts) and does all the
   * tab does but the keyboard shortcuts.
   */
  shows?: 'agent' | 'page'
  /** The whole page's header, after the title: a Portal's task switcher. */
  titleAccessory?: ReactNode
}

/** "Keep" split button after a temporary task's title: looks like the parent/project
 *  chips — 22px (py-0.5 + leading-4 + 1px borders), 11px text, pill, chip border, no fill. */
const KEEP_BUTTON =
  'h-[22px] shrink-0 text-[11px] border-border bg-transparent shadow-none dark:border-border dark:bg-transparent dark:hover:bg-accent'
/** `#task-panels`' padding across (p-4 both sides) when not compact. */
const PANELS_PADDING_X = 32

/** What a panel kind holds that closing it loses (the layout-switch dialog's note). */
const LEFTOVER_HOLDS: Partial<Record<LayoutPanelKind, string>> = {
  agent: 'Agent session',
  terminal: 'Terminal session',
  browser: 'Open pages',
  web: 'Open page',
  editor: 'Open files'
}

/**
 * Merge a drag-reordered subset of task-view panel ids back into the global
 * panel_config.order: the reordered ids fill the slots of the panels they replace,
 * in their new order; every other panel keeps its slot.
 */
function mergeReorderedPanels(order: string[], reorderedTaskIds: string[]): string[] {
  const toOrderId = (taskId: string): string => (taskId === 'diff' ? 'git' : taskId)
  const reorderedOrderIds = reorderedTaskIds.map(toOrderId)
  const visibleSet = new Set(reorderedOrderIds)
  let vi = 0
  return order.map((id) => (visibleSet.has(id) ? (reorderedOrderIds[vi++] ?? id) : id))
}

/** Scroll a process row into view and flash it; waits up to ~40 frames for it to mount. */
function flashProcessRow(processId: string, tries = 0): void {
  requestAnimationFrame(() => {
    const row = document.querySelector<HTMLElement>(`[data-process-id="${CSS.escape(processId)}"]`)
    if (row) {
      row.scrollIntoView({ block: 'center', behavior: 'smooth' })
      row.dataset.flash = 'true'
      window.setTimeout(() => delete row.dataset.flash, 1600)
    } else if (tries < 40) flashProcessRow(processId, tries + 1)
  })
}

export const TaskDetailPage = React.memo(function TaskDetailPage({
  taskId,
  task: taskProp,
  project: projectProp,
  isActive,
  hasShortcutFocus,
  compact: compactProp,
  zenMode,
  onBack,
  onTaskUpdated: onTaskUpdatedProp,
  onArchiveTask,
  onDeleteTask,
  onSetTaskPinned,
  onNavigateToTask,
  showProjectName = true,
  onConvertTask,
  onCloseTab,
  settingsRevision = 0,
  terminalFocusRequestId = 0,
  onTerminalFocusRequestHandled,
  isSidePanelResizing,
  initialData,
  isSecondaryWindow = false,
  onPanelVisibilityChange,
  embed
}: TaskDetailPageProps): React.JSX.Element {
  // The agent alone, hosted outside its tab: the compact cell, no header of its own, and
  // everything else left to the tab. A whole page hosted outside its tab (a Portal) holds
  // the page in this window instead of the tab, so it does what the tab does.
  const embedded = !!embed && embed.shows !== 'page'
  const compact = compactProp || embedded
  const { track } = useTrack()
  // The live board row (patched on every change, where optimistic edits land) for the
  // fields it carries; the task's own full row for the rest — the board may carry only
  // what a card shows. Before either, the suspense-loaded row (subtask race window).
  const fullRow = useTaskFullRow(taskId, initialData?.task)
  const initialTask = initialData?.task
  const task = useMemo(
    () => mergeTaskRows(taskProp, fullRow ?? initialTask),
    [taskProp, fullRow, initialTask]
  )
  const project = projectProp ?? initialData?.project ?? null
  // The title-row computer chip's menu; ⌘⇧M toggles it.
  const [computerMenuOpen, setComputerMenuOpen] = useState(false)

  // Owns keyboard shortcuts; falls back to isActive so non-explode callers need not set it.
  // A page hosted outside its tab does not: they are the tab's (⌘W would close it), or
  // the view's around a Portal. A place over the tabs that claims them (Slay Mode) takes
  // them from the tab it covers (taskKeysOwner.ts).
  const taskKeysOwner = useTaskKeysOwner()
  const shortcutActive = ownsTaskKeys(
    taskKeysOwner,
    (embed?.place ?? TASK_TAB_PLACE).id,
    !!isActive,
    embed ? false : !!(hasShortcutFocus ?? isActive)
  )
  // The one place in this window that mounts the task's agent (agentPlace.ts).
  const agentPlace = useAgentPlace(taskId, embed?.place ?? TASK_TAB_PLACE, !!isActive)

  const trpc = useTRPC()
  const trpcClient = useTRPCClient()
  const queryClient = useQueryClient()
  // Every write the page makes hands back the stored row: keep the full row in step
  // with it too, so a board row without those fields never shows an older value.
  // A write can answer null (the task is gone): passed on as before, nothing to store.
  const onTaskUpdated = useStableCallback((updated: Task): void => {
    if (updated) queryClient.setQueryData(trpc.task.get.queryKey({ id: updated.id }), updated)
    onTaskUpdatedProp(updated)
  })
  // mutateAsync is stable; the mutation result object is not (new each render).
  const { mutateAsync: updateTaskAsync } = useMutation(trpc.task.update.mutationOptions())

  const { modes } = useAgents()

  const { editorThemeId, contentVariant } = useTheme()
  const {
    notesFontFamily,
    notesReadability,
    notesWidth,
    notesCheckedHighlight,
    notesShowToolbar,
    notesSpellcheck,
    chatOpenArtifactPanel
  } = useAppearance()
  const taskHeaderPanelMode = useTabStore((s) => s.taskHeaderPanelMode)
  const taskHeaderPanelAlign = useTabStore((s) => s.taskHeaderPanelAlign)
  const showPrChip = useTabStore((s) => s.taskHeaderShowPrChip)
  const showsComputerChip = useShowsComputerChip()
  const taskHeaderTitleAlign = useTabStore((s) => s.taskHeaderTitleAlign)
  const notesThemeColors: EditorThemeColors = useMemo(
    () => getThemeEditorColors(editorThemeId, contentVariant),
    [editorThemeId, contentVariant]
  )
  // Main tab session ID format used by TerminalContainer/useTaskTerminals.
  const ownMainId = task ? mainAgentTabId(task) : undefined
  const getMainSessionId = useCallback(
    (id: string) => `${id}:${id === task?.id ? ownMainId : id}`,
    [task?.id, ownMainId]
  )

  // Idle-close engagement: interacting with ANY in-DOM panel of this task
  // (editor, notes, the panel-toggle chrome — anything that isn't the terminal,
  // whose own listener already touches) must keep the main agent's idle clock
  // fresh, or using a sibling panel hibernates the agent out from under the user.
  // The browser panel is a separate WebContentsView handled main-side. Hidden
  // task tabs (display:none) emit no events, so this self-scopes to the one in view.
  //
  // Attached via a CALLBACK ref, not useEffect+useRef: the component early-returns
  // (loading guard) before `#task-detail` mounts, so a `useEffect([], [taskId])`
  // would fire once with a null ref and never re-run when the real tree appears.
  // Fire-and-forget through the stable vanilla trpcClient (never a useMutation
  // object — that would churn the ref every render and could loop the WS).
  const lastPanelTouchAtRef = useRef(0)
  const panelEngagementCleanupRef = useRef<(() => void) | null>(null)
  // This page's own root, for listeners that must hear only THIS page's DOM.
  const [taskRootEl, setTaskRootEl] = useState<HTMLDivElement | null>(null)
  const taskRootRef = useCallback(
    (node: HTMLDivElement | null) => {
      setTaskRootEl(node)
      panelEngagementCleanupRef.current?.()
      panelEngagementCleanupRef.current = null
      if (!node || !taskId) return
      const sessionId = getMainSessionId(taskId)
      const TOUCH_THROTTLE_MS = 4000
      const report = (): void => {
        const now = performance.now()
        if (now - lastPanelTouchAtRef.current < TOUCH_THROTTLE_MS) return
        lastPanelTouchAtRef.current = now
        void trpcClient.pty.touch.mutate({ sessionId })
      }
      node.addEventListener('keydown', report, true)
      node.addEventListener('mousedown', report, true)
      node.addEventListener('wheel', report, { capture: true, passive: true })
      node.addEventListener('paste', report, true)
      panelEngagementCleanupRef.current = () => {
        node.removeEventListener('keydown', report, true)
        node.removeEventListener('mousedown', report, true)
        node.removeEventListener('wheel', report, true)
        node.removeEventListener('paste', report, true)
      }
    },
    [taskId, getMainSessionId, trpcClient]
  )

  const [tags, setTags] = useState<Tag[]>(initialData?.tags ?? [])
  useEffect(() => {
    const handleTagUpdated = (e: Event) => {
      const tag = (e as CustomEvent).detail as Tag
      setTags((prev) => prev.map((t) => (t.id === tag.id ? tag : t)))
    }
    window.addEventListener('slayzone:tag-updated', handleTagUpdated)
    return () => window.removeEventListener('slayzone:tag-updated', handleTagUpdated)
  }, [])
  const { tagIds: taskTagIds, setTagIds: setTaskTagIds } = useTaskTagIds(
    task?.id,
    initialData?.taskTagIds,
    initialData?.taskTags
  )
  // Per-task queries (tags, sub-tasks, artifacts) of a hidden tab refresh on reveal.
  useTaskScopedQueriesFreshOnReveal(task?.id, isActive ?? true)
  const statusOptions = useMemo(
    () => buildStatusOptions(project?.columns_config),
    [project?.columns_config]
  )
  const completedStatus = useMemo(
    () => getDoneStatus(project?.columns_config),
    [project?.columns_config]
  )
  const [statusPopoverOpen, setStatusPopoverOpen] = useState(false)
  const [priorityPopoverOpen, setPriorityPopoverOpen] = useState(false)
  const [openCompletedAnyway, setOpenCompletedAnyway] = useState(false)
  const [completedVariant, setCompletedVariant] = useState(0)
  useEffect(() => {
    setOpenCompletedAnyway(false)
  }, [task?.id])

  // Sub-tasks
  const {
    subTasks,
    createSubTask,
    updateSubTask: handleUpdateSubTask,
    deleteSubTask: handleDeleteSubTask,
    handleDragEnd: handleSubTaskDragEnd
  } = useSubTasks(task?.id, initialData?.subTasks)

  // Artifacts
  const { artifacts } = useTaskArtifacts(task?.id)
  const { uploadFiles: uploadImageFiles } = useArtifactUpload(task?.id)
  const handleUploadImages = useCallback(
    async (files: File[]) => {
      const uploaded = await uploadImageFiles(files)
      return uploaded.map((a) => ({ id: a.id, title: a.title }))
    },
    [uploadImageFiles]
  )
  const [parentTask] = useState<Task | null>(initialData?.parentTask ?? null)

  // Project path validation.
  //
  // Probed on the machine that owns the workspace (the task's computer), NOT on
  // whichever hub this client is talking to. The old probe was hub-local and
  // ungated — App.tsx had learned to suppress it for remote projects, this copy
  // never did — so a task whose files live on a computer reported
  // "No repository path configured" for a path that was perfectly fine.
  //
  // Three states, deliberately distinct: a path that is set and present, one
  // that is set but gone, and one we could not ask about because the computer is
  // offline. Collapsing the last two is what made a transient disconnect look
  // like a misconfiguration.
  const [projectPathMissing, setProjectPathMissing] = useState(
    initialData?.projectPathMissing ?? false
  )
  const [workspaceUnreachable, setWorkspaceUnreachable] = useState(false)
  const [projectFolderPickerOpen, setProjectFolderPickerOpen] = useState(false)

  // The project's folder on the computer this task's work runs on (a project has
  // one folder per computer; see @slayzone/projects-contracts placements.ts).
  const projectRoot = taskProjectRoot(task, project)
  // Its folder there in any state: a folder that is chosen but gone (missing) is
  // "not found", not "no folder" — the same message as before folders moved.
  const chosenFolder = placementOn(project, workComputerId(task, project))?.path ?? null

  // Multi-repo detection (drives the *task-bound* axis: terminal cwd, editor root, browser, worktree creation)
  const detectedRepos = useTaskDetectedRepos(projectRoot, project?.id, task?.id)
  // Task-bound repo name: only what the user has explicitly bound to this task or to the project default.
  // Intentionally NO fallback to first-detected — wrapper folder stays wrapper folder for the bound axis,
  // so the terminal/editor don't silently jump into an arbitrary child repo.
  const effectiveRepoName = taskRepoName(task, project)
  const resolvedRepo = useMemo(
    () => resolveRepoPath(projectRoot, detectedRepos, effectiveRepoName),
    [projectRoot, detectedRepos, effectiveRepoName]
  )
  // Effective repo path (worktree > resolved child repo > project path) — drives terminal/editor/browser/worktree.
  // Shared with the hub's `task.startMainAgent` (../shared/main-terminal).
  // A worktree / custom folder lives on the task's computer (§9 Phase 7d): read there.
  // Until it answers (or while it is away) nothing falls back to the project folder.
  // Only the FIRST answer gates the terminal (useHeldTaskPath): a refetch, a path
  // re-read or a brief offline answer later never unmounts it (B2).
  const taskPath = useHeldTaskPath(task, useTaskPath(task))
  const taskPathLocation = useTaskPathLocation(taskPath)
  const taskPathUnanswered = taskPath.state === 'offline' && taskPath.unanswered === true
  const taskPaths = taskPath.state === 'ok' ? taskPath : null
  const worktreePath = taskPaths?.worktreePath ?? null
  const baseDir = taskPaths?.baseDir ?? null
  const taskPathPending = hasOwnFolder(task) && taskPath.state !== 'ok'
  // Its computer holds no folder for it (S7): nowhere to run — shown as missing.
  const taskFolderMissing = ownFolderMissing(task, taskPaths)
  const taskFolderLabel = taskFolderMissing
    ? 'Folder not found on its computer'
    : 'No directory set'
  const effectiveRepoPath = taskRepoPath(task, resolvedRepo.path, taskPaths)
  // The main agent's cwd (terminal and chat): never the project folder for a task
  // with a folder of its own (S7). Null: nowhere to run (yet).
  const mainAgentCwd = mainTerminalCwdFrom(task, effectiveRepoPath, projectRoot)
  // A new task process is stored with the task's folder: it waits until that is known.
  const processesCwdUnavailable =
    !hasOwnFolder(task) || mainAgentCwd
      ? null
      : taskFolderMissing
        ? "This task's folder was not found on its computer"
        : taskPathLocation
          ? taskPathUnanswered
            ? `This task's folder is ${taskPathLocation} — waiting for it to answer`
            : `This task's folder is ${taskPathLocation} — connect it to add a process here`
          : "Waiting for the task's folder…"

  // Git-panel viewing axis: ephemeral, repo selection here does NOT change the task-bound path.
  // Default = task-bound; if that resolves to a non-git wrapper folder, default to first discovered repo.
  // Worktree if present, else resolved child / project root (a worktree not read yet: none).
  const taskBoundRepoForView = task?.has_worktree ? worktreePath : resolvedRepo.path
  const { repos: viewableRepos, settled: viewableReposSettled } = useTaskProjectRepos(
    projectRoot,
    taskBoundRepoForView,
    project?.id,
    task?.id
  )
  const [gitViewRepoPath, setGitViewRepoPath] = useState<string | null>(null)
  // Resolve the active git-panel target (see gitViewPath). Recomputed on each render so
  // disk changes self-heal.
  const resolvedGitViewPath = gitViewPath({
    picked: gitViewRepoPath,
    repos: viewableRepos,
    reposSettled: viewableReposSettled,
    taskBound: taskBoundRepoForView,
    hasWorktree: !!task?.has_worktree
  })
  // Another git panel's view: its own pick (panel_instance_state), the same rules.
  const gitViewPathFor = (picked: string | null): string | null =>
    gitViewPath({
      picked,
      repos: viewableRepos,
      reposSettled: viewableReposSettled,
      taskBound: taskBoundRepoForView,
      hasWorktree: !!task?.has_worktree
    })
  const handleRepoChange = useCallback(
    (repoName: string) => {
      // Ephemeral: pick by name from discovered repos. Does NOT persist to task.repo_name.
      const match = viewableRepos.find((r) => r.name === repoName)
      if (match) setGitViewRepoPath(match.path)
    },
    [viewableRepos]
  )

  // PTY context for buffer management
  const { resetTaskState, subscribeSessionDetected, subscribeDevServer } = usePty()

  // Title editing state
  const {
    editingTitle,
    setEditingTitle,
    titleValue,
    setTitleValue,
    titleInputRef,
    handleTitleSave,
    handleTitleKeyDown
  } = useTaskTitleEditing(task, onTaskUpdated)

  // Delete/archive dialog state
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  /** The project picked in the palette's "Move to project…": the move dialog confirms it. */
  const [moveMode, setMoveMode] = useState<'move' | 'copy'>('move')
  const [moveTargetId, setMoveTargetId] = useState<string | null>(null)
  const [duplicateDialogOpen, setDuplicateDialogOpen] = useState(false)
  const [archiveDialogOpen, setArchiveDialogOpen] = useState(false)
  // The task's one snooze dialog: the header's Snooze, the ⋮ menu's Snooze…, Cmd+K's
  // Snooze…, the status menu's Snooze, the Details' Snooze card and Slay Mode's H.
  const [snoozeDialogOpen, setSnoozeDialogOpen] = useState(false)
  const openSnooze = (): void => setSnoozeDialogOpen(true)

  // Templates for temporary tasks
  const { templates } = useTaskTemplates(task)

  // Description fullscreen dialog
  const [descriptionFullscreen, setDescriptionFullscreen] = useState(false)
  const [descriptionExpanded, setDescriptionExpanded] = useState(false)
  const [descriptionOpen, setDescriptionOpen] = useState(true)
  const [subTasksOpen, setSubTasksOpen] = useState(true)
  const [artifactsOpen, setArtifactsOpen] = useState(true)
  const [detailsOpen, setDetailsOpen] = useState(true)

  // Settings cards-grid: open cards water-fill the available height (see
  // useSharedCardHeights). In full-height, Details joins the grid as a 4th card.
  const settingsCardsGridRef = useRef<HTMLDivElement>(null)

  // Doctor dialog state
  const { doctorDialogOpen, setDoctorDialogOpen, doctorResults, doctorLoading, handleDoctor } =
    useTaskDoctor(task)

  // In-progress prompt state

  // Description editing state
  const description = useDescriptionDraft({ task, updateTask: updateTaskAsync, onTaskUpdated })
  const descriptionValue = description.value

  // Terminal restart key (changing this forces remount)
  const [terminalKey, setTerminalKey] = useState(0)
  const [panelSessionEpochs, setPanelSessionEpochs] = useState<Record<string, number>>({})

  // Track if the main terminal tab is active (for bottom bar visibility)
  const [isMainTabActive, setIsMainTabActive] = useState(true)
  const [flagsInputValue, setFlagsInputValue] = useState('')
  const [flagsPopoverOpen, setFlagsPopoverOpen] = useState(false)

  // Secondary: release all panel ownership for this task on unmount (Follow-current-tab
  // swaps unmount + remount with a new taskId; without this, primary keeps seeing
  // "active in other window" stubs for the previous task).
  useEffect(() => {
    if (!isSecondaryWindow || !task?.id) return
    const releasingTaskId = task.id
    return () => {
      void trpcClient.app.taskWindows.releaseAllForTask.mutate({ taskId: releasingTaskId })
    }
  }, [isSecondaryWindow, task?.id, trpcClient])

  // Panel ownership across windows (multi-window support)
  const ownership = usePanelOwnership(task?.id)

  // Track open secondary task windows so primary hides Detach when secondary exists
  const [openTaskWindowIds, setOpenTaskWindowIds] = useState<string[]>([])
  useEffect(() => {
    let alive = true
    trpcClient.app.taskWindows.list.query().then((ids) => {
      if (alive) setOpenTaskWindowIds(ids)
    })
    return () => {
      alive = false
    }
  }, [trpcClient])
  useSubscription(
    trpc.app.taskWindows.onListChanged.subscriptionOptions(undefined, {
      onData: (ids) => setOpenTaskWindowIds(ids)
    })
  )
  const hasOpenSecondary = !!task && openTaskWindowIds.includes(task.id)

  // A cold open without saved tabs can receive its inherited URL after the
  // task paints. Keep the browser empty until then so it creates the inherited
  // view directly. A local navigation or a newly saved task row wins over it.
  const [browserTabsOverride, setBrowserTabs] = useState<BrowserTabsState>()
  const [inheritedBrowserTabs, setInheritedBrowserTabs] = useState<BrowserTabsState>()
  const browserTabsSeed = task?.browser_tabs ?? initialData?.browserTabs
  const browserProjectId = project?.id
  const browserTabs =
    browserTabsOverride ??
    browserTabsSeed ??
    inheritedBrowserTabs ??
    (browserProjectId ? EMPTY_BROWSER_TABS : DEFAULT_BROWSER_TABS)
  useEffect(() => {
    if (!browserProjectId || browserTabsSeed || browserTabsOverride || inheritedBrowserTabs) return
    let cancelled = false
    void loadSiblingBrowserTabs(trpcClient, browserProjectId, taskId).then((tabs) => {
      if (!cancelled) setInheritedBrowserTabs(tabs)
    })
    return () => {
      cancelled = true
    }
  }, [
    browserProjectId,
    browserTabsOverride,
    browserTabsSeed,
    inheritedBrowserTabs,
    taskId,
    trpcClient
  ])

  // Global panel configuration (which panels are enabled, custom web panels)
  const {
    config: panelConfig,
    updateConfig: updatePanelConfig,
    enabledWebPanels,
    isBuiltinEnabled
  } = usePanelConfig()
  const panelShortcuts = usePanelShortcuts(enabledWebPanels)
  // The panel whose Settings modal is open (its title-row toggle's Settings…).
  const [settingsInstanceId, setSettingsInstanceId] = useState<string | null>(null)
  // Layout definitions (the per-user task_layouts setting, step 10).
  const taskLayouts = useTaskLayouts()
  const classicCustomized = isClassicCustomized(taskLayouts.setting)
  // Web panels in config order: their stable DOM order in the strip.
  const webPanelIds = useMemo(() => enabledWebPanels.map((wp) => wp.id), [enabledWebPanels])

  // The panel layout (columns of tab groups; Classic until the user edits it). The
  // initial legacy visibility comes from initialData (a secondary window lifts it
  // via its parent, through onPanelVisibilityChange). `panelVisibility` is its
  // legacy projection, what the toggles, shortcuts and palette read.
  const supportsSharedSessionTabs = task?.main_agent_tab_id !== undefined
  const terminalRows = useTaskTerminalRows(
    supportsSharedSessionTabs && !compact && !embedded && !isSecondaryWindow
      ? (task?.id ?? null)
      : null
  )
  const taskLayout = useTaskLayout({
    terminalTabs: terminalRows,
    task,
    panelConfig,
    initialVisibility:
      initialData?.panelVisibility ??
      (isSecondaryWindow ? SECONDARY_WINDOW_PANEL_VISIBILITY : DEFAULT_TASK_PANEL_VISIBILITY),
    initialSizes: initialData?.panelSizes ?? {},
    isSecondaryWindow,
    updateTask: updateTaskAsync,
    onTaskUpdated,
    onPanelVisibilityChange,
    followPanelConfig: !classicCustomized
  })
  const {
    panelVisibility,
    setPanelVisible,
    hidePanelsLocally,
    replaceVisibilityLocally,
    resizeColumns,
    commitSizes,
    resetAllSizes,
    activateTab,
    dropPanel,
    splitTab,
    hideTab,
    closeTab: closePanelTab,
    renameTab: renameLayoutTab,
    addInstance,
    updateInstanceSettings
  } = taskLayout

  // ── Panel instances (docs/plans/panel-model.md step 7) ──────────────────────────
  // A kind may have several panels. Kind-wide actions (shortcuts, palette, CLI
  // events) target the instance of that kind focused last while it is still in the
  // layout, else the kind's primary (its legacy id).
  const lastFocusedByKindRef = useRef<Partial<Record<LayoutPanelKind, string>>>({})
  const focusedInstanceOf = useStableCallback((kind: LayoutPanelKind): string | null =>
    resolveTargetInstance(taskLayout.layout, kind, lastFocusedByKindRef.current[kind])
  )
  /** The target instance of a kind with a primary id (never null). */
  const targetOf = useStableCallback(
    (kind: 'agent' | 'browser' | 'editor' | 'artifacts' | 'git'): string =>
      focusedInstanceOf(kind) ?? (PRIMARY_INSTANCE_IDS[kind] as string)
  )
  const kindOfPanel = useStableCallback(
    (panelId: string): LayoutPanelKind | null => taskLayout.layout.instances[panelId]?.kind ?? null
  )
  const isInstanceShown = useStableCallback((instanceId: string): boolean =>
    isInstanceVisible(taskLayout.layout, instanceId)
  )
  /** On screen: shown and its group's shown tab (or in that tab's split). */
  const isInstanceOnScreenNow = useStableCallback((instanceId: string): boolean =>
    isInstanceOnScreen(taskLayout.layout, instanceId)
  )
  // The agent/terminal panel owning terminal shortcuts (⌘T, ⌘D): only one container
  // may answer them, or every agent panel would open a tab.
  const [focusedTerminalPanel, setFocusedTerminalPanel] = useState('terminal')
  const terminalShortcutOwner = taskLayout.layout.instances[focusedTerminalPanel]
    ? focusedTerminalPanel
    : 'terminal'
  const notePanelFocus = useStableCallback((panelId: string) => {
    const kind = kindOfPanel(panelId)
    if (!kind) return
    lastFocusedByKindRef.current[kind] = panelId
    if (kind === 'agent' || kind === 'terminal') setFocusedTerminalPanel(panelId)
  })
  // Terminal groups claimed by other agent/terminal panels (the primary hides them),
  // keyed by content so the primary's filter stays stable across layout edits.
  const claimedGroupsKey = claimedTerminalGroupIds(taskLayout.layout, 'terminal').join('\n')
  const claimedGroups = useMemo(
    () => (claimedGroupsKey === '' ? [] : claimedGroupsKey.split('\n')),
    [claimedGroupsKey]
  )
  const instanceState = usePanelInstanceState(task, updateTaskAsync)
  const terminalGroups = useTerminalGroupsApi()
  const renameTab = useStableCallback((instanceId: string, name: string) => {
    const tabId = terminalTabIdOf(taskLayout.layout.instances[instanceId])
    if (tabId) {
      void terminalGroups
        .renameTab(tabId, name.trim() || null)
        .then(() => renameLayoutTab(instanceId, name))
        .catch(() => toast.error("Couldn't rename the terminal tab"))
      return
    }
    renameLayoutTab(instanceId, name)
  })

  const [terminalHandles] = useState(() => new InstanceHandles<TerminalContainerHandle>())
  const [browserHandles] = useState(() => new InstanceHandles<BrowserPanelHandle>())
  const [editorHandles] = useState(() => new InstanceHandles<FileEditorViewHandle>())
  const [gitHandles] = useState(() => new InstanceHandles<UnifiedGitPanelHandle>())
  const [artifactsHandles] = useState(() => new InstanceHandles<ArtifactsPanelHandle>())

  // Drag-reorder of the PanelToggle button row. Receives the reordered subset of
  // task-view panel ids (only the buttons actually shown) and merges it back into
  // the global panel_config.order — the same setting the Settings modal writes,
  // so panels reflow to match. Hidden/filtered-out panels keep their slots.
  const handlePanelReorder = useCallback(
    (reorderedTaskIds: string[]) => {
      const next = mergeReorderedPanels(panelConfig.order ?? [], reorderedTaskIds)
      void updatePanelConfig({ ...panelConfig, order: next })
    },
    [panelConfig, updatePanelConfig]
  )

  // Auto-claim panels for this window when visible AND no current owner.
  // First-owner priority: subsequent windows opening same panel render a
  // stub w/ Take over buttons until user explicitly takes over.
  const claimingTaskId = task?.id
  useEffect(() => {
    // A page hosted outside its tab claims nothing: the tab's panels are the tab's.
    if (embedded || !claimingTaskId || ownership.windowId == null) return
    // Every shown panel instance, by its own id (a primary's id is its legacy one).
    for (const id of Object.keys(taskLayout.layout.instances)) {
      if (isInstanceVisible(taskLayout.layout, id) && ownership.ownerOf(id) == null)
        ownership.claim(id)
    }
  }, [embedded, claimingTaskId, ownership, taskLayout.layout])

  // When a secondary window closes, primary's renderer flips local visibility off for the
  // panels it owned — they must NOT auto-pop back open here. User clicks toggle to reopen.
  useEffect(() => {
    if (!ownership.releasedOnClose || ownership.releasedOnClose.length === 0) return
    hidePanelsLocally(ownership.releasedOnClose.map((r) => r.panelId))
    ownership.consumeReleasedOnClose()
  }, [ownership.releasedOnClose, ownership, hidePanelsLocally])

  // "Take over and close" from another window: flip local visibility false (no DB write)
  useSubscription(
    trpc.app.taskWindows.onPanelCloseRequest.subscriptionOptions(undefined, {
      enabled: !embedded,
      onData: (payload) => {
        if (!task || payload.taskId !== task.id) return
        hidePanelsLocally([payload.panelId])
      }
    })
  )

  const loadedTaskId = task?.id
  const [isLocalResizing, setIsResizing] = useState(false)
  const isResizing = isLocalResizing || !!isSidePanelResizing
  // A panel being dragged to another place: nothing moves until the drop, so only
  // native views (which cover the drop outline) hide; terminals stay as they are.
  const [isPanelDragging, setIsPanelDragging] = useState(false)

  // Measure split-view container width for auto panel sizing
  const [containerWidth, setContainerWidth] = useState(0)
  const roRef = useRef<ResizeObserver | null>(null)
  const lastWidthRef = useRef(0)
  const splitContainerRef = useCallback((el: HTMLDivElement | null) => {
    if (roRef.current) {
      roRef.current.disconnect()
      roRef.current = null
    }
    if (el) {
      // Measure synchronously as the ref attaches (commit phase, before paint)
      // so `containerWidth > 0` on the first paint. Otherwise the terminal panel
      // renders `flex:1` (full row width) for one frame before its resolved px
      // width applies, and the terminal's synchronous init fit() bakes columns
      // for that transient-wide box → the terminal renders wider than its panel
      // until a later resize corrects it. The ResizeObserver below only reports
      // on a subsequent frame, which is too late for the mount fit.
      // Content width, like the observer's contentRect: the strip's own padding
      // (p-4) is not panel space. The border box here overflowed the strip by
      // 32px (and showed a scrollbar) whenever the observer never corrected it.
      const cs = getComputedStyle(el)
      const initialWidth = Math.floor(
        el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
      )
      if (initialWidth > 0 && Math.abs(initialWidth - lastWidthRef.current) >= 2) {
        lastWidthRef.current = initialWidth
        setContainerWidth(initialWidth)
      }
      roRef.current = new ResizeObserver(([entry]) => {
        const w = Math.floor(entry.contentRect.width)
        if (Math.abs(w - lastWidthRef.current) < 2) return
        lastWidthRef.current = w
        setContainerWidth(w)
      })
      roRef.current.observe(el)
    }
  }, [])

  // Resolve the strip: per-column px widths, the anchor gap, the left/right
  // cluster order. Reflows on layout/config/container-width change.
  const layoutStrip = useMemo(
    () => resolveLayoutStrip(taskLayout.layout, containerWidth),
    [taskLayout.layout, containerWidth]
  )
  const resolvedWidths = layoutStrip.resolved.widths

  // Settings panel layout tier by its width (see the settings render): wide
  // panels split into columns instead of stretching one column edge to edge.
  const settingsWidth = resolvedWidths.settings ?? 0
  const settingsCols = settingsWidth >= 1440 ? 3 : settingsWidth >= 860 ? 2 : 1
  // Full-height Description is a 1-column mode; multi-column already gives it a column.
  const descFullHeight = settingsCols === 1 && descriptionExpanded
  useSharedCardHeights(settingsCardsGridRef, [
    descFullHeight,
    settingsCols,
    descriptionOpen,
    subTasksOpen,
    artifactsOpen,
    detailsOpen
  ])

  const panelOrderIdx = layoutStrip.plan.order

  // Terminal API (exposed via onReady callback)
  const terminalApiRef = useRef<{
    sendInput: (text: string) => Promise<void>
    write: (data: string) => Promise<boolean>
    focus: () => void
    clearBuffer: () => Promise<void>
  } | null>(null)

  // Loop command (labs feature)
  // Live: a labs flag is this device's own (client host), and its change reaches every
  // window, so turning it on reaches already-open tasks.
  const loopModeAvailable = useClientSettings()?.labs.loopMode ?? false
  const [loopDialogOpen, setLoopDialogOpen] = useState(false)
  const loopConfigured =
    task?.loop_config != null &&
    !!(task.loop_config.prompt.trim() && task.loop_config.criteriaPattern.trim())
  const mainSessionId = task ? getMainSessionId(task.id) : ''
  const handleLoopConfigChange = useCallback(
    (cfg: LoopConfig | null) => {
      if (!loadedTaskId) return
      updateTaskAsync({ id: loadedTaskId, loopConfig: cfg }).then((updated) => {
        if (updated) onTaskUpdated(updated)
      })
    },
    [loadedTaskId, onTaskUpdated, updateTaskAsync]
  )
  const loop = useLoopMode({
    sessionId: mainSessionId,
    onConfigChange: handleLoopConfigChange
  })

  const slayNudge = useSlayNudge({
    computerId: workComputerId(task, project),
    taskId: task?.id ?? null,
    projectId: task?.project_id ?? null,
    projectPath: effectiveRepoPath ?? projectRoot
  })

  // Dev server URL detection
  const {
    detectedDevUrl,
    setDetectedDevUrl,
    browserOpenRef,
    devServerAutoOpenCallbackRef,
    devUrlToastDismissedRef
  } = useDevServerDetection({
    task,
    browserVisible: isInstanceVisible(taskLayout.layout, PRIMARY_INSTANCE_IDS.browser as string),
    settingsRevision,
    subscribeDevServer,
    getMainSessionId
  })
  // What the task's agents did outside SlayZone (a PR they opened, …): a badge after the
  // title chips opens a card above the panels. Closed by default; a branch switch in a
  // shared folder opens it by itself (findings.ts in task-contracts).
  const taskFindings = useTaskFindings(task?.id ?? '', !!task && !compact)
  const [findingsOpen, setFindingsOpen] = useState(false)
  const findingsUrgent = taskFindings.urgent
  useEffect(() => {
    if (findingsUrgent) setFindingsOpen(true)
  }, [findingsUrgent])
  const linkPr = (url: string): Promise<void> =>
    task?.id
      ? updateTaskAsync({ id: task.id, prUrl: url }).then((updated) => {
          if (updated) onTaskUpdated(updated)
        })
      : Promise.resolve()
  const linkIssue = (url: string): Promise<void> =>
    task?.id
      ? updateTaskAsync({ id: task.id, issueUrl: url }).then((updated) => {
          if (updated) onTaskUpdated(updated)
        })
      : Promise.resolve()
  const linkWorktree = (path: string, parentBranch: string | null): Promise<void> =>
    task?.id
      ? updateTaskAsync({
          id: task.id,
          worktreePath: path,
          worktreeParentBranch: parentBranch
        }).then((updated) => {
          if (updated) onTaskUpdated(updated)
        })
      : Promise.resolve()
  const [gitDefaultTab, setGitDefaultTab] = useState<GitTabId>(
    () => task?.git_active_tab ?? 'general'
  )
  const gitTabSyncedRef = useRef(!!task?.git_active_tab)
  useEffect(() => {
    if (gitTabSyncedRef.current) return
    if (task?.git_active_tab) {
      setGitDefaultTab(task.git_active_tab)
      gitTabSyncedRef.current = true
    }
  }, [task?.git_active_tab])
  const handleGitTabChange = (tab: GitTabId) => {
    setGitDefaultTab(tab)
    gitTabSyncedRef.current = true
    if (task?.id) void updateTaskAsync({ id: task.id, gitActiveTab: tab })
  }
  // Sharing one file with people (T-100); only on a hub with login.
  const sharing = useSharingStatus()
  const runsAgentsHere = useRunsAgentsHere(task?.id)
  // Someone who may edit a task another person created runs their OWN agents on it,
  // on their own computer (T-100); one who may only view it runs none.
  const taskRole = useMyRole('task', task?.id)
  const canRunOwnAgents = taskRole === 'edit' || taskRole === 'manage'
  // A View member (T-100) sees the task as it is: nothing on the page offers an edit.
  const canEdit = useCanEdit('task', task?.id)
  const [sharingArtifact, setSharingArtifact] = useState<{ id: string; title: string } | null>(null)
  // One probe, shared by the focus listener and the project-change effect, so
  // the two can never disagree about how the question is asked.
  const probeTaskId = task?.id
  const probeWorkspacePath = useCallback(
    async (path: string): Promise<void> => {
      if (!probeTaskId) return
      if (!(await hubAllows(trpcClient, 'workspace.pathExists'))) return
      const res = await trpcClient.workspace.pathExists
        .query({ taskId: probeTaskId, path })
        .catch(() => null)
      if (!res) {
        // The request itself failed (hub down mid-flight). Same meaning as an
        // unreachable computer: we do not know, so do not claim the path is gone.
        setWorkspaceUnreachable(true)
        setProjectPathMissing(false)
        return
      }
      setWorkspaceUnreachable(!res.reachable)
      setProjectPathMissing(res.reachable && !res.exists)
    },
    [trpcClient, probeTaskId]
  )

  // Re-checked by the VISIBLE tab only — on mount, folder change, reveal and window
  // focus; a hidden tab asks when shown (FU5: N open tabs were N requests per focus).
  const clearWorkspacePathState = useCallback(() => {
    setProjectPathMissing(false)
    setWorkspaceUnreachable(false)
  }, [])
  useWorkspacePathProbe(projectRoot, isActive ?? true, probeWorkspacePath, clearWorkspacePathState)

  // Handle terminal ready - memoized to prevent effect cascade
  const handleTerminalReady = useCallback(
    (api: {
      sendInput: (text: string) => Promise<void>
      write: (data: string) => Promise<boolean>
      focus: () => void
      clearBuffer: () => Promise<void>
    }) => {
      terminalApiRef.current = api
    },
    []
  )

  const handleTerminalFocusRequestHandled = useCallback(
    (requestId: number): void => {
      onTerminalFocusRequestHandled?.(taskId, requestId)
    },
    [onTerminalFocusRequestHandled, taskId]
  )

  // Terminal session lifecycle: session-id discovery, restart/reset/stop, revive, ensure-alive
  const terminalSession = useTaskTerminalSession({
    task,
    // The main agent's cwd, exactly as the terminal container gets it (a chat
    // tab is identified by it).
    agentCwd: mainAgentCwd ?? '',
    onTaskUpdated,
    shortcutActive,
    getMainSessionId,
    resetTaskState,
    subscribeSessionDetected,
    setTerminalKey,
    // Revive / CLI ensure-alive: answered by the one place showing the agent.
    listen: agentPlace.holds
  })
  const {
    getConversationIdForMode,
    handleRestartTerminal,
    handleStopAgent,
    handleResetTerminal,
    handleReattachTerminal
  } = terminalSession
  // Pause = hibernate the main agent now (its session stays known: it turns 💤);
  // undefined on a hub without 'agent-pause'.
  const pauseAgent = useAgentPause()

  // Inject task title into the main agent's input (no execute)
  const handleInjectTitle = useCallback(async () => {
    if (!task || !terminalApiRef.current) return
    await terminalApiRef.current.sendInput(task.title)
  }, [task])

  // Screenshot: capture browser view and inject path into terminal
  const hubId = useHubId()
  const hubs = useHubRegistryStore((s) => s.hubs)
  const defaultHubId = useHubRegistryStore((s) => s.defaultHubId)
  const handleScreenshot = useCallback(
    async (viewId: string) => {
      // Captured on THIS device's browser host (the web view lives here, not on the hub)
      // into this device's temp dir, so its path only means something to a terminal
      // running here. Elsewhere, say so instead of typing a path that does not exist.
      const host = getBrowserHost()
      if (!host || !task) return
      const hubIsLocal = hubs.some((h) => h.id === (hubId ?? defaultHubId) && h.kind === 'local')
      const resolved = await trpcClient.computers.resolveTaskComputer.query({ taskId: task.id })
      const myComputerIdOnHub = hubIsLocal
        ? null
        : ((await electronBootstrap.getLocalComputerHubs())[hubId ?? defaultHubId]?.computerId ??
          null)
      if (!terminalOnThisDevice({ hubIsLocal, resolved, myComputerIdOnHub })) {
        toast.error('Screenshot not sent', {
          description:
            "This task's terminal runs on another computer, which can't open a file saved on this one. Ask the agent to run `slay browser screenshot` there instead."
        })
        return
      }
      const result = await host.call('view.captureToTempFile', viewId)
      if (!result.success || !result.path) return
      track('screenshot_captured')
      const escaped = result.path.includes(' ') ? `"${result.path}"` : result.path
      await terminalApiRef.current?.write(escaped)
    },
    [task, trpcClient, hubs, hubId, defaultHubId, track]
  )

  const handleInsertElementSnippet = useCallback(
    async (snippet: string) => {
      if (!task) return
      const text = snippet.trim()
      if (!text) return
      const mainSessionId = mainAgentSessionId(task)
      await trpcClient.pty.write.mutate({ sessionId: mainSessionId, data: text })
    },
    [task, trpcClient]
  )

  // Inject task description into the main agent's input (no execute)
  const handleInjectDescription = useCallback(async () => {
    if (!terminalApiRef.current || !descriptionValue) return
    const plainText = stripMarkdown(descriptionValue)
    if (plainText) {
      await terminalApiRef.current.sendInput(plainText)
    }
  }, [descriptionValue])

  // Keys that act on the agent: typing the task's text into it, and restarting it.
  // Capture phase, so they win over xterm, which would otherwise consume them.
  const agentKeysOn = !!shortcutActive
  useEffect(() => {
    if (!agentKeysOn) return
    const agentHasFocus = (): boolean => {
      const el = document.activeElement
      if (!(el instanceof HTMLElement)) return false
      return (
        el.classList.contains('xterm-helper-textarea') ||
        el.closest('.xterm') !== null ||
        el.closest('[data-chat-panel]') !== null
      )
    }
    const claim = (e: KeyboardEvent): void => {
      e.preventDefault()
      e.stopPropagation()
    }
    const onKey = withModalGuard((e: KeyboardEvent): void => {
      const { getKeys, isRecording } = useShortcutStore.getState()
      if (isRecording) return
      if (matchesShortcut(e, getKeys('terminal-restart'))) {
        claim(e)
        void handleRestartTerminal()
        return
      }
      const inject = matchesShortcut(e, getKeys('terminal-inject-desc'))
        ? handleInjectDescription
        : matchesShortcut(e, getKeys('terminal-inject-title'))
          ? handleInjectTitle
          : null
      if (!inject || !agentHasFocus()) return
      claim(e)
      void inject()
    })
    window.addEventListener('keydown', onKey, { capture: true })
    return () => window.removeEventListener('keydown', onKey, { capture: true })
  }, [agentKeysOn, handleInjectDescription, handleInjectTitle, handleRestartTerminal])

  // Screenshot trigger (terminal-screenshot shortcut) from main process
  const handleScreenshotTrigger = useStableCallback(() => {
    const viewId = browserHandles.get(targetOf('browser'))?.getActiveViewId()
    if (viewId) void handleScreenshot(viewId)
  })
  // From THIS device's client host only: a hub must never trigger a capture of the
  // active browser view.
  useClientHostEvent('screenshot-trigger', handleScreenshotTrigger, { enabled: !!shortcutActive })

  // Keep a ref so the onCloseCurrent handler always sees current browserTabs without re-subscribing
  const browserTabsRef = useRef(browserTabs)
  useEffect(() => {
    browserTabsRef.current = browserTabs
  }, [browserTabs])

  // The task's ONE flat browser tab list, plus which tabs each non-primary browser
  // panel shows (`byPanel`): every write goes through here.
  const commitBrowserTabs = useStableCallback(async (next: BrowserTabsState) => {
    const kept = new Set(next.tabs.map((t) => t.id))
    const gone = browserTabsRef.current.tabs.filter((t) => !kept.has(t.id)).map((t) => t.id)
    browserTabsRef.current = next
    setBrowserTabs(next)
    if (!task) return
    // A closed tab's web view goes with it, not to the keeper (browser-view-keeper.ts).
    if (gone.length) browserViewKeeper.discard(task.id, gone)
    // Persist to DB (debounced via the tab state itself)
    await updateTaskAsync({ id: task.id, browserTabs: next })
  })

  // Browser instance `instanceId`'s panel changed its tabs.
  const handleBrowserTabsChange = useStableCallback(
    (instanceId: string, tabs: BrowserTabsState): Promise<void> =>
      commitBrowserTabs(
        setBrowserTabsForInstance(
          browserTabsRef.current,
          instanceId,
          instanceId === PRIMARY_INSTANCE_IDS.browser,
          tabs
        )
      )
  )

  // What each browser panel shows: stable per instance while the stored tabs are.
  const browserInstanceIds = instancesOfKind(taskLayout.layout, 'browser')
    .map((i) => i.id)
    .join('\n')
  const browserViews = useMemo(() => {
    const out: Record<string, BrowserTabsState> = {}
    for (const id of browserInstanceIds.split('\n'))
      if (id) out[id] = browserTabsForInstance(browserTabs, id, id === PRIMARY_INSTANCE_IDS.browser)
    return out
  }, [browserTabs, browserInstanceIds])
  const browserTabsFor = (instanceId: string): BrowserTabsState =>
    browserViews[instanceId] ??
    browserTabsForInstance(browserTabs, instanceId, instanceId === PRIMARY_INSTANCE_IDS.browser)

  /** Add `tab` to browser instance `instanceId` (selected unless `background`). */
  const addBrowserTab = useStableCallback(
    (
      instanceId: string,
      tab: BrowserTab,
      opts: { background?: boolean; replace?: boolean } = {}
    ) => {
      const primary = instanceId === PRIMARY_INSTANCE_IDS.browser
      const view = browserTabsForInstance(browserTabsRef.current, instanceId, primary)
      const tabs = opts.replace ? [tab] : [...view.tabs, tab]
      const activeTabId = opts.background && view.tabs.length > 0 ? view.activeTabId : tab.id
      void handleBrowserTabsChange(instanceId, { tabs, activeTabId })
    }
  )

  // Track last-focused sub-panel via focusin (macOS native menu accelerators clear activeElement by callback time).
  // Listened on this page's root, not the window: every open tab mounts a page, and a
  // window listener let a focus move in ANY tab re-render all of them (and record
  // another tab's panel as this one's Cmd+W target).
  const lastFocusedPanelRef = useRef<'terminal' | 'editor' | 'browser' | null>(null)
  const lastFocusedPanelIdRef = useRef<string | null>(null)
  const [focusedPanel, setFocusedPanel] = useState<string | null>(null)
  useEffect(() => {
    if (!taskRootEl) return
    const handleFocusIn = (e: FocusEvent): void => {
      const target = e.target as HTMLElement | null
      // A group's tab names its own panel, though it sits in the shown panel's frame.
      const tabId = target?.closest('[data-panel-tab]')?.getAttribute('data-panel-tab')
      // Glow tracking (data-panel-id on all panel wrappers): a focus in a panel's content.
      const panelId = tabId
        ? null
        : target?.closest('[data-panel-id]')?.getAttribute('data-panel-id')
      // Cmd+W tracking (sticky refs): the panel (or its tab in a strip) last focused,
      // and which sub-item closer applies to it (specific selectors).
      const panelTarget = tabId ?? panelId
      if (panelTarget) {
        lastFocusedPanelIdRef.current = panelTarget
        notePanelFocus(panelTarget)
      }
      const kind = panelTarget ? kindOfPanel(panelTarget) : null
      if (target?.classList.contains('xterm-helper-textarea') || target?.closest('.xterm')) {
        lastFocusedPanelRef.current = 'terminal'
      } else if (panelId && kind === 'editor') {
        lastFocusedPanelRef.current = 'editor'
      } else if (target?.closest('[data-browser-panel]')) {
        lastFocusedPanelRef.current = 'browser'
      } else if (
        panelTarget &&
        !(kind === 'agent' || kind === 'terminal' || kind === 'editor' || kind === 'browser')
      ) {
        // Another panel (or its tab in a strip): a sub-item of the panel focused
        // before is no longer what Cmd+W closes.
        lastFocusedPanelRef.current = null
      }
      if (panelTarget) setFocusedPanel(panelTarget)
    }
    const handleFocusOut = (e: FocusEvent): void => {
      const related = e.relatedTarget as HTMLElement | null
      if (!related?.closest('[data-panel-id]')) setFocusedPanel(null)
    }
    taskRootEl.addEventListener('focusin', handleFocusIn)
    taskRootEl.addEventListener('focusout', handleFocusOut)
    return () => {
      taskRootEl.removeEventListener('focusin', handleFocusIn)
      taskRootEl.removeEventListener('focusout', handleFocusOut)
    }
  }, [taskRootEl, notePanelFocus, kindOfPanel])

  // Cmd+R browser reload is handled globally in App.tsx

  // Handle agent change
  const handleModeChange = useCallback(
    async (mode: AgentId) => {
      if (!task) return
      const oldMode = task.agent_id
      const mainSessionId = mainAgentSessionId(task)
      // Reset state FIRST to ignore any in-flight data
      resetTaskState(mainSessionId)
      // The pane is replaced as soon as the hub announces the new mode (its key has the
      // mode, `TerminalSplitGroup`), maybe before the reply below: say now that the old
      // agent's terminal is not to be kept.
      markSkipCache(mainSessionId)
      // The hub stops the main agent and stores the mode with every conversation
      // id cleared (fresh start) — the same op mobile and `slay tasks update
      // --agent` call. Data the old agent still sends is ignored.
      const updated = await trpcClient.task.switchMode.mutate({ taskId: task.id, mode })
      // Small delay to let any remaining PTY data be processed and ignored
      await new Promise((r) => setTimeout(r, 100))
      onTaskUpdated(updated)
      track('terminal_mode_switched', { from: oldMode, to: mode })
    },
    [task, onTaskUpdated, resetTaskState, trpcClient, track]
  )

  const getMainHistory = useCallback(() => {
    if (!task) return ''
    const raw = serializeTerminalHistory(mainAgentSessionId(task))
    return stripAnsi(raw)
  }, [task])

  const handleCopyHistory = useCallback(() => {
    const history = getMainHistory()
    if (history) void safeClipboardWriteText(history)
  }, [getMainHistory])

  const handleCopyConversationId = useCallback(() => {
    if (!task) return
    const id = getConversationIdForMode(task)
    if (id) void safeClipboardWriteText(id)
  }, [task, getConversationIdForMode])

  const getProviderFlagsForMode = useCallback((currentTask: Task): string => {
    return getProviderFlags(currentTask.provider_config, currentTask.agent_id)
  }, [])

  const handleFlagsSave = useCallback(
    async (nextValue: string) => {
      if (!task) return
      const currentValue = getProviderFlagsForMode(task)
      if (currentValue === nextValue) return

      const update = {
        id: task.id,
        providerConfig: setProviderFlags(task.provider_config, task.agent_id, nextValue)
      }

      const updated = await updateTaskAsync(update)
      onTaskUpdated(updated)

      const mainSessionId = mainAgentSessionId(task)
      resetTaskState(mainSessionId)
      await trpcClient.pty.kill.mutate({ sessionId: mainSessionId })
      await new Promise((r) => setTimeout(r, 100))
      markSkipCache(mainSessionId)
      setTerminalKey((k) => k + 1)
    },
    [task, getProviderFlagsForMode, onTaskUpdated, resetTaskState, trpcClient, updateTaskAsync]
  )

  /**
   * Save provider `mode`'s CLI flags: the task's own agent restarts with them; another
   * provider's are stored for when the agent switches to it (no restart).
   */
  const saveProviderFlags = useStableCallback(async (mode: AgentId, value: string) => {
    if (!task) return
    if (mode === task.agent_id) return handleFlagsSave(value)
    if (getProviderFlags(task.provider_config, mode) === value) return
    const updated = await updateTaskAsync({
      id: task.id,
      providerConfig: setProviderFlags(task.provider_config, mode, value)
    })
    onTaskUpdated(updated)
  })

  const handleSetDefaultFlags = useCallback(async () => {
    if (!task || task.agent_id === 'terminal') return
    const modeInfo = modes.find((m) => m.id === task.agent_id)
    const defaultFlags = modeInfo?.defaultFlags ?? ''
    setFlagsInputValue(defaultFlags)
    await handleFlagsSave(defaultFlags)
  }, [task, modes, handleFlagsSave])

  useEffect(() => {
    if (!task) return
    setFlagsInputValue(getProviderFlagsForMode(task))
  }, [task, getProviderFlagsForMode])

  // Handle panel visibility toggle: shows/hides the layout group holding `panelId`
  // (opening resets its size). The layout persists it (primary window only).
  const handlePanelToggle = useCallback(
    async (panelId: string, active: boolean) => {
      if (!task) return
      track('panel_toggled', { panel: panelId, active, context: 'task' })
      setPanelVisible(panelId, active)
      // Multi-window: claim ownership only if no one owns yet (or already mine).
      // If another window owns, opening here renders a stub w/ Take over buttons —
      // first owner keeps priority until user explicitly takes over or releases.
      if (active) {
        const owner = ownership.ownerOf(panelId)
        if (owner == null || owner === ownership.windowId) ownership.claim(panelId)
      } else {
        if (ownership.isOwnedByMe(panelId)) ownership.release(panelId)
        // The user closed the browser panel: its tabs' web views end, not kept live
        // (browser-view-keeper.ts keeps only what leaves the screen otherwise).
        if (kindOfPanel(panelId) === 'browser')
          browserViewKeeper.discard(
            task.id,
            browserTabsForInstance(
              browserTabsRef.current,
              panelId,
              panelId === PRIMARY_INSTANCE_IDS.browser
            ).tabs.map((t) => t.id)
          )
      }
      // Auto-focus panel content so scope tracker detects the right scope
      if (active && kindOfPanel(panelId) === 'browser') {
        requestAnimationFrame(() => {
          const handle = browserHandles.get(panelId)
          // Create a fresh tab when reopening with no tabs (honors browserDefaultUrl)
          const view = browserTabsForInstance(
            browserTabsRef.current,
            panelId,
            panelId === PRIMARY_INSTANCE_IDS.browser
          )
          if (view.tabs.length === 0) handle?.newTab()
          handle?.focus()
        })
      }
    },
    [task, setPanelVisible, ownership, track, kindOfPanel, browserHandles]
  )

  /** Toggle the target instance of a kind (shortcuts, palette); a legacy id with no kind (`tests`, a web panel) toggles itself. */
  const togglePanelKind = useStableCallback((legacyId: string) => {
    const kind = legacyKindOf(legacyId)
    if (!kind || kind === 'web') {
      handlePanelToggle(legacyId, !(kind ? isInstanceShown(legacyId) : panelVisibility[legacyId]))
      return
    }
    const target = focusedInstanceOf(kind) ?? legacyId
    handlePanelToggle(target, !isInstanceShown(target))
  })

  /** Show an artifact in the target artifacts panel, opening it (the panel selects it once mounted). */
  const selectArtifactInPanel = useStableCallback((artifactId: string) => {
    const id = targetOf('artifacts')
    if (!isInstanceShown(id)) handlePanelToggle(id, true)
    artifactsHandles.whenReady(id, (handle) => handle.selectArtifact(artifactId))
  })
  /** Start a new artifact in the target artifacts panel, opening it. */
  const createArtifactInPanel = useStableCallback(() => {
    const id = targetOf('artifacts')
    if (!isInstanceShown(id)) handlePanelToggle(id, true)
    artifactsHandles.whenReady(id, (handle) => handle.createArtifact())
  })

  // ── New and closed panel instances ──────────────────────────────────────────────
  /** Show an instance the layout holds: its group and tab shown and active. */
  const revealInstance = useStableCallback((instanceId: string) => {
    if (!findTab(taskLayout.layout, instanceId)) return
    if (!isInstanceShown(instanceId)) void handlePanelToggle(instanceId, true)
    activateTab(instanceId)
  })
  /** Show an instance: brought forward when the layout holds it, else added. */
  const bringUpInstance = useStableCallback((instanceId: string) => {
    if (findTab(taskLayout.layout, instanceId)) revealInstance(instanceId)
    else void handlePanelToggle(instanceId, true)
  })

  /**
   * Show a panel by its legacy id (`diff`, `processes`, `web:figma`): a reference opened
   * it. A kind's focused instance if it has several; one the layout holds comes forward.
   */
  const showPanel = useStableCallback((legacyId: string) => {
    const kind = legacyKindOf(legacyId)
    const target = kind && kind !== 'web' ? (focusedInstanceOf(kind) ?? legacyId) : legacyId
    if (findTab(taskLayout.layout, target)) revealInstance(target)
    else if (!isInstanceShown(target)) void handlePanelToggle(target, true)
  })

  /** Show the processes panel with one process scrolled into view and flashed. */
  const focusProcess = useStableCallback((processId: string) => {
    showPanel('processes')
    flashProcessRow(processId)
  })

  /** A provider (agent mode) this app runs, from an agent panel's settings; else null. */
  const providerOf = (settings: Record<string, unknown> | undefined): AgentId | null => {
    const provider = settings?.provider
    return typeof provider === 'string' && modes.some((m) => m.id === provider)
      ? (provider as AgentId)
      : null
  }

  /**
   * Add a new instance of `kind`: a tab in `nextTo`'s group, else a new column. An
   * agent/terminal panel gets its first terminal group (a terminal_tabs row, the
   * same path as the + in a terminal tab bar); a browser panel its first tab.
   */
  const addPanel = useStableCallback(
    (
      kind: PanelKind,
      nextTo?: string,
      settings?: Record<string, unknown>,
      opts?: { split?: boolean }
    ) => {
      if (!task || !taskLayout.supportsInstances) return
      // Split beside: the new (or existing) panel joins `nextTo`'s pill.
      const join = (id: string): void => {
        if (opts?.split && nextTo && id !== nextTo) taskLayout.joinTab(id, nextTo)
      }
      // A one-per-task kind the task has (Description…), or the Artifact panel
      // already showing that file: show it rather than add another.
      const existing = existingInstanceFor(taskLayout.layout, kind, settings)
      if (existing) {
        if (opts?.split) join(existing)
        else revealInstance(existing)
        return
      }
      const slotId = nextTo ? taskLayout.slotOf(nextTo) : null
      const placement = slotId ? { type: 'tab' as const, slotId } : { type: 'column' as const }
      const show = (id: string): void => {
        ownership.claim(id)
        lastFocusedByKindRef.current[kind] = id
      }
      const mainTabId = mainAgentTabId(task)
      const mainTab = terminalRows?.find((row) => row.id === mainTabId)
      const alreadyBound = Object.values(taskLayout.layout.instances).some(
        (panel) => terminalTabIdOf(panel) === mainTabId
      )
      const attachMain =
        !alreadyBound &&
        (task.main_agent_tab_id
          ? kind === 'agent' && (!settings?.provider || settings.provider === task.agent_id)
          : addsMainAgent(taskLayout.layout, kind, settings ?? {}, task.agent_id))
      if (attachMain) {
        // The main agent back in a panel: its session, no terminal of its own.
        const { provider: _provider, ...rest } = settings ?? {}
        const id = addInstance(kind, placement, {
          ...rest,
          ...(supportsSharedSessionTabs
            ? { terminalGroupIds: [mainTab?.groupId ?? mainTabId], terminalTabId: mainTabId }
            : {})
        })
        join(id)
        show(id)
        setFocusedTerminalPanel(id)
        return
      }
      if (kind === 'agent' || kind === 'terminal') {
        const mode = kind === 'agent' ? (providerOf(settings) ?? task.agent_id) : 'terminal'
        terminalGroups
          .createGroup(task.id, mode)
          .then((tab) => {
            const id = addInstance(
              kind,
              placement,
              {
                ...settings,
                terminalGroupIds: [tab.groupId],
                ...(supportsSharedSessionTabs ? { terminalTabId: tab.id } : {})
              },
              { secondary: true }
            )
            join(id)
            show(id)
            setFocusedTerminalPanel(id)
          })
          .catch((error: unknown) => {
            console.warn('[task] creating a terminal for the new panel failed:', error)
            toast.error("Couldn't start a terminal for the new panel")
          })
        return
      }
      const id = addInstance(kind, placement, settings)
      join(id)
      show(id)
      if (kind === 'browser') browserHandles.whenReady(id, (h) => h.newTab())
    }
  )

  // ── The Pull request panel (a Git panel of just the PR tab) ─────────────────────
  /**
   * The title row's PR chip: hide the task's Pull request panel while it is on screen,
   * else show it (adding one when the layout has none). Where no panel can be added
   * (a secondary window, an older hub, view only), the Git panel shows its PR tab.
   */
  const togglePrPanel = useStableCallback(() => {
    const id = prPanelOf(taskLayout.layout)
    if (id) {
      if (isInstanceOnScreen(taskLayout.layout, id)) void handlePanelToggle(id, false)
      else revealInstance(id)
      return
    }
    if (taskLayout.supportsInstances && canEdit) {
      addPanel('git', undefined, prPanelSettings())
      return
    }
    const gitId = targetOf('git')
    if (!isInstanceShown(gitId)) void handlePanelToggle(gitId, true)
    gitHandles.whenReady(gitId, (handle) => handle.switchToTab('pr'))
  })

  /** Artifact `artifactId` in an Artifact panel of its own: the one showing it, else a new one. */
  const openArtifactInOwnPanel = useStableCallback((artifactId: string, nextTo?: string) =>
    addPanel('artifact', nextTo, { artifactId })
  )

  /**
   * An agent panel's provider: the primary switches the task's agent (fresh start,
   * like the provider menu on its main tab). Any other agent panel changes the mode
   * of its own agent — the first terminal of the first group it claims (terminal_tabs,
   * the session restarts in the new mode); a panel with no terminal yet starts one.
   */
  const setPanelProvider = useStableCallback(async (instanceId: string, mode: AgentId) => {
    if (!task) return
    const inst = taskLayout.layout.instances[instanceId]
    const tabId = terminalTabIdOf(inst)
    if (
      (tabId ?? (instanceId === PRIMARY_INSTANCE_IDS.agent ? mainAgentTabId(task) : undefined)) ===
      mainAgentTabId(task)
    ) {
      if (mode !== task.agent_id) await handleModeChange(mode)
      return
    }
    if (inst?.kind !== 'agent') return
    const groupIds = terminalGroupIdsOf(inst)
    const change = async (): Promise<void> => {
      if (groupIds.length === 0) {
        const tab = await terminalGroups.createGroup(task.id, mode)
        updateInstanceSettings(instanceId, {
          terminalGroupIds: [tab.groupId],
          ...(supportsSharedSessionTabs ? { terminalTabId: tab.id } : {})
        })
        return
      }
      const from = tabId
        ? await terminalGroups.setTabMode(task.id, tabId, mode)
        : await terminalGroups.setGroupMode(task.id, groupIds[0], mode)
      if (from) track('terminal_mode_switched', { from, to: mode })
    }
    await change().catch((error: unknown) => {
      console.warn("[task] changing an agent panel's provider failed:", error)
      toast.error("Couldn't change the panel's agent")
    })
  })

  const setPanelMain = useStableCallback(async (tabId: string) => {
    if (!task) return
    try {
      const updated = await trpcClient.task.promoteMainAgent.mutate({ taskId: task.id, tabId })
      if (updated) onTaskUpdated(updated)
    } catch (error) {
      console.warn('[task] changing the main agent failed:', error)
      toast.error("Couldn't change the main agent")
    }
  })

  const openPanelConversation = useStableCallback(
    async (tabId: string, current: AgentId, picked?: { id: string; mode: string }) => {
      if (!task || !mainAgentCwd) return
      const taskId = task.id
      const sessionId = `${taskId}:${tabId}`
      const mode = (picked?.mode ?? current) as AgentId
      const main = tabId === mainAgentTabId(task)
      const change = async (): Promise<void> => {
        if (mode === current && isChatSupported(mode)) {
          const opts = {
            taskId,
            tabId,
            mode,
            cwd: mainAgentCwd,
            providerFlagsOverride: main ? getProviderFlags(task.provider_config, mode) : undefined
          }
          if (picked)
            await trpcClient.chat.switchConversation.mutate({
              ...opts,
              conversationId: picked.id,
              sourceMode: mode
            })
          else await trpcClient.chat.reset.mutate(opts)
          return
        }
        if (isChatSupported(current)) await trpcClient.chat.kill.mutate({ tabId })
        else {
          beginModeSwitch(sessionId)
          await trpcClient.pty.kill.mutate({ sessionId })
        }
        // The restarted pane starts its agent at once. Said before the mode is stored:
        // another mode's pane mounts as soon as the hub announces it.
        markForceStart(sessionId)
        markSkipCache(sessionId)
        if (picked) {
          await trpcClient.task.switchConversation.mutate({
            id: taskId,
            tabId,
            mode,
            conversationId: picked.id
          })
        } else {
          await trpcClient.task.resetConversation.mutate({ id: taskId, tabId, mode })
        }
        if (mode !== current) {
          if (main) {
            const updated = await updateTaskAsync({ id: taskId, agentId: mode })
            if (updated) onTaskUpdated(updated)
          }
          await terminalGroups.updateTabMode(tabId, mode)
          return
        }
        setPanelSessionEpochs((epochs) => ({ ...epochs, [tabId]: (epochs[tabId] ?? 0) + 1 }))
      }
      await change().catch((error: unknown) => {
        console.warn('[task] changing the panel conversation failed:', error)
        toast.error(
          picked ? "Couldn't resume the conversation" : "Couldn't start a new conversation"
        )
      })
    }
  )

  /**
   * Let go of a removed instance: its window ownership and handles, and its own state —
   * its `panel_instance_state` entry, a browser's tabs, an agent/terminal panel's
   * terminal tabs (their sessions end — the close request asked first). A primary's
   * state is the task's (its columns: the main agent's session, the browser's tabs, the
   * editor's files…) and stays: the next panel of its kind takes it up again.
   */
  const releaseInstance = useStableCallback((inst: PanelInstance) => {
    const instanceId = inst.id
    // A closed browser panel's tabs are not kept live: an agent's `slay tasks browser
    // navigate` opens the panel again (its tabs reload), as before the keeper.
    if (inst.kind === 'browser' && task)
      browserViewKeeper.discard(
        task.id,
        browserTabsForInstance(
          browserTabsRef.current,
          instanceId,
          isPrimaryInstance(inst)
        ).tabs.map((t) => t.id)
      )
    if (
      (!isPrimaryInstance(inst) ||
        (terminalTabIdOf(inst) && task && terminalTabIdOf(inst) !== mainAgentTabId(task))) &&
      task
    ) {
      if (inst.kind === 'browser')
        void commitBrowserTabs(removeBrowserInstanceTabs(browserTabsRef.current, instanceId))
      if (inst.kind === 'agent' || inst.kind === 'terminal') {
        const tabId = terminalTabIdOf(inst)
        const close = tabId
          ? tabId === mainAgentTabId(task)
            ? Promise.resolve()
            : terminalGroups.closeTab(task.id, tabId)
          : terminalGroups.closeGroups(task.id, terminalGroupIdsOf(inst))
        close.catch((error: unknown) =>
          console.warn("[task] closing a panel's terminals failed:", error)
        )
      }
      instanceState.drop(instanceId)
    }
    if (ownership.isOwnedByMe(instanceId)) ownership.release(instanceId)
    for (const handles of [
      terminalHandles,
      browserHandles,
      editorHandles,
      gitHandles,
      artifactsHandles
    ])
      handles.forget(instanceId)
  })

  /** Close a panel tab: its instance is removed (a primary one too) and released. */
  const closePanelInstance = useStableCallback((instanceId: string) => {
    const inst = taskLayout.layout.instances[instanceId]
    if (inst) releaseInstance(inst)
    closePanelTab(instanceId)
  })

  useTerminalTabDeletion(task?.id ?? null, (tabId) => {
    const panel = Object.values(taskLayout.layout.instances).find(
      (instance) => terminalTabIdOf(instance) === tabId
    )
    if (panel) closePanelInstance(panel.id)
  })

  // A tab opened from outside (`slay pty create` / `split`) is shown once the layout
  // holds its panel: the request can arrive before the tab list or the layout does.
  const [focusRequestTabId, setFocusRequestTabId] = useState<string | null>(null)
  useTerminalTabFocusRequest(task?.id ?? null, setFocusRequestTabId)
  const focusRequestPanelId =
    focusRequestTabId === null
      ? null
      : (Object.values(taskLayout.layout.instances).find(
          (instance) => terminalTabIdOf(instance) === focusRequestTabId
        )?.id ?? null)
  const showRequestedPanel = useStableCallback((instanceId: string) => {
    if (!isInstanceShown(instanceId)) setPanelVisible(instanceId, true)
    else activateTab(instanceId)
    setFocusRequestTabId(null)
  })
  useEffect(() => {
    if (focusRequestPanelId !== null) showRequestedPanel(focusRequestPanelId)
  }, [focusRequestPanelId, showRequestedPanel])

  // ── Layout definitions (docs/plans/panel-model.md step 10) ──────────────────────
  const layoutDefs = resolveClientLayouts(taskLayouts.setting, panelConfig)
  const currentLayoutDef = layoutDefs.find((d) => d.id === taskLayout.layout.layoutId) ?? null
  const layoutDirty = isLayoutDirty(taskLayout.layout, currentLayoutDef)
  const [saveLayoutAsOpen, setSaveLayoutAsOpen] = useState(false)

  /**
   * Whether an instance holds live state a layout switch must not throw away: the
   * primary agent (the task's main session), agent/terminal panels with terminal
   * groups, browser panels with a page open, editors with open files.
   */
  const instanceHasLiveState = useStableCallback((inst: PanelInstance): boolean =>
    instanceHasStoredLiveState(inst, {
      browserTabs: browserTabsRef.current,
      editorOpenFiles: task?.editor_open_files,
      instanceState: { [inst.id]: instanceState.get(inst.id) }
    })
  )

  /**
   * Switch the task to layout definition `def`. Instances move to their match in the
   * definition; unmatched ones with live state are kept as tabs or closed, per
   * `leftovers`; the rest are released. A new agent/terminal panel gets its first
   * terminal, like one added from ⋮ → Add panel.
   */
  const applyLayoutDefinition = useStableCallback(
    (def: LayoutDefinition, leftovers: LayoutLeftovers) => {
      if (!task || !taskLayout.supportsInstances) return
      const result = taskLayout.applyDefinition(def, instanceHasLiveState, leftovers)
      for (const inst of result.dropped) releaseInstance(inst)
      for (const id of result.added) {
        const inst = result.layout.instances[id]
        if (!inst || (inst.kind !== 'agent' && inst.kind !== 'terminal')) continue
        if (terminalGroupIdsOf(inst).length > 0) continue
        const mode =
          inst.kind === 'agent' ? (providerOf(inst.settings) ?? task.agent_id) : 'terminal'
        terminalGroups
          .createGroup(task.id, mode)
          .then((tab) =>
            updateInstanceSettings(id, {
              terminalGroupIds: [tab.groupId],
              ...(supportsSharedSessionTabs ? { terminalTabId: tab.id } : {})
            })
          )
          .catch((error: unknown) =>
            console.warn('[task] starting a terminal for a layout panel failed:', error)
          )
      }
    }
  )

  // Switching layout asks what to do with live panels the new one has no place for
  // (keep as tabs / close), unless Settings › Layout already answers.
  const layoutSwitchLeftovers = useTabStore((s) => s.layoutSwitchLeftovers)
  const describeLeftover = (inst: PanelInstance): LeftoverPanel => {
    const meta = panelTabMeta(inst, enabledWebPanels, artifacts)
    return {
      instanceId: inst.id,
      label: meta.label,
      icon: meta.icon,
      iconClassName: isRenderableKind(inst.kind) ? PANEL_KINDS[inst.kind].iconClassName : undefined,
      holds: LEFTOVER_HOLDS[inst.kind]
    }
  }
  const { requestSwitch: applyLayout, dialog: layoutSwitchDialog } = useLayoutSwitch({
    layout: taskLayout.layout,
    definitions: layoutDefs,
    hasLiveState: instanceHasLiveState,
    preference: layoutSwitchLeftovers,
    setPreference: (pref) => useTabStore.getState().setLayoutSwitchLeftovers(pref),
    describe: describeLeftover,
    apply: applyLayoutDefinition
  })

  const saveLayoutOver = useStableCallback(() => {
    const def = currentLayoutDef
    if (!def) return
    void taskLayouts
      .update((s) => saveLayoutTree(s, def.id, taskLayout.layout))
      .then(() => toast.success(`Saved “${def.name}”`))
      .catch(() => toast.error("Couldn't save the layout"))
  })

  const saveLayoutAs = useStableCallback((name: string) => {
    let newId: string | null = null
    void taskLayouts
      .update((s) => {
        const added = addUserLayout(s, layoutDefs, name, taskLayout.layout, {
          afterId: currentLayoutDef?.id
        })
        newId = added.id
        return added.setting
      })
      .then(() => {
        if (newId) taskLayout.setLayoutId(newId)
        toast.success(`Saved “${name.trim() || 'Untitled layout'}”`)
      })
      .catch(() => toast.error("Couldn't save the layout"))
  })

  /** ⌃⌥N: switch to the N-th enabled layout. */
  const switchLayoutAt = useStableCallback((n: number): boolean => {
    const def = layoutAtShortcut(layoutDefs, n)
    if (!def) return false
    applyLayout(def.id)
    return true
  })
  // Capture phase, like terminal-restart: the layout keys work from a focused
  // terminal too (xterm would otherwise take them).
  const layoutShortcutsEnabled = shortcutActive && taskLayout.supportsInstances
  useEffect(() => {
    if (!layoutShortcutsEnabled) return
    const handleKeyDown = withModalGuard((e: KeyboardEvent): void => {
      const { isRecording, getKeys } = useShortcutStore.getState()
      if (isRecording) return
      for (let n = 1; n <= LAYOUT_SHORTCUT_COUNT; n++) {
        if (!matchesShortcut(e, getKeys(`switch-layout-${n}`))) continue
        e.preventDefault()
        e.stopPropagation()
        switchLayoutAt(n)
        return
      }
    })
    window.addEventListener('keydown', handleKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true })
  }, [layoutShortcutsEnabled, switchLayoutAt])

  // Closing a panel tab (×, ⌘W, the tab menu) asks its kind first: an agent or
  // terminal panel confirms while a session of its runs.
  const { requestClose: requestClosePanelTab, dialog: panelCloseDialog } = usePanelCloseRequest({
    layout: taskLayout.layout,
    closeTab: closePanelInstance,
    isPrimary: (instance) => {
      const tabId = terminalTabIdOf(instance)
      return tabId ? tabId === ownMainId : isPrimaryInstance(instance)
    },
    isSessionLive: async (instanceId) => {
      if (!task) return false
      const tabId =
        terminalTabIdOf(taskLayout.layout.instances[instanceId]) ??
        (instanceId === PRIMARY_INSTANCE_IDS.agent ? ownMainId : undefined)
      if (tabId) {
        const mode =
          tabId === ownMainId ? task.agent_id : terminalRows?.find((row) => row.id === tabId)?.mode
        if (mode && isChatSupported(mode)) {
          const info = await trpcClient.chat.getInfo.query({ tabId, mode })
          return !!info && !info.ended && !info.hibernated && (info.pid != null || !!info.spawnId)
        }
        return trpcClient.pty.exists.query({ sessionId: `${task.id}:${tabId}` })
      }
      return terminalGroups.anyLive(
        task.id,
        terminalGroupIdsOf(taskLayout.layout.instances[instanceId])
      )
    }
  })

  // ⌘W, step 1: close the innermost item of the panel focused last — a terminal
  // group, an editor file, a browser tab. Resolves whether something closed.
  const closeInnermost = useStableCallback(async (): Promise<boolean> => {
    const focusedId = lastFocusedPanelIdRef.current
    const focusedKind = focusedId ? kindOfPanel(focusedId) : null
    const panelOr = (fallback: string, ...kinds: string[]): string =>
      focusedId && focusedKind && kinds.includes(focusedKind) ? focusedId : fallback

    const closer = lastFocusedPanelRef.current
    if (closer === 'terminal') {
      const panelId = panelOr(targetOf('agent'), 'agent', 'terminal')
      const tabId = terminalTabIdOf(taskLayout.layout.instances[panelId])
      if (tabId && tabId !== ownMainId) {
        closePanelInstance(panelId)
        return true
      }
      const handle = terminalHandles.get(panelId)
      return handle ? handle.closeActiveGroup() : false
    }
    if (closer === 'editor') {
      return editorHandles.get(panelOr(targetOf('editor'), 'editor'))?.closeActiveFile() ?? false
    }
    if (closer !== 'browser') return false

    const browserId = panelOr(targetOf('browser'), 'browser')
    const isPrimary = browserId === PRIMARY_INSTANCE_IDS.browser
    const { tabs, activeTabId } = browserTabsForInstance(
      browserTabsRef.current,
      browserId,
      isPrimary
    )
    if (tabs.length === 0) return false
    if (tabs.length === 1) {
      void handleBrowserTabsChange(browserId, { tabs: [], activeTabId: null })
      void handlePanelToggle(browserId, false)
      return true
    }
    const at = tabs.findIndex((t) => t.id === activeTabId)
    if (at < 0) return true
    const kept = tabs.filter((_, i) => i !== at)
    const successor = kept[Math.min(at, kept.length - 1)]
    void handleBrowserTabsChange(browserId, { tabs: kept, activeTabId: successor.id })
    return true
  })

  // ⌘W, step 2 (nothing inner closed): the focused panel's tab when it sits in a
  // strip (through the close request, which may confirm), else the task tab itself.
  const handleCloseCurrentFocus = useStableCallback(async (): Promise<void> => {
    if (await closeInnermost()) return
    const focusedId = lastFocusedPanelIdRef.current
    if (focusedId && isInTabStrip(taskLayout.layout, focusedId)) requestClosePanelTab(focusedId)
    else onCloseTab(taskId)
  })
  useClientHostEvent('close-current-focus', () => void handleCloseCurrentFocus(), {
    enabled: !!shortcutActive
  })

  const handleOpenArtifact = useStableCallback(
    (payload: TaskPaneEventPayloads['open-artifact']) => {
      if (!task || payload.taskId !== task.id) return
      if (!opensArtifactPanel(payload, chatOpenArtifactPanel)) return
      selectArtifactInPanel(payload.artifactId)
    }
  )
  // Chat links name an artifact by full id or a short prefix (`artifact:416b87b4`).
  const handleChatOpenArtifact = useStableCallback((artifactRef: string) => {
    const artifactId =
      resolveIdRef(
        artifactRef,
        artifacts.map((a) => a.id)
      ) ?? artifactRef
    handleOpenArtifact({ taskId, artifactId })
  })
  const handleChatOpenTask = useStableCallback((taskRef: string) => {
    onNavigateToTask?.(taskRef)
  })
  useSubscription(
    trpc.menu.onOpenArtifact.subscriptionOptions(undefined, {
      enabled: !embedded,
      onData: handleOpenArtifact
    })
  )

  // Opens in the target editor (the one focused last, else the primary), showing it.
  const handleQuickOpenFile = useStableCallback((filePath: string, options?: OpenFileOptions) => {
    const id = targetOf('editor')
    const handle = editorHandles.get(id)
    if (handle && isInstanceShown(id)) {
      handle.openFile(filePath, options)
      return
    }
    editorHandles.whenReady(id, (h) => h.openFile(filePath, options))
    handlePanelToggle(id, true)
  })

  // Snapshot of the task's file-open context for the unified palette.
  // Captured into the dialog payload at the moment the shortcut fires; cleared on close.
  const buildTaskFileContext = useCallback((): SearchFileContext | undefined => {
    if (!effectiveRepoPath || !task) return undefined
    return {
      target: { taskId: task.id },
      projectPath: effectiveRepoPath,
      openFile: (filePath: string) => handleQuickOpenFile(filePath)
    }
  }, [effectiveRepoPath, task, handleQuickOpenFile])

  // Git panel shortcuts (Cmd+G general, Cmd+Shift+G changes): open on `tab`, switch
  // to it, or close when already showing it. Shared by the shortcuts and Cmd+K.
  const toggleGitTab = useStableCallback((tab: GitTabId) => {
    const id = targetOf('git')
    const handle = gitHandles.get(id)
    if (!isInstanceShown(id)) {
      // The panel mounts on `tab`, so it is also the tab to save (and reopen on).
      if (id === PRIMARY_INSTANCE_IDS.git) handleGitTabChange(tab)
      else instanceState.patch(id, { gitTab: tab })
      handlePanelToggle(id, true)
      // Shown again while still mounted (a tab of a strip): switch it now.
      if (handle && handle.getActiveTab() !== tab) handle.switchToTab(tab)
    } else if (handle?.getActiveTab() === tab) {
      handlePanelToggle(id, false)
    } else {
      handle?.switchToTab(tab)
    }
  })

  // Panel keys of a task page. Most work even inside the editor; the few that would
  // shadow ordinary CodeMirror typing yield to it there. A key does one thing at most.
  const panelKeysOn = !!shortcutActive
  useEffect(() => {
    if (!panelKeysOn) return
    type PanelKey = {
      keys: string | null
      /** The panel this key drives is enabled (and shown, where that matters). */
      when: () => boolean
      run: () => void
      /** Leave the key to a focused CodeMirror editor (and, if `rich`, any contenteditable). */
      yields?: 'editor' | 'rich'
    }
    const builtin = (kind: string) => (): boolean => isBuiltinEnabled(kind, 'task')
    const browserShown = (): boolean =>
      isBuiltinEnabled('browser', 'task') && isInstanceShown(targetOf('browser'))
    const browser = (): BrowserPanelHandle | null => browserHandles.get(targetOf('browser'))

    const onKey = withModalGuard((e: KeyboardEvent): void => {
      const { getKeys, isRecording } = useShortcutStore.getState()
      if (isRecording) return
      const bound = (
        id: string,
        when: PanelKey['when'],
        run: PanelKey['run'],
        yields?: PanelKey['yields']
      ): PanelKey => ({ keys: getKeys(id), when, run, yields })

      const table: PanelKey[] = [
        bound('editor-search', builtin('editor'), () => {
          const id = targetOf('editor')
          if (!isInstanceShown(id)) void handlePanelToggle(id, true)
          editorHandles.whenReady(id, (h) => h.toggleSearch())
        }),
        bound('browser-element-picker', browserShown, () => browser()?.pickElement()),
        bound('browser-focus-url', browserShown, () => browser()?.focusUrlBar()),
        bound('panel-git-diff', builtin('diff'), () => toggleGitTab('changes')),
        bound(
          'search',
          () => true,
          () => useDialogStore.getState().openSearch({ fileContext: buildTaskFileContext() })
        ),
        bound('panel-editor', builtin('editor'), () => togglePanelKind('editor')),
        bound('panel-git', builtin('diff'), () => toggleGitTab('general')),
        bound('browser-new-tab', browserShown, () => {
          const handle = browser()
          handle?.newTab()
          requestAnimationFrame(() => handle?.focusUrlBar())
        }),
        bound('panel-terminal', builtin('terminal'), () => togglePanelKind('terminal')),
        bound('panel-processes', builtin('processes'), () => togglePanelKind('processes')),
        bound('panel-artifacts', builtin('artifacts'), () => togglePanelKind('artifacts')),
        // The target artifacts panel's file tree (the focused one). Off screen, the
        // panel comes up with its tree closed: the key asks for the file, not the tree.
        bound('artifacts-toggle-sidebar', builtin('artifacts'), () => {
          const id = targetOf('artifacts')
          if (isInstanceOnScreenNow(id)) {
            artifactsHandles.get(id)?.toggleSidebar()
            return
          }
          bringUpInstance(id)
          artifactsHandles.whenReady(id, (handle) => handle.setSidebarVisible(false))
        }),
        bound('panel-tests', builtin('tests'), () => togglePanelKind('tests')),
        bound('panel-browser', builtin('browser'), () => togglePanelKind('browser'), 'rich'),
        bound('panel-settings', builtin('settings'), () => togglePanelKind('settings'), 'editor'),
        bound(
          'task-computer',
          () => true,
          () => setComputerMenuOpen((open) => !open),
          'editor'
        ),
        ...enabledWebPanels.map(
          (wp): PanelKey => ({
            keys: webPanelShortcutKeys(wp.shortcut),
            when: () => true,
            run: () => togglePanelKind(wp.id),
            yields: 'editor'
          })
        )
      ]

      const target = e.target instanceof Element ? e.target : null
      const inEditor = !!target?.closest('.cm-editor')
      const inRichText = !!target?.closest('[contenteditable="true"]')
      for (const entry of table) {
        if (!matchesShortcut(e, entry.keys)) continue
        if (entry.yields && inEditor) continue
        if (entry.yields === 'rich' && inRichText) continue
        if (!entry.when()) continue
        e.preventDefault()
        entry.run()
        return
      }
    })
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [
    panelKeysOn,
    enabledWebPanels,
    isBuiltinEnabled,
    buildTaskFileContext,
    handlePanelToggle,
    targetOf,
    isInstanceShown,
    isInstanceOnScreenNow,
    bringUpInstance,
    togglePanelKind,
    toggleGitTab,
    browserHandles,
    editorHandles,
    artifactsHandles
  ])

  const handleCreateSubTask = async (title: string): Promise<void> => {
    if (!task || !title.trim()) return
    await createSubTask({
      projectId: task.project_id,
      title: title.trim(),
      status: getDefaultStatus(project?.columns_config)
    })
  }

  // Debounced persistence of web-panel URLs, editor open-files, and active artifact id
  const {
    webPanelUrlsRef,
    handleActiveArtifactIdChange,
    handleArtifactsSidebarChange,
    handleWebPanelUrlChange,
    handleEditorStateChange,
    handleWebPanelFaviconChange
  } = usePersistenceSaves(task)

  // Stable: `applyTemplate` and the git panel's `onTaskUpdated` hold it.
  const handleTaskUpdate = useStableCallback((updated: Task): void => {
    setTitleValue(updated.title)
    description.adopt(updated)
    onTaskUpdated(updated)
  })

  /** Keep: a real task named "Untitled task", its title open for renaming. */
  const keepTemporaryTask = useStableCallback(async (): Promise<void> => {
    if (!task) return
    const converted = await onConvertTask?.(task)
    if (converted) {
      handleTaskUpdate(converted)
      setEditingTitle(true)
    }
  })

  // Naming a temporary task keeps it: the first keystroke in its title makes it a
  // real task titled with what was typed so far. The rest of the typing is an
  // ordinary rename, saved on Enter / blur once the keep has landed (so the keep's
  // title can't overwrite the final one).
  const keepingRef = useRef<Promise<void> | null>(null)
  const keepByNaming = useStableCallback((title: string): void => {
    if (!task?.is_temporary || keepingRef.current) return
    keepingRef.current = (async () => {
      const converted = await onConvertTask?.(task, title)
      if (converted) {
        // Not handleTaskUpdate: that resets the title field mid-typing.
        description.adopt(converted)
        onTaskUpdated(converted)
      }
    })().finally(() => {
      keepingRef.current = null
    })
  })
  const saveTitleAfterKeep = useStableCallback(async (): Promise<void> => {
    await keepingRef.current
    await handleTitleSave()
  })
  const titleKeyDown = useStableCallback(async (e: React.KeyboardEvent): Promise<void> => {
    if (e.key === 'Enter') await keepingRef.current
    await handleTitleKeyDown(e)
  })

  const applyTemplate = useCallback(
    async (template: TaskTemplate) => {
      if (!task) return
      const updates: UpdateTaskInput = { id: task.id }
      if (template.agent_id) updates.agentId = template.agent_id
      if (template.provider_config) updates.providerConfig = template.provider_config
      if (template.panel_visibility) updates.panelVisibility = template.panel_visibility
      if (template.browser_tabs) updates.browserTabs = template.browser_tabs
      if (template.web_panel_urls) updates.webPanelUrls = template.web_panel_urls

      const modeChanged = template.agent_id && template.agent_id !== task.agent_id
      if (modeChanged) {
        const mainSessionId = getMainSessionId(task.id)
        resetTaskState(mainSessionId)
        await trpcClient.pty.kill.mutate({ sessionId: mainSessionId })
        markSkipCache(mainSessionId)
      }

      const updated = await updateTaskAsync(updates)
      handleTaskUpdate(updated)

      if (template.panel_visibility) replaceVisibilityLocally(template.panel_visibility)
      if (template.browser_tabs) setBrowserTabs(template.browser_tabs)
      if (template.web_panel_urls) webPanelUrlsRef.current = { ...template.web_panel_urls }
    },
    [
      task,
      getMainSessionId,
      resetTaskState,
      trpcClient,
      updateTaskAsync,
      handleTaskUpdate,
      replaceVisibilityLocally,
      webPanelUrlsRef
    ]
  )

  // Wrapper for GitPanel that calls API and notifies parent
  const updateTaskAndNotify = async (data: {
    id: string
    worktreePath?: string | null
    worktreeParentBranch?: string | null
    baseDir?: string | null
    browserUrl?: string | null
    status?: Task['status']
  }): Promise<Task> => {
    // The task's computer judges a new folder before anything is written (B3): a
    // refused folder throws here. An accepted one moves the running agent there —
    // not now: once its work ended (useMainAgentFolderMove; a chat moves itself).
    // The pane remounts on its own (its key carries the folder).
    const updated = await updateTaskAsync(data)
    handleTaskUpdate(updated)
    return updated
  }

  // Open a URL in the target browser panel (used by auto-open, the toast, links)
  const openDevServerInBrowser = useStableCallback(
    (url: string, tabId?: string, isolated?: boolean) => {
      const target = targetOf('browser')
      handlePanelToggle(target, true)
      const id = tabId ?? `tab-${safeRandomUUID().slice(0, 8)}`
      const newTab = {
        id,
        url,
        title: url === 'about:blank' ? 'New Tab' : url,
        ...(isolated ? { isolated: true } : {})
      }
      // A primary browser that was closed starts over with just this tab.
      const replace = target === PRIMARY_INSTANCE_IDS.browser && !browserOpenRef.current
      addBrowserTab(target, newTab, { replace })
    }
  )

  useEffect(() => {
    // Auto-open is the tab's: a page hosted outside it opens no browser.
    devServerAutoOpenCallbackRef.current = embedded ? null : openDevServerInBrowser
  }, [embedded, openDevServerInBrowser, devServerAutoOpenCallbackRef])

  // ⌘-clicked markdown links in the description: in-app browser / external.
  const handleDescriptionOpenLink = useStableCallback((href: string, target: LinkOpenTarget) => {
    if (target === 'in-app-browser') openDevServerInBrowser(href)
    else void trpcClient.app.shell.openExternal.mutate({ url: href })
  })

  // A URL the HUB sends (slay browser new / --panel visible / auto-open) is loaded on
  // THIS device, by the same rule as a relayed navigation: web pages only — no local
  // file, no address on this computer or its private network — except for an agent on
  // this very machine through this device's own local hub (main's behaviour). Anyone
  // else gets an ISOLATED tab (its own empty browser, never the user's): it opens blank,
  // then the URL loads as an untrusted host load, name resolved first
  // (`planHubSuppliedUrl`).
  const callerIsTrustedLocal = (origin: 'hub-machine' | 'elsewhere' | undefined): boolean =>
    origin === 'hub-machine' &&
    hubs.some((h) => h.id === (hubId ?? defaultHubId) && h.kind === 'local')
  const planHubUrl = (
    url: string | null | undefined,
    origin: 'hub-machine' | 'elsewhere' | undefined
  ): { url: string; untrusted: boolean } | null =>
    planHubSuppliedUrl(url, {
      hubIsLocal: hubs.some((h) => h.id === (hubId ?? defaultHubId) && h.kind === 'local'),
      origin
    })

  // CLI: open browser panel when requested by main process (slay tasks browser --panel=visible)
  const handleBrowserEnsurePanelOpen = useStableCallback(
    ({
      taskId,
      url: rawUrl,
      tabId,
      origin,
      isolated
    }: {
      taskId: string
      url?: string | null
      tabId?: string | null
      origin?: 'hub-machine' | 'elsewhere'
      isolated?: boolean
    }) => {
      if (!task || taskId !== task.id) return
      const load = planHubUrl(rawUrl, origin)
      if (tabId) {
        // CLI targeted an existing tab — open the panel showing it and switch to it.
        // The navigate route will load `url` into the targeted tab's webContents.
        // Anyone but the user's own local agent may only bring up an isolated tab.
        const known = browserTabsRef.current.tabs.some((t) => t.id === tabId)
        const panel = known
          ? (browserInstanceOfTab(browserTabsRef.current, tabId) ?? PRIMARY_INSTANCE_IDS.browser!)
          : targetOf('browser')
        handlePanelToggle(panel, true)
        const tabs = browserTabsForInstance(
          browserTabsRef.current,
          panel,
          panel === PRIMARY_INSTANCE_IDS.browser
        )
        const target = tabs.tabs.find((t) => t.id === tabId)
        if (
          target &&
          (target.isolated || callerIsTrustedLocal(origin)) &&
          tabs.activeTabId !== tabId
        ) {
          void handleBrowserTabsChange(panel, { ...tabs, activeTabId: tabId })
        }
      } else if (load?.untrusted || isolated) {
        // Anyone but the user's own local agent works in a NEW isolated tab (the hub
        // asks for one when such a caller has none; an untrusted URL always gets one).
        const newTabId = `tab-${safeRandomUUID().slice(0, 8)}`
        if (load?.untrusted) queueUntrustedLoad(task.id, newTabId, load.url)
        openDevServerInBrowser('about:blank', newTabId, true)
      } else if (load) {
        openDevServerInBrowser(load.url)
      } else {
        handlePanelToggle(targetOf('browser'), true)
      }
    }
  )
  useSubscription(
    trpc.menu.onBrowserEnsurePanelOpen.subscriptionOptions(undefined, {
      enabled: !!task && !embedded,
      onData: handleBrowserEnsurePanelOpen
    })
  )

  // CLI: create a new browser tab with a server-supplied tabId (slay tasks browser new)
  const handleBrowserCreateTab = useStableCallback(
    ({
      taskId,
      tabId,
      url,
      background,
      origin,
      isolated
    }: {
      taskId: string
      tabId: string
      url?: string | null
      background?: boolean
      origin?: 'hub-machine' | 'elsewhere'
      isolated?: boolean
    }) => {
      if (!task || taskId !== task.id) return
      // The new tab opens in the target browser panel (focused last, else the primary).
      const panel = targetOf('browser')
      handlePanelToggle(panel, true)
      const load = planHubUrl(url, origin)
      const tabUrl = load && !load.untrusted ? load.url : 'about:blank'
      // Anyone but the user's own local agent gets an isolated tab, whatever the hub says.
      const newTab = {
        id: tabId,
        url: tabUrl,
        title: tabUrl === 'about:blank' ? 'New Tab' : tabUrl,
        ...(isolated || !callerIsTrustedLocal(origin) ? { isolated: true } : {})
      }
      // Tab ids are unique per task, whichever panel shows them.
      if (browserTabsRef.current.tabs.some((t) => t.id === tabId)) return
      if (load?.untrusted) queueUntrustedLoad(task.id, tabId, load.url)
      addBrowserTab(panel, newTab, { background })
    }
  )
  useSubscription(
    trpc.menu.onBrowserCreateTab.subscriptionOptions(undefined, {
      enabled: !!task && !embedded,
      onData: handleBrowserCreateTab
    })
  )

  /**
   * A layout change made outside this view (`slay panels layout …`, docs/plans/
   * panel-model.md step 13). The new layout arrives with the task row; here the
   * panels it removed let go of their state, like a close in this view. An agent's
   * change offers Undo first: the removed panels are released only once the toast
   * goes without it, so Undo brings them back whole.
   */
  const hubHasTaskLayout = useHubHasTaskLayout()
  const handleLayoutChanged = useStableCallback((ev: TaskLayoutChangedEvent) => {
    if (!task || ev.taskId !== task.id || isSecondaryWindow) return
    let settled = false
    const release = (): void => {
      if (settled) return
      settled = true
      for (const inst of ev.removed) releaseInstance(inst)
    }
    if (ev.origin !== 'agent') {
      release()
      return
    }
    toast('Agent changed the layout', {
      id: `layout-changed:${ev.taskId}:${ev.rev}`,
      duration: 10_000,
      action: {
        label: 'Undo',
        onClick: () => {
          if (settled) return
          if (taskLayout.restoreLayout(ev.before, ev.rev)) settled = true
          else {
            release()
            toast("The layout changed again, so this change can't be undone")
          }
        }
      },
      onDismiss: release,
      onAutoClose: release
    })
  })
  useSubscription(
    trpc.task.onLayoutChanged.subscriptionOptions(undefined, {
      enabled: !!task && hubHasTaskLayout && !embedded,
      onData: handleLayoutChanged
    })
  )

  // Events for this task that arrived before this page mounted (a hidden tab
  // still waiting for its idle hydration, or a tab opened a beat ago) were held
  // for it by TaskPaneEventCatcher: run them through the same handlers now, then
  // mark the page live so the catcher stops holding on its behalf.
  // Events sent from inside this window (a view showing this task's agent: a file, an
  // artifact or a link its chat opens) come straight in while the page is live. A page
  // hosted outside its tab takes none of them: they are its tab's.
  const runTaskPaneEvent = useStableCallback((ev: TaskPaneEvent): void => {
    if (ev.kind === 'browser-ensure-panel-open') handleBrowserEnsurePanelOpen(ev.payload)
    else if (ev.kind === 'browser-create-tab') handleBrowserCreateTab(ev.payload)
    else if (ev.kind === 'open-artifact') handleOpenArtifact(ev.payload)
    else if (ev.kind === 'layout-changed') handleLayoutChanged(ev.payload)
    else if (ev.kind === 'open-file') handleQuickOpenFile(ev.payload.filePath, ev.payload.options)
    else if (ev.kind === 'open-url') openDevServerInBrowser(ev.payload.url)
    else if (ev.kind === 'open-panel') showPanel(ev.payload.panelId)
    else if (ev.kind === 'focus-process') focusProcess(ev.payload.processId)
  })
  const liveTaskId = task?.id
  useEffect(() => {
    if (!liveTaskId || embedded) return
    for (const ev of takeTaskPaneEvents(liveTaskId, [
      'browser-ensure-panel-open',
      'browser-create-tab',
      'open-artifact',
      'layout-changed',
      'open-file',
      'open-url',
      'open-panel',
      'focus-process'
    ]))
      runTaskPaneEvent(ev)
    const unreceive = receiveTaskPaneEvents(liveTaskId, runTaskPaneEvent)
    const unmark = markTaskPaneLive(liveTaskId)
    return () => {
      unreceive()
      unmark()
    }
  }, [liveTaskId, embedded, runTaskPaneEvent])

  // Hosted outside its tab: what its chat opens opens in the task's tab (opened first).
  const openInTaskTab = useStableCallback((event: TaskPaneEvent): void => {
    onNavigateToTask?.(event.payload.taskId)
    sendTaskPaneEvent(event)
  })
  const embedOpenUrl = useStableCallback((url: string): void =>
    openInTaskTab({ kind: 'open-url', payload: { taskId, url } })
  )
  const embedOpenFile = useStableCallback((filePath: string, options?: OpenFileOptions): void =>
    openInTaskTab({ kind: 'open-file', payload: { taskId, filePath, options } })
  )
  const embedOpenArtifact = useStableCallback((artifactRef: string): void => {
    const artifactId =
      resolveIdRef(
        artifactRef,
        artifacts.map((a) => a.id)
      ) ?? artifactRef
    openInTaskTab({ kind: 'open-artifact', payload: { taskId, artifactId } })
  })

  const handleTagsChange = (newTagIds: string[]): void => {
    setTaskTagIds(newTagIds)
  }
  const handleTagCreated = (tag: Tag): void => {
    setTags((prev) => [...prev, tag])
    window.dispatchEvent(new CustomEvent('slayzone:tag-created', { detail: tag }))
  }

  const isArchived = !!task?.archived_at

  const handleUnarchive = async (): Promise<void> => {
    if (!task) return
    const [restored] = await unarchiveTasks([task.id], { client: trpcClient })
    if (restored) handleTaskUpdate(restored)
  }

  const handleArchive = async (): Promise<void> => {
    if (!task) return
    if (onArchiveTask) {
      await onArchiveTask(task.id)
    } else {
      await archiveTasks([task.id], { client: trpcClient })
    }
    handleTaskUpdate({ ...task, archived_at: new Date().toISOString() })
    setArchiveDialogOpen(false)
  }

  const handleDeleteConfirm = (): void => {
    setDeleteDialogOpen(false)
  }

  // Cmd+K "Current task" section — the same handlers the page's own controls run.
  const palettePanels: PalettePanel[] = []
  const addPalettePanel = (id: string, label: string, shortcutId?: string, open?: boolean) => {
    palettePanels.push({ id, label, shortcutId, open: open ?? isInstanceShown(id) })
  }
  if (isBuiltinEnabled('terminal', 'task'))
    addPalettePanel('terminal', 'Terminal', 'panel-terminal')
  if (isBuiltinEnabled('browser', 'task')) addPalettePanel('browser', 'Browser', 'panel-browser')
  if (isBuiltinEnabled('editor', 'task')) addPalettePanel('editor', 'Editor', 'panel-editor')
  if (isBuiltinEnabled('diff', 'task')) {
    addPalettePanel('git', 'Git', 'panel-git', isInstanceShown('diff'))
    addPalettePanel('git-diff', 'Git diff', 'panel-git-diff', isInstanceShown('diff'))
  }
  if (isBuiltinEnabled('processes', 'task'))
    addPalettePanel('processes', 'Processes', 'panel-processes')
  if (isBuiltinEnabled('tests', 'task'))
    addPalettePanel('tests', 'Tests', 'panel-tests', !!panelVisibility.tests)
  if (isBuiltinEnabled('artifacts', 'task'))
    addPalettePanel('artifacts', 'Artifacts', 'panel-artifacts')
  if (isBuiltinEnabled('settings', 'task'))
    addPalettePanel('settings', 'Settings', 'panel-settings')
  for (const wp of enabledWebPanels) addPalettePanel(wp.id, wp.name)

  useTaskPaletteCommands({
    enabled: !!shortcutActive,
    task,
    columnsConfig: project?.columns_config,
    statusOptions,
    tags,
    taskTagIds,
    panels: palettePanels,
    modes,
    hasConversationId: !!task && !!getConversationIdForMode(task),
    hasDescription: !!descriptionValue,
    canRenameInline: !compact && !zenMode && canEdit,
    onTaskUpdated: handleTaskUpdate,
    onTagsChange: handleTagsChange,
    onMoveToProject: (id, mode = 'move') => {
      setMoveMode(mode)
      setMoveTargetId(id)
    },
    onDuplicate: () => setDuplicateDialogOpen(true),
    onRenameInline: () => {
      setEditingTitle(true)
      titleInputRef.current?.focus()
      titleInputRef.current?.select()
    },
    onRename: async (title) => {
      if (!task || title === task.title) return
      handleTaskUpdate(await updateTaskAsync({ id: task.id, title }))
    },
    onArchive: () => setArchiveDialogOpen(true),
    onUnarchive: handleUnarchive,
    onDelete: () => setDeleteDialogOpen(true),
    onCreateSubTask: async (title) => {
      if (!task) return
      await createSubTask({
        projectId: task.project_id,
        title,
        status: getDefaultStatus(project?.columns_config)
      })
    },
    onModeChange: (mode) => handleModeChange(mode as AgentId),
    onRestartAgent: handleRestartTerminal,
    onInjectTitle: handleInjectTitle,
    onInjectDescription: handleInjectDescription,
    onCopyConversationId: handleCopyConversationId,
    onOpenSnooze: openSnooze,
    parentTask,
    templates,
    windowAction: isSecondaryWindow ? 'reattach' : hasOpenSecondary ? null : 'detach',
    browserOpen: isInstanceShown(targetOf('browser')) && isBuiltinEnabled('browser', 'task'),
    onConvertToTask: keepTemporaryTask,
    onApplyTemplate: applyTemplate,
    onNavigateToTask: (id) => onNavigateToTask?.(id),
    onCloseTask: () => onCloseTab(taskId),
    onToggleWindow: () => {
      if (isSecondaryWindow) void trpcClient.app.window.close.mutate()
      else void trpcClient.app.taskWindows.open.mutate({ taskId })
    },
    onStopAgent: handleStopAgent,
    // Absent on a hub without 'agent-pause' (no `pty.pauseTask`): no Pause agent command.
    onPauseAgent: pauseAgent ? () => pauseAgent(taskId) : undefined,
    onResetTerminal: handleResetTerminal,
    onReattachTerminal: handleReattachTerminal,
    onCopyHistory: handleCopyHistory,
    onEditFlags: () => {
      // The flags dialog lives in the primary agent panel's header.
      if (!isInstanceShown('terminal')) handlePanelToggle('terminal', true)
      setFlagsPopoverOpen(true)
    },
    onResetFlags: handleSetDefaultFlags,
    onDoctor: handleDoctor,
    onEditDescription: () => setDescriptionFullscreen(true),
    onNewArtifact: createArtifactInPanel,
    onOpenExternal: (url) => void trpcClient.app.shell.openExternal.mutate({ url }),
    onNewBrowserTab: () => {
      const handle = browserHandles.get(targetOf('browser'))
      handle?.newTab()
      requestAnimationFrame(() => handle?.focusUrlBar())
    },
    onBrowserScreenshot: handleScreenshotTrigger,
    onTogglePanel: (panelId) => {
      if (panelId === 'git') toggleGitTab('general')
      else if (panelId === 'git-diff') toggleGitTab('changes')
      else togglePanelKind(panelId)
    }
  })

  // Shown by Slay Mode (its header holds the task's actions, below).
  const inSlayMode = useInSlayMode()
  // The ⋮ menu's task actions: the list the task's right-click menu offers.
  const taskActions = useTaskPageActions({
    task,
    readOnly: !canEdit,
    columns: project?.columns_config,
    tags,
    taskTagIds,
    onTagsChange: handleTagsChange,
    onTagCreated: handleTagCreated,
    onTaskUpdated: handleTaskUpdate,
    onMoveToProject: (id, mode) => {
      setMoveMode(mode)
      setMoveTargetId(id)
    },
    onDuplicate: () => setDuplicateDialogOpen(true),
    onOpenSnooze: openSnooze,
    onArchive: () => setArchiveDialogOpen(true),
    onUnarchive: () => void handleUnarchive(),
    onDelete: () => setDeleteDialogOpen(true),
    onSetPinned: onSetTaskPinned,
    // B, below: Slay Mode's, or the unfocused keys' while this page owns the task keys.
    preloadBlocked: !!task && canEdit && !embedded && (inSlayMode || shortcutActive)
  })
  // Snooze from Slay Mode's header (H): the dialog's outcome, for Slay Mode's history —
  // what it changed, or null once it closed without a snooze.
  const snoozeOutcome = useRef<{
    resolve: (change: TaskChange | null) => void
    /** A snooze was picked: the dialog closing is not a cancel. */
    chosen: boolean
  } | null>(null)
  const settleSnooze = (change: TaskChange | null): void => {
    const outcome = snoozeOutcome.current
    snoozeOutcome.current = null
    outcome?.resolve(change)
  }
  const snoozeForSlayMode = (): Promise<TaskChange | null> =>
    new Promise((resolve) => {
      settleSnooze(null)
      snoozeOutcome.current = { resolve, chosen: false }
      setSnoozeDialogOpen(true)
    })
  /** A snooze written from the dialog: Slay Mode hears what it changed. */
  // `from`: the task as it was before the write. With what the hub changed along with it
  // (unsnoozing wakes the task: unread), so undo restores that too.
  const snoozed = (kind: 'snooze' | 'unsnooze', from: Task, updated: Task | null): void => {
    if (!task || !updated) return settleSnooze(null)
    settleSnooze({
      kind,
      taskId: task.id,
      ...landedPatches(from, { snoozedUntil: updated.snoozed_until }, updated),
      payload: kind === 'snooze' ? { until: updated.snoozed_until } : undefined
    })
  }
  /** The snooze dialog's Snooze (a time) or Unsnooze (null): `snoozeTasks`. */
  const writeSnooze = (until: string | null): void => {
    if (!task) return
    if (snoozeOutcome.current) snoozeOutcome.current.chosen = true
    const from = task
    snoozeTasks([task.id], until, { client: trpcClient }).then(
      ([updated]) => {
        if (updated) handleTaskUpdate(updated)
        snoozed(until === null ? 'unsnooze' : 'snooze', from, updated ?? null)
      },
      () => {
        toast.error(until === null ? "Couldn't unsnooze the task" : "Couldn't snooze the task")
        settleSnooze(null)
      }
    )
  }

  // Back to Todo and Snooze: while the task needs you ("not now"), Back to Todo for a
  // started task (`todoTarget`). Opening the task already cleared its unread mark.
  const inNeedsYou = useTaskInNeedsYou(task, project?.columns_config, taskTagIds)
  const showNotNow = !!task && inNeedsYou && canEdit && !embedded
  const todoTarget = showNotNow ? taskActions.todoTarget : null
  // Shown by Slay Mode: its header holds Back to Todo and Snooze (A, H), not this page —
  // Back to Todo for any started task you may edit, Snooze for any task you may edit, the
  // queue's tasks waiting on a question too. In a tab, the page that owns the task keys
  // offers the same to the unfocused keys (⇧Esc).
  useSlayModePageAction(
    'back-to-todo',
    !!task && canEdit && !embedded && taskActions.todoTarget ? taskActions.backToTodo : null,
    shortcutActive
  )
  const slayModeEditable = !!task && canEdit && !embedded
  useSlayModePageAction('snooze', slayModeEditable ? snoozeForSlayMode : null, shortcutActive)
  // Blocked (B) opens the Blocked dialog: what the task is blocked on (tasks, a note,
  // when to look again); blocking also reads it, so the task stops waiting.
  useSlayModePageAction('block', slayModeEditable ? taskActions.openBlocked : null, shortcutActive)
  useSlayModePageAction(
    'done',
    slayModeEditable && !isCompletedStatus(task.status, project?.columns_config)
      ? taskActions.markDone
      : null,
    shortcutActive
  )
  // The task's fields (P X C # U, Slay Mode's ⋯ menu): each its dialog. Slay Mode only.
  const fieldEdits = useTaskFieldEdits({
    task,
    active: inSlayMode && slayModeEditable,
    statusOptions,
    estimateScale: parseEstimateScale(project?.estimate_scale),
    tags,
    taskTagIds,
    onTagCreated: handleTagCreated,
    editField: taskActions.editField
  })
  const fieldRun = (f: TaskEditField) => (slayModeEditable ? (fieldEdits.runs[f] ?? null) : null)
  useSlayModePageAction('priority', fieldRun('priority'), false)
  useSlayModePageAction('size', fieldRun('size'), false)
  useSlayModePageAction('status', fieldRun('status'), false)
  useSlayModePageAction('tags', fieldRun('tags'), false)
  useSlayModePageAction('due', fieldRun('due'), false)
  // Slay Mode's spotlight (S): the agent alone at a reading width, with the panels'
  // padding (`#task-panels`, p-4 when not compact); anything beside it, full width.
  useSlayModePageWidth(
    onlyAgentOnScreen(taskLayout.layout)
      ? SLAY_MODE_READING_WIDTH + (compact ? 0 : PANELS_PADDING_X)
      : null
  )

  if (!task) {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="text-center">
          <p className="text-muted-foreground">Task not found</p>
          <Button variant="link" onClick={onBack}>
            Go back
          </Button>
        </div>
      </div>
    )
  }

  const visiblePanelCount = Object.keys(taskLayout.layout.instances).filter((id) =>
    isInstanceVisible(taskLayout.layout, id)
  ).length
  const hasVisiblePanels = visiblePanelCount > 0
  const multipleVisiblePanels = visiblePanelCount > 1
  const isTaskCompleted = isCompletedStatus(task.status, project?.columns_config)

  const mainTerminal = mainTerminalProps(task, project, modes)

  // ── Title row (docs/plans/panel-model.md step 9): group toggles, then the ⋮ task menu ──
  const canAddPanels = taskLayout.supportsInstances && canEdit
  // A chat's artifact cards: the card, and a panel of one artifact in a new column.
  const chatArtifactHost = {
    Card: getTaskPanels().ChatArtifactCard,
    ...(canAddPanels
      ? { openInNewPanel: (artifactId: string) => addPanel('artifact', undefined, { artifactId }) }
      : {})
  }
  // What may be added: the task menu's Add panel, and each panel's Split beside / New tab.
  const newPanelChoiceList =
    canAddPanels && task
      ? newPanelChoices(
          enabledWebPanels,
          (id) => isBuiltinEnabled(id, 'task') && !(task.is_temporary && id === 'settings'),
          artifacts
        )
      : []
  // Detach to its own window / Reattach: the last item of the ⋮ task menu. Hidden in the
  // primary window while a secondary one has the task.
  const taskWindowAction: WindowAction | undefined =
    task && (isSecondaryWindow || !hasOpenSecondary)
      ? {
          label: isSecondaryWindow ? 'Reattach to main window' : 'Detach to new window',
          icon: SquareArrowOutUpRight,
          onSelect: () => {
            if (isSecondaryWindow) void trpcClient.app.window.close.mutate()
            else void trpcClient.app.taskWindows.open.mutate({ taskId: task.id })
          }
        }
      : undefined
  const headerAlign = taskHeaderPanelAlign === 'left' ? 'start' : 'end'
  // The title row's PR chip, "on" while the Pull request panel is on screen.
  const { TaskPrChip } = getTaskPanels()
  const prPanelId = prPanelOf(taskLayout.layout)
  const prPanelOnScreen = prPanelId !== null && isInstanceOnScreen(taskLayout.layout, prPanelId)
  const headerGroups = layoutGroups(taskLayout.layout, {
    webPanels: enabledWebPanels,
    artifacts,
    isTabListed: (inst) => {
      // A web page needs no configured web panel: it is its own.
      if (isWebPageInstance(inst)) return true
      if (inst.kind === 'web') {
        const webId = typeof inst.settings.panelId === 'string' ? inst.settings.panelId : inst.id
        return enabledWebPanels.some((wp) => wp.id === webId)
      }
      const enableId = panelEnableId(inst.kind)
      if (!enableId || !isBuiltinEnabled(enableId, 'task')) return false
      return !(task.is_temporary && TASK_FIELD_KINDS.has(inst.kind))
    },
    // PERMANENT: Agent (terminal) toggle MUST NEVER appear in secondary window. User explicit.
    excludesGroup: (inst) =>
      isSecondaryWindow && (!isRenderableKind(inst.kind) || !PANEL_KINDS[inst.kind].secondaryWindow)
  })
  /** A group's shortcut: the `panel-*` (or web panel) one of a kind's primary panel in it. */
  const groupShortcut = (group: LayoutGroup): string | null => {
    for (const id of group.instanceIds) {
      const inst = taskLayout.layout.instances[id]
      if (!inst || !isPrimaryInstance(inst)) continue
      const shortcut = panelShortcuts.ofInstance(inst)
      if (shortcut) return shortcut
    }
    return null
  }
  const backToTodoButton =
    todoTarget && !inSlayMode ? (
      <BackToTodoButton
        target={todoTarget.label}
        onBackToTodo={() =>
          void taskActions.backToTodo().then((change) => {
            if (change)
              offerTaskChangeUndo(change, `Moved "${task.title}" back to ${todoTarget.label}`)
          })
        }
      />
    ) : null
  // Snooze, beside Back to Todo: the other way to deal with the task for now.
  const snoozeButton =
    showNotNow && !inSlayMode ? <SnoozeButton snooze={task} onOpen={openSnooze} /> : null
  const titleRowPanels = (
    <div className="flex items-center gap-1 min-w-0">
      <GroupToggles
        groups={headerGroups}
        webPanels={enabledWebPanels}
        mode={taskHeaderPanelMode === 'menu' ? 'menu' : 'toggles'}
        align={headerAlign}
        onToggle={(group, active) => handlePanelToggle(group.iconInstance.id, active)}
        shortcutOf={groupShortcut}
        onReorder={(orderedSlotIds, move) => {
          // Classic follows panel_config: its group ids are the legacy panel ids, and
          // the order is the global one Settings → Panels edits too (until the user
          // customizes the Classic layout itself).
          if (isClassicShaped(taskLayout.layout) && !classicCustomized) {
            handlePanelReorder(orderedSlotIds)
            return
          }
          const m = columnMoveOf(taskLayout.layout, headerGroups, move.id, move.overId)
          if (m) taskLayout.moveColumn(m.columnId, m.toIndex)
        }}
        onRename={canEdit ? taskLayout.renameGroup : undefined}
        onClose={
          canEdit
            ? (group) => {
                for (const id of group.instanceIds) requestClosePanelTab(id)
              }
            : undefined
        }
        instanceOf={(id) => taskLayout.layout.instances[id]}
        artifacts={artifacts}
        detailOf={(inst) =>
          panelDetail(inst, {
            webPanels: enabledWebPanels,
            agentLabel: modes.find((m) => m.id === task.agent_id)?.label ?? null,
            browserTabCount: browserTabs.tabs.length,
            artifactCount: artifacts.length
          })
        }
        settingsLabelOf={
          canEdit ? (inst) => panelSettingsLabel(inst, enabledWebPanels, canAddPanels) : undefined
        }
        onOpenSettings={setSettingsInstanceId}
        onRenameTab={canEdit ? renameTab : undefined}
        onCloseTab={canEdit ? requestClosePanelTab : undefined}
        onMoveToOwnGroup={canEdit ? (id) => splitTab(id, 'right') : undefined}
      />
      {headerGroups.length > 0 &&
        (canAddPanels || taskWindowAction || taskLayout.supportsInstances) && (
          <span aria-hidden className="size-1 shrink-0 rounded-full bg-muted-foreground/6 mx-1.5" />
        )}
      <TaskMenu
        newPanel={
          canAddPanels ? (
            <NewPanelSubmenu
              choices={newPanelChoiceList}
              onAdd={(c) => addPanel(c.kind, undefined, c.settings)}
              shortcutOf={(c) =>
                c.kind === 'web'
                  ? panelShortcuts.ofInstance({
                      id: c.key,
                      kind: 'web',
                      settings: c.settings ?? {}
                    })
                  : panelShortcuts.ofKind(choiceShortcutKind(c))
              }
            />
          ) : undefined
        }
        layout={
          taskLayout.supportsInstances ? (
            <LayoutSubmenu
              layouts={layoutDefs}
              current={currentLayoutDef}
              dirty={layoutDirty}
              onSelectLayout={applyLayout}
              onRevert={() => {
                if (currentLayoutDef) applyLayout(currentLayoutDef.id)
              }}
              onSave={saveLayoutOver}
              onSaveAs={() => setSaveLayoutAsOpen(true)}
              onManage={layoutDialogs.openManage}
            />
          ) : undefined
        }
        layoutDirty={taskLayout.supportsInstances && layoutDirty}
        controlledBy={
          task.is_temporary ? undefined : (
            <ControlledBySubmenu taskId={task.id} projectId={task.project_id} />
          )
        }
        windowAction={taskWindowAction}
        taskActions={embedded ? undefined : taskActions.items}
        align={headerAlign}
      />
      {taskActions.dialogs}
      {fieldEdits.dialog}
      {layoutSwitchDialog}
      <SaveLayoutAsDialog
        open={saveLayoutAsOpen}
        defaultName={currentLayoutDef ? `${currentLayoutDef.name} variant` : 'My layout'}
        onOpenChange={setSaveLayoutAsOpen}
        onSave={saveLayoutAs}
      />
    </div>
  )

  // What the panels read from this page (see panels/TaskPageContext). Each section
  // is its own object, so the compiler keeps a section stable while its inputs are:
  // a tab switch changes `isActive`, not what the settings panel shows.
  const taskPage: TaskPageContextValue = {
    task,
    project,
    isActive,
    shortcutActive,
    compact,
    isResizing,
    isPanelDragging,
    canEdit,
    effectiveRepoPath,
    mainAgentCwd,
    openDevServerInBrowser: embedded ? embedOpenUrl : openDevServerInBrowser,
    handleTaskUpdate,
    updateTaskAndNotify,
    getMainSessionId,
    panels: {
      handlePanelToggle,
      containerWidth,
      resolvedWidths,
      panelOrderIdx,
      focusedInstanceOf,
      isInstanceShown,
      instanceState,
      updateInstanceSettings,
      canAddPanels,
      addPanel,
      newPanelChoices: newPanelChoiceList,
      instanceOf: (id: string) => taskLayout.layout.instances[id]
    },
    agent: {
      runsAgentsHere,
      canRunOwnAgents,
      projectRoot,
      chosenFolder,
      projectPathMissing,
      workspaceUnreachable,
      taskPathPending,
      taskPathLocation,
      taskPathUnanswered,
      taskFolderMissing,
      worktreePath,
      baseDir,
      terminalHandles,
      claimedTerminalGroupIds: claimedGroups,
      terminalShortcutOwner,
      terminalKey,
      mainTerminal,
      modes,
      terminalFocusRequestId,
      handleTerminalReady,
      handleTerminalFocusRequestHandled,
      isMainTabActive,
      setIsMainTabActive,
      handleQuickOpenFile: embedded ? embedOpenFile : handleQuickOpenFile,
      handleChatOpenArtifact: embedded ? embedOpenArtifact : handleChatOpenArtifact,
      handleChatOpenTask,
      agentElsewhere: agentPlace.holds
        ? null
        : { label: agentPlace.elsewhere?.label ?? null, take: agentPlace.take },
      session: terminalSession,
      loop,
      loopConfigured,
      loopModeAvailable,
      setLoopDialogOpen,
      handleLoopConfigChange,
      slayNudge,
      handleModeChange,
      setPanelProvider,
      setPanelMain,
      terminalRows,
      panelSessionEpochs,
      resetPanelConversation: (tabId, mode) => openPanelConversation(tabId, mode),
      resumePanelConversation: (tabId, current, id, mode) =>
        openPanelConversation(tabId, current, { id, mode }),
      closePanelTab: requestClosePanelTab,
      flagsPopoverOpen,
      setFlagsPopoverOpen,
      flagsInputValue,
      setFlagsInputValue,
      handleFlagsSave,
      saveProviderFlags,
      getProviderFlagsForMode,
      handleSetDefaultFlags,
      handleInjectTitle,
      handleInjectDescription,
      handleCopyHistory,
      handleCopyConversationId,
      handleDoctor,
      projectFolderPickerOpen,
      setProjectFolderPickerOpen
    },
    browser: {
      browserHandles,
      browserTabsFor,
      handleBrowserTabsChange,
      handleInsertElementSnippet,
      handleScreenshot
    },
    editor: { editorHandles, handleEditorStateChange },
    artifacts: {
      artifactsHandles,
      handleActiveArtifactIdChange,
      handleArtifactsSidebarChange,
      sharingEnabled: sharing.enabled,
      sharingArtifact,
      setSharingArtifact,
      openArtifactInOwnPanel
    },
    web: { enabledWebPanels, handleWebPanelUrlChange, handleWebPanelFaviconChange },
    git: {
      gitHandles,
      gitViewPathFor,
      resolvedGitViewPath,
      completedStatus,
      gitDefaultTab,
      handleGitTabChange,
      viewableRepos,
      handleRepoChange
    },
    settings: {
      tags,
      setTags,
      taskTagIds,
      handleTagsChange,
      taskPath,
      taskPathLocation,
      taskFolderLabel,
      baseDir,
      isArchived,
      handleUnarchive,
      setArchiveDialogOpen,
      setDeleteDialogOpen,
      openSnooze,
      settingsCardsGridRef,
      settingsCols,
      descFullHeight,
      descriptionOpen,
      setDescriptionOpen,
      descriptionExpanded,
      setDescriptionExpanded,
      subTasksOpen,
      setSubTasksOpen,
      artifactsOpen,
      setArtifactsOpen,
      detailsOpen,
      setDetailsOpen,
      setDescriptionFullscreen,
      descriptionValue,
      changeDescription: description.change,
      saveDescription: description.save,
      handleUploadImages,
      handleDescriptionOpenLink,
      notes: {
        fontFamily: notesFontFamily,
        checkedHighlight: notesCheckedHighlight,
        showToolbar: notesShowToolbar,
        spellcheck: notesSpellcheck,
        themeColors: notesThemeColors
      },
      statusOptions,
      subTasks,
      handleSubTaskDragEnd,
      handleUpdateSubTask,
      handleDeleteSubTask,
      createSubTask: handleCreateSubTask,
      onNavigateToTask,
      artifacts,
      selectArtifactInPanel,
      createArtifactInPanel
    },
    processes: { processesCwdUnavailable }
  }

  // What the layout engine (TaskLayoutView, its strips, PanelFrame) reads from this
  // page (see layout/LayoutHostContext): the same state, in sections like `taskPage`.
  const layoutHost: LayoutHost<PanelKind> = {
    isActive,
    shortcutActive,
    canEdit,
    panels: {
      ownership,
      focusedPanel,
      multipleVisiblePanels,
      resolvedWidths,
      panelOrderIdx,
      canAddPanels,
      addPanel,
      updateInstanceSettings
    },
    tabNames: { webPanels: enabledWebPanels, artifacts, terminalTabs: terminalRows },
    registry: TASK_PANEL_REGISTRY
  }

  return (
    <div
      id="task-detail"
      ref={taskRootRef}
      className={cn('h-full flex flex-col', compact && 'p-0')}
    >
      {compact && !embedded && (
        <div className="shrink-0 flex items-center gap-1.5 px-2 h-10 bg-surface-1 border-b border-border min-w-0">
          {!task.is_temporary &&
            (() => {
              const statusStyle = getColumnStatusStyle(task.status, project?.columns_config)
              if (!statusStyle) return null
              const StatusIcon = statusStyle.icon
              return (
                <Popover open={statusPopoverOpen} onOpenChange={setStatusPopoverOpen}>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      className="shrink-0 cursor-pointer transition-opacity hover:opacity-70"
                    >
                      <StatusIcon className={cn('size-4', statusStyle.iconClass)} strokeWidth={3} />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent className="w-44 p-1" align="start">
                    {statusOptions.map((opt) => {
                      const optStyle = getColumnStatusStyle(opt.value, project?.columns_config)
                      const OptIcon = optStyle?.icon ?? Circle
                      const isCurrent = opt.value === task.status
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          className={cn(
                            'flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm cursor-pointer hover:bg-accent',
                            isCurrent && 'bg-accent font-medium'
                          )}
                          onClick={async () => {
                            setStatusPopoverOpen(false)
                            const gate = await confirmTaskCompletion([
                              {
                                taskId: task.id,
                                status: opt.value,
                                title: task.title,
                                pinned: task.pinned,
                                pinOrder: task.pin_order,
                                columns: project?.columns_config,
                                client: trpcClient,
                                linkable: isLinkable(task)
                              }
                            ])
                            if (!gate.proceed) return
                            const updated = await updateTaskAsync({
                              id: task.id,
                              status: opt.value
                            })
                            handleTaskUpdate(updated)
                            void gate.afterComplete()
                          }}
                        >
                          <OptIcon className={cn('size-4', optStyle?.iconClass)} />
                          {opt.label}
                        </button>
                      )
                    })}
                  </PopoverContent>
                </Popover>
              )
            })()}
          {/* Double-click to rename, mirroring the tab bar. Explode mode sets
              `hideTabs`, so this compact header is the ONLY place the title is
              shown — without this a task cannot be renamed there. Double-click
              rather than the full header's single-click: this strip is small and
              clicking it is how you focus the cell. */}
          {editingTitle && !task.is_temporary ? (
            <input
              ref={titleInputRef}
              value={titleValue}
              onChange={(e) => setTitleValue(e.target.value)}
              onBlur={handleTitleSave}
              onKeyDown={handleTitleKeyDown}
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              className="text-xs font-medium flex-1 min-w-0 bg-transparent border-none outline-none ring-1 ring-ring rounded px-1"
              aria-label="Task title"
              data-testid="compact-title-input"
            />
          ) : (
            <span
              className={cn(
                'text-xs font-medium truncate flex-1',
                !task.is_temporary && 'cursor-text'
              )}
              onDoubleClick={
                task.is_temporary || !canEdit
                  ? undefined
                  : (e) => {
                      e.stopPropagation()
                      setEditingTitle(true)
                    }
              }
              title={task.is_temporary || !canEdit ? undefined : 'Double-click to rename'}
              data-testid="compact-title"
            >
              {task.title}
            </span>
          )}
          {!task.is_temporary && (
            <Popover open={priorityPopoverOpen} onOpenChange={setPriorityPopoverOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="shrink-0 inline-flex items-center rounded-full bg-muted/50 px-1.5 py-0.5 cursor-pointer transition-colors hover:bg-muted"
                >
                  <PriorityIcon priority={task.priority} className="size-3.5" />
                </button>
              </PopoverTrigger>
              <PopoverContent className="w-[140px] p-1" align="end">
                {priorityOptions.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className={cn(
                      'flex w-full items-center gap-2 rounded px-2 py-1 text-xs cursor-pointer hover:bg-accent',
                      opt.value === task.priority && 'bg-accent font-medium'
                    )}
                    onClick={async () => {
                      const updated = await updateTaskAsync({
                        id: task.id,
                        priority: opt.value
                      })
                      handleTaskUpdate(updated)
                      setPriorityPopoverOpen(false)
                    }}
                  >
                    <PriorityIcon priority={opt.value} className="size-3.5" />
                    {opt.label}
                  </button>
                ))}
              </PopoverContent>
            </Popover>
          )}
          <span className="shrink-0 inline-flex items-center rounded-full bg-muted/50 px-2 py-0.5 text-[10px] text-muted-foreground">
            {task.agent_id}
          </span>
          <PtyStateDot sessionId={getMainSessionId(task.id)} />
        </div>
      )}
      {/* Header: one 28px row (the controls' height), 16px from the top and 16px above
          the panels. Left: status, title, parent + project chips, then a temporary
          task's Save split button, or the View only / Linear badges. Right: the controls. */}
      {!compact && !zenMode && (
        <header
          // A whole page in a view's Portal panel: the header drags the Portal.
          data-panel-header={embed?.shows === 'page' ? '' : undefined}
          className={cn('shrink-0 relative', !compact && 'mx-4 mt-4')}
        >
          <div
            className={cn(
              'flex items-center gap-3 window-no-drag',
              taskHeaderTitleAlign === 'left' &&
                taskHeaderPanelAlign === 'right' &&
                'justify-between',
              taskHeaderTitleAlign === 'right' &&
                taskHeaderPanelAlign === 'left' &&
                'justify-between flex-row-reverse',
              taskHeaderTitleAlign === 'left' && taskHeaderPanelAlign === 'left' && 'justify-start',
              taskHeaderTitleAlign === 'right' && taskHeaderPanelAlign === 'right' && 'justify-end'
            )}
          >
            <div className="flex h-7 min-w-0 items-center gap-1.5">
              {task.is_temporary ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="mr-1.5 grid size-4 shrink-0 -translate-y-[0.5px] place-items-center">
                      <CircleDashed className="size-4 text-muted-foreground" />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>
                    Temporary: saved in Temporary tasks until you delete it
                  </TooltipContent>
                </Tooltip>
              ) : (
                // mr-1.5: 12px from the status icon to the title (the row's gap is 6).
                // -0.5px: optically centred on the title's text and emoji (measured).
                <fieldset disabled={!canEdit} className="mr-1.5 flex -translate-y-[0.5px]">
                  <TaskStatusMenu
                    task={task}
                    project={project}
                    statusOptions={statusOptions}
                    onTaskUpdate={handleTaskUpdate}
                    onOpenSnooze={openSnooze}
                  />
                </fieldset>
              )}
              {/* A temporary task's title is grey but editable: typing in it keeps the task. */}
              <div className="inline-grid min-w-[2ch] max-w-full items-center overflow-hidden">
                <span className="invisible col-start-1 row-start-1 text-[17px] leading-6 font-semibold whitespace-pre">
                  {titleValue || ' '}
                </span>
                <input
                  ref={titleInputRef}
                  value={titleValue}
                  onChange={(e) => {
                    setTitleValue(e.target.value)
                    if (task.is_temporary) keepByNaming(e.target.value)
                  }}
                  onBlur={saveTitleAfterKeep}
                  onKeyDown={titleKeyDown}
                  onClick={() => canEdit && setEditingTitle(true)}
                  readOnly={!editingTitle || !canEdit}
                  aria-label="Task title"
                  // Width comes from the invisible sizer span; the default size (20)
                  // would hold the column open behind short titles.
                  size={1}
                  className={cn(
                    'col-start-1 row-start-1 min-w-0 text-[17px] leading-6 font-semibold bg-transparent border-none outline-none w-full text-ellipsis',
                    task.is_temporary && 'text-muted-foreground',
                    !editingTitle &&
                      canEdit &&
                      (task.is_temporary ? 'cursor-text' : 'cursor-pointer')
                  )}
                />
              </div>
              {embed?.titleAccessory}
              {/* After the title: quiet chips for the parent task (click = open it) and the
                  project (only when the user has more than one). They shrink before the title. */}
              {parentTask && (
                <button
                  type="button"
                  title={`Parent task: ${parentTask.title}`}
                  onClick={() => onNavigateToTask?.(parentTask.id)}
                  data-testid="task-header-parent"
                  className="ml-1.5 inline-flex min-w-7 max-w-[200px] shrink-[3] items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[11px] leading-4 text-muted-foreground hover:bg-accent hover:text-foreground transition-colors cursor-pointer"
                >
                  <CornerDownRight aria-hidden className="size-3 shrink-0" />
                  <span className="truncate">{parentTask.title}</span>
                </button>
              )}
              {showProjectName && project && (
                <span
                  title={`Project: ${project.name}`}
                  data-testid="task-header-project"
                  className={cn(
                    'inline-flex min-w-7 max-w-[180px] shrink-[3] items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-[11px] leading-4 text-muted-foreground',
                    !parentTask && 'ml-1.5'
                  )}
                >
                  <span
                    aria-hidden
                    className="size-2 shrink-0 rounded-[2px]"
                    style={{ backgroundColor: project.color }}
                  />
                  <span className="truncate">{project.name}</span>
                </span>
              )}
              {task.is_temporary && (
                <>
                  {templates.length > 0 ? (
                    <SplitButton
                      className={cn(KEEP_BUTTON, 'rounded-l-full pl-2.5 pr-2')}
                      triggerClassName={cn(KEEP_BUTTON, 'rounded-r-full has-[>svg]:px-1')}
                      menuAlign="start"
                      onClick={keepTemporaryTask}
                      menu={(close) => (
                        <>
                          <div className="px-2 py-1 text-[11px] text-muted-foreground">
                            Apply template
                          </div>
                          {templates.map((t, i) => (
                            <SplitButtonItem
                              key={t.id}
                              className="items-baseline gap-2.5"
                              onClick={() => {
                                close()
                                void applyTemplate(t)
                              }}
                            >
                              <span className="text-[11px] text-muted-foreground tabular-nums">
                                {i + 1}
                              </span>
                              {t.name}
                              {t.is_default ? ' ♦' : ''}
                            </SplitButtonItem>
                          ))}
                        </>
                      )}
                    >
                      Keep
                    </SplitButton>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      className={cn(KEEP_BUTTON, 'rounded-full px-2.5')}
                      onClick={keepTemporaryTask}
                    >
                      Keep
                    </Button>
                  )}
                </>
              )}
              {!canEdit && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span
                      className="inline-flex shrink-0 items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[11px] font-semibold text-muted-foreground"
                      data-testid="task-view-only"
                    >
                      <Eye className="size-3" />
                      View only
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>You can see this task but not change it.</TooltipContent>
                </Tooltip>
              )}
              {task.linear_url && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <a
                      href="#"
                      onClick={(e) => {
                        e.preventDefault()
                        void trpcClient.app.shell.openExternal.mutate({ url: task.linear_url! })
                      }}
                      className="shrink-0 rounded bg-indigo-500/10 px-1.5 py-0.5 text-[11px] font-semibold text-indigo-600 hover:bg-indigo-500/20 dark:text-indigo-400"
                    >
                      Linear
                    </a>
                  </TooltipTrigger>
                  <TooltipContent>Open in Linear</TooltipContent>
                </Tooltip>
              )}
              {/* The task's PR (its link, else its branch's): a click shows or hides the
                  Pull request panel. Off in Settings → Layout; the panel stays. */}
              {showPrChip && isBuiltinEnabled('diff', 'task') && (
                <Suspense fallback={null}>
                  <TaskPrChip
                    task={task}
                    projectPath={resolvedGitViewPath}
                    visible={isActive ?? true}
                    active={prPanelOnScreen}
                    onToggle={togglePrPanel}
                    onBranchPr={(pr) =>
                      taskFindings.record({ kind: 'pr', source: 'branch', payload: pr })
                    }
                  />
                </Suspense>
              )}
              <TaskIssueChip
                url={task.issue_url}
                onOpen={openDevServerInBrowser}
                onUnlink={() =>
                  void updateTaskAsync({ id: task.id, issueUrl: null }).then((updated) => {
                    if (updated) onTaskUpdated(updated)
                  })
                }
              />
              <TaskFindingsBadge
                summary={taskFindings.summary}
                urgent={findingsUrgent}
                open={findingsOpen}
                onToggle={() => setFindingsOpen((o) => !o)}
              />
            </div>

            <div
              className={cn(
                'flex items-center gap-2 min-w-0',
                taskHeaderPanelAlign === 'left' && 'flex-row-reverse'
              )}
            >
              {/* Back to Todo + Snooze, set apart from the computer chip by the tabs' dot
                    (on the title's side of it in either alignment; one pair, so Back to
                    Todo stays first in both). */}
              {snoozeButton && (
                <div className="flex shrink-0 items-center gap-1">
                  {backToTodoButton}
                  {snoozeButton}
                </div>
              )}
              {snoozeButton && (
                <span
                  aria-hidden
                  className="size-1 shrink-0 rounded-full bg-muted-foreground/6 mx-1.5"
                />
              )}
              {/* The computer the task runs on, just before the panel tabs (on the
                    title's side of them in either alignment). */}
              {canEdit && (
                <TaskComputerChip
                  taskId={task.id}
                  projectId={task.project_id}
                  taskComputerId={(task as { computer_id?: string | null }).computer_id ?? null}
                  projectDefaultComputerId={
                    (project as { default_computer_id?: string | null } | null)
                      ?.default_computer_id ?? null
                  }
                  open={computerMenuOpen}
                  onOpenChange={setComputerMenuOpen}
                />
              )}
              {/* Set apart from the tabs by the same dot as the ⋮ menu (only when the
                    chip is there: it hides without a computer to switch to). */}
              {canEdit && showsComputerChip && (
                <span
                  aria-hidden
                  className="size-1 shrink-0 rounded-full bg-muted-foreground/6 mx-1.5"
                />
              )}
              {titleRowPanels}
            </div>
          </div>
        </header>
      )}

      {!compact && !zenMode && findingsOpen && (
        <TaskFindingsCard
          taskId={task.id}
          findings={taskFindings.findings}
          summary={taskFindings.summary}
          onClose={() => setFindingsOpen(false)}
          onLinkPr={linkPr}
          onLinkWorktree={linkWorktree}
          onLinkIssue={linkIssue}
          onOpenUrl={openDevServerInBrowser}
        />
      )}

      {/* Dev server detected toast */}
      {!compact && (
        <DevServerToast
          url={detectedDevUrl}
          onOpen={() => {
            if (!detectedDevUrl) return
            openDevServerInBrowser(detectedDevUrl)
            setDetectedDevUrl(null)
          }}
          onDismiss={() => {
            setDetectedDevUrl(null)
            if (task?.id) {
              devUrlToastDismissedRef.current = true
              void updateTaskAsync({ id: task.id, devUrlToastDismissed: true }).then((updated) => {
                if (updated) onTaskUpdated(updated)
              })
            }
          }}
        />
      )}

      {/* Split view: terminal | browser | settings | git diff.
          p-4 (non-compact) = the panel area owns its 16px frame on all sides. Overflow
          clips at the padding-box edge, so the focused panel's outer glow renders into
          this padding instead of being cropped by the scroll box. One consistent rule:
          #main-area has NO padding in normal mode; the header (mt-4 mx-4), home-detail
          (p-4) and this strip (p-4) each own their own 16px frame — no gap/negative-
          margin cancellation. task-detail has no `gap-4`, so this strip's `pt-4` IS the
          header↔panel gap (and doubles as top glow room; zen mode has no header, so the
          same `pt-4` keeps the top symmetric with the sides). The dev-server toast is
          position:fixed, so it's unaffected. containerWidth comes from contentRect
          (excludes padding) → panel sizing unchanged. */}
      <TaskChatMoveProvider taskId={task.id}>
        <TaskPageProvider value={taskPage}>
          <LayoutHostProvider value={layoutHost}>
            {/* References in this page (chat, artifacts) resolve against this task first:
                `pr:12` is a PR of its repo, `panel:git` its panel (`@slayzone/refs`). */}
            <RefScopeContext value={{ taskId: task.id, hubId, repoPath: resolvedGitViewPath }}>
              <ChatArtifactHostContext value={chatArtifactHost}>
                <div
                  id="task-panels"
                  data-layout-root
                  ref={splitContainerRef}
                  className={cn('flex-1 flex min-h-0 overflow-x-auto', !compact && 'p-4')}
                >
                  {isTaskCompleted && !openCompletedAnyway && !embedded ? (
                    <TaskCompletedScreen
                      task={task}
                      project={project}
                      completedVariant={completedVariant}
                      setCompletedVariant={setCompletedVariant}
                      onCloseTab={onCloseTab}
                      onShowDetails={() => setOpenCompletedAnyway(true)}
                      onTaskUpdate={handleTaskUpdate}
                    />
                  ) : (
                    <TaskLayoutView
                      layout={taskLayout.layout}
                      strip={layoutStrip}
                      compact={!!compact}
                      compactAgentInstanceId={
                        task.main_agent_tab_id
                          ? (Object.values(taskLayout.layout.instances).find(
                              (instance) => terminalTabIdOf(instance) === task.main_agent_tab_id
                            )?.id ?? null)
                          : undefined
                      }
                      containerWidth={containerWidth}
                      webPanelIds={webPanelIds}
                      empty={!hasVisiblePanels}
                      onResize={resizeColumns}
                      onResizeStart={() => setIsResizing(true)}
                      onResizeEnd={() => {
                        setIsResizing(false)
                        commitSizes()
                      }}
                      onResetSizes={resetAllSizes}
                      actions={{
                        activateTab,
                        requestCloseTab: requestClosePanelTab,
                        hideTab,
                        renameTab,
                        splitTab,
                        joinTab: taskLayout.joinTab,
                        unjoinTab: taskLayout.unjoinTab,
                        resizeSlots: taskLayout.resizeSlots
                      }}
                      onDrop={dropPanel}
                      onDraggingChange={setIsPanelDragging}
                    />
                  )}
                </div>
              </ChatArtifactHostContext>
            </RefScopeContext>
          </LayoutHostProvider>
          {/* A panel's Settings… (its title-row toggle's menu): a modal of its own settings. */}
          <PanelSettingsDialog
            instance={
              settingsInstanceId ? (taskLayout.layout.instances[settingsInstanceId] ?? null) : null
            }
            onOpenChange={(open) => {
              if (!open) setSettingsInstanceId(null)
            }}
            onRename={renameTab}
          />
        </TaskPageProvider>
      </TaskChatMoveProvider>
      {panelCloseDialog}

      <LoopModeDialog
        open={loopDialogOpen}
        onOpenChange={(open) => {
          setLoopDialogOpen(open)
        }}
        config={
          task.loop_config ?? {
            prompt: '',
            criteriaType: 'contains',
            criteriaPattern: '',
            maxIterations: 50
          }
        }
        onSave={(cfg) => {
          handleLoopConfigChange(cfg)
          setLoopDialogOpen(false)
        }}
      />

      {task && duplicateDialogOpen && (
        <DuplicateTaskDialog open onOpenChange={setDuplicateDialogOpen} task={task} />
      )}

      {task && moveTargetId !== null && (
        <MoveTaskDialog
          initialMode={moveMode}
          open
          onOpenChange={(open) => {
            if (!open) setMoveTargetId(null)
          }}
          taskIds={[task.id]}
          initialProjectId={moveTargetId}
          onMoved={() => {
            trpcClient.task.get
              .query({ id: task.id })
              .then((moved) => {
                if (moved) handleTaskUpdate(moved)
              })
              .catch(() => {
                /* the board's tasks-changed refresh brings it anyway */
              })
          }}
        />
      )}

      <DeleteTaskDialog
        task={task}
        open={deleteDialogOpen}
        onOpenChange={setDeleteDialogOpen}
        onDeleted={handleDeleteConfirm}
        onDeleteTask={onDeleteTask}
      />

      <MountWhenOpened open={snoozeDialogOpen}>
        <SnoozeDialog
          open={snoozeDialogOpen}
          onOpenChange={(open) => {
            setSnoozeDialogOpen(open)
            if (!open && !snoozeOutcome.current?.chosen) settleSnooze(null)
          }}
          description={task.title}
          snoozedUntil={task.snoozed_until}
          onSnooze={writeSnooze}
          onUnsnooze={() => writeSnooze(null)}
        />
      </MountWhenOpened>
      <AlertDialog open={archiveDialogOpen} onOpenChange={setArchiveDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Archive Task</AlertDialogTitle>
            <AlertDialogDescription>
              {`Archive "${task?.title}"? You can restore it later from the archive.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleArchive}>Archive</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={doctorDialogOpen} onOpenChange={setDoctorDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Stethoscope className="size-4 text-muted-foreground" />
              Environment check
              {task &&
                (() => {
                  const modeLabel = modes.find((m) => m.id === task.agent_id)?.label
                  return modeLabel ? (
                    <span className="text-muted-foreground font-normal text-sm">— {modeLabel}</span>
                  ) : null
                })()}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-2 py-1">
            {doctorLoading && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground py-2">
                <Loader2 className="size-4 animate-spin" />
                Running checks…
              </div>
            )}
            {doctorResults?.map((r) => (
              <div
                key={r.check}
                className={cn(
                  'rounded-lg border p-3 space-y-2',
                  r.ok
                    ? 'border-green-500/20 bg-green-50/40 dark:bg-green-950/20'
                    : 'border-red-500/20 bg-red-50/40 dark:bg-red-950/20'
                )}
              >
                <div className="flex items-start gap-2">
                  {r.ok ? (
                    <CheckCircle2 className="size-4 text-green-600 dark:text-green-400 shrink-0 mt-px" />
                  ) : (
                    <XCircle className="size-4 text-red-500 dark:text-red-400 shrink-0 mt-px" />
                  )}
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-sm font-medium leading-none">{r.check}</p>
                    <p className="text-xs text-muted-foreground">{r.detail}</p>
                  </div>
                </div>
                {!r.ok && r.fix && (
                  <div className="ml-6">
                    <code className="text-xs bg-surface-2 dark:bg-surface-2 text-foreground dark:text-foreground rounded px-2 py-1.5 font-mono block">
                      {r.fix}
                    </code>
                  </div>
                )}
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      <Suspense fallback={null}>
        <DescriptionDialog
          open={descriptionFullscreen}
          onOpenChange={setDescriptionFullscreen}
          value={descriptionValue}
          onChange={description.change}
          onSave={description.save}
          readOnly={!canEdit}
          fontFamily={notesFontFamily}
          readability={notesReadability}
          width={notesWidth}
          checkedHighlight={notesCheckedHighlight}
          showToolbar={notesShowToolbar}
          spellcheck={notesSpellcheck}
          themeColors={notesThemeColors}
          artifacts={artifacts.map((a) => ({
            id: a.id,
            title: a.title,
            type: RENDER_MODE_INFO[getEffectiveRenderMode(a.title, a.render_mode)].label
          }))}
          onArtifactClick={selectArtifactInPanel}
          onUploadImages={handleUploadImages}
          onOpenLink={handleDescriptionOpenLink}
        />
      </Suspense>
    </div>
  )
})
