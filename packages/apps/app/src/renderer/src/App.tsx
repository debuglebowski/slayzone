import { primaryDefaultAgentId } from '@slayzone/settings-core/default-agent'
import { ComputerListFresh } from '@slayzone/task/client/ComputerListFresh'
import { boardTaskUndo } from '@slayzone/task/client/taskUndo'
import React, {
  Suspense,
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
  useTransition
} from 'react'
import { initShortcuts } from './shortcut-init'
import { AlertTriangle, BookOpen } from 'lucide-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  getClientHost,
  useClientHostEvent,
  useClientSettings,
  useSubscription,
  useFederationOrNull,
  getHubIdForProject,
  getHubIdForTask,
  HubScope,
  hubHasFeature,
  useHubOwnershipStore,
  useReloadWhenHubDataReplaced
} from '@slayzone/transport/client'
import { useTRPC, useTRPCClient, getClientForHub } from './trpc'
import { useComputerConnectRefetch } from './app-shell/computer-connect-refetch'
import { HubTaskEvents } from '@slayzone/app-shell/client'
import { useAppBadge } from './hooks/useAppBadge'
import { mainAgentSessionId, isUnread, type Task } from '@slayzone/task-contracts'
import type { Project, ColumnConfig } from '@slayzone/projects-contracts'
import { globalAgentPanelSessionId } from '@slayzone/terminal-contracts'
import { isCompletedStatus, defaultProjectRoot, placementOn } from '@slayzone/projects-contracts'
// Domains
import {
  useTasksData,
  insertCreatedRow,
  useUndoableTaskActions,
  useCloseTaskTab,
  useReopenClosedTab,
  useCompleteAndCloseTask,
  useFilterState,
  useFilterStore,
  useLoadArchivedWhenShown,
  applyFilters,
  getViewConfig,
  useAssigneeViewer,
  useSnoozeWakeNotifier,
  BulkTaskContextMenu,
  TaskContextMenu,
  TaskMovesPanel
} from '@slayzone/tasks/hooks'
import { keepScratchTaskInput, scratchTaskInput } from '@slayzone/tasks/board'
import { useGlobalPanelSizes } from '@slayzone/task/client/usePanelSizes'
import { useTaskReportDigest } from '@slayzone/task/client/taskReportDigest'
import { usePanelConfig } from '@slayzone/task/client/usePanelConfig'
// Same module TabPanes' task fallback comes from (eager either way).
import { markTerminalFirst } from '@slayzone/task/client/TerminalFirstShell'
import { buildTaskDetailSnapshot, taskDetailCache } from '@slayzone/task/client/taskDetailCache'
import type { ProjectCreationContext } from '@slayzone/projects'
import { SharedArtifactsButton } from '@slayzone/projects/client'
import { SharedArtifactDialog } from '@slayzone/task-artifacts/client'
import {
  isRateLimited,
  recordTaskOpen,
  isProjectLocked,
  useProjectLockState,
  PROJECT_LOCKED_TOAST
} from '@slayzone/projects'
import {
  AppearanceProvider,
  HubIssueBanners,
  closeSettings,
  installSettingsEventBridge,
  openProjectSettings as openProjectSettingsView,
  openSettings,
  useSettingsReopenTab,
  useSettingsViewStore
} from '@slayzone/settings'
import { setTabWorktreePathResolver, useTabStore } from '@slayzone/tabs-state'
import {
  peekTaskPath,
  prefetchTaskPath,
  useTaskPathChanges
} from '@slayzone/task/client/useTaskPath'
import { openTaskPageEarly, prefetchTaskPage } from '@slayzone/task/client/taskPage'
import { setTaskHoverPrefetcher } from '@slayzone/task/client/taskHoverPrefetch'
import { resolveIdRef } from '@slayzone/refs'
import { useDialogStore } from '@slayzone/dialogs'
import { useTrack } from '@slayzone/telemetry/client'
import {
  markSessionUnspawned,
  startEarlyInputCapture,
  traceSessionOpen,
  usePtyStatus
} from '@slayzone/terminal/client'
// Shared
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  toast,
  useGuardedHotkeys,
  useShortcutStore,
  resolveShortcutKeys
} from '@slayzone/ui'
import {
  createTriggerDedupe,
  MENU_RELAY_DEDUPE_MS,
  type TriggerPath
} from './app-shell/trigger-dedupe'
import {
  SidebarProvider,
  cn,
  useShortcutDisplay,
  useStableCallback,
  KeyRecorder
} from '@slayzone/ui'
import { AppSidebar, SlayModeSpaceMenu } from '@slayzone/sidebar'
import { useChangelogAutoOpen, useOnboardingChecklist } from '@slayzone/onboarding'
import { useStaleSkillCount } from '@slayzone/ai-config/client/hooks'
import {
  useGlobalAgentPanelState,
  type FloatingStateKind,
  useIdleTasks,
  useActiveSessionTaskIds,
  useAgentStatusState
} from '@slayzone/agent-panels'
import { UsagePopover } from '@/components/usage/UsagePopover'
import { BoostPill } from '@/components/usage/BoostPill'
import { useUsage } from '@/components/usage/useUsage'
import { ConvexScope, LeaderboardNudge, useLeaderboardAuth } from '@/lib/convexAuth'
import { recordDiagnosticsTimeline } from '@/lib/diagnosticsClient'
import { FeedbackDialog } from '@slayzone/feedback/client'
import { WorkspaceDirPicker } from '@slayzone/file-editor/client/WorkspaceDirPicker'
// Extracted hooks (self-contained, clean interfaces)
import { useHomePanel } from '@slayzone/home/client'
import {
  getSlayModeState,
  showInSlayMode,
  SlayModeBoardContext,
  SlayModeHost,
  slayModeShownTaskId,
  UnfocusHost,
  useSlayMode,
  ViewBoardContext,
  ViewNotifier,
  ViewPage,
  type ViewBoard
} from '@slayzone/task/client'
import { ReviewNotifier } from '@slayzone/worktrees/client/reviews'
import { AppRefs } from './app-shell/AppRefs'
import { useClosedTabsDropBrowsers } from './app-shell/useClosedTabsDropBrowsers'
import { paneHydrator } from './app-shell/pane-hydration'
import { KeptBrowserRelays } from '@slayzone/task-browser/client'
import { TriageNotifier, useTriageAction, useTriageUndo } from '@slayzone/tasks/triage'
import {
  BoardDataContext,
  TaskPageActionsContext,
  useMoveDashboardsToProjects,
  ViewProjectPathContext
} from './app-shell/viewPanels'
import { useTabLifecycle } from '@/hooks/useTabLifecycle'
import { useTabColors } from '@/hooks/useTabColors'
import { useVisibleTabs } from '@/hooks/useVisibleTabs'
import { usePrimeOpenTaskDetails } from '@/hooks/usePrimeOpenTaskDetails'
// Extracted shell: lazy components, types/constants, hooks, panels (see ./app-shell)
import {
  TabPanes,
  AppTabBar,
  ActiveTabSync,
  StartupProgressStatus,
  LeaderboardPage,
  UsageAnalyticsPage,
  ContextManagerPage,
  SettingsView,
  TemplatesSettingsTab,
  useLazyMounted,
  AppHeaderActions,
  treeToolbarMoreItems,
  HomeDetail,
  AppSidePanels,
  AppDialogs,
  useExplodeMode,
  computeExplodeLayout,
  ExplodeMinimizedTray,
  EXPLODE_DRAG_TYPE,
  EXPLODE_GRID_PAD,
  useProjectPathGuard,
  useAppUpdates,
  useAuthFailureBanner,
  useAppShortcuts,
  useNavHistoryInputs,
  useAppIpcListeners,
  useIdlePreload,
  COMMUNITY_DISCORD_URL,
  COMMUNITY_X_URL
} from './app-shell'
import type { ProjectSettingsTab, ProjectIntegrationOnboardingProvider } from './app-shell'
import { credentialReconnectReason } from '@slayzone/integrations/shared'

// Expose the stores for e2e tests. Same escape hatch the fork's HomeView uses:
// these keys are test-only, so they get an index-signature view of `window`
// rather than polluting the app's real Window type.
const testWindow = window as unknown as Record<string, unknown>
testWindow.__slayzone_tabStore ??= useTabStore
testWindow.__slayzone_dialogStore ??= useDialogStore
testWindow.__slayzone_filterStore ??= useFilterStore

/**
 * One failed integration in the banner: a credential this hub cannot decrypt says why
 * (integrations shared credential-reconnect.ts); a provider's own error stays generic.
 */
function authFailureText(connection: { provider: string; auth_error: string | null }): string {
  const provider = connection.provider.charAt(0).toUpperCase() + connection.provider.slice(1)
  const reason = credentialReconnectReason(connection.auth_error)
  return reason
    ? `${provider}: ${reason}`
    : `${provider} authentication expired — click to reconnect`
}

/** A task's page is up (its tab is open and rendered): opening it reads nothing new. */
function isTaskPageShown(taskId: string): boolean {
  return (
    paneHydrator.isHydrated(taskId) &&
    useTabStore.getState().tabs.some((tab) => tab.type === 'task' && tab.taskId === taskId)
  )
}

function App(): React.JSX.Element {
  performance.mark('sz:app:render')
  const trpc = useTRPC()
  const { trackTask, trackProject } = useTrack()
  const trpcClient = useTRPCClient()
  // A backup restore replaced the hub's data: every open view is stale — reload.
  useReloadWhenHubDataReplaced(trpcClient)
  const shouldMount = useLazyMounted()
  // Core data from domain hook (shared with a view's Tasks panel: one load)
  const tasksData = useTasksData()
  // Dashboards saved as views (before they moved to their projects): moved, once.
  useMoveDashboardsToProjects(tasksData)
  // Status lines and open asks, for the sidebar's Tasks blocks that show them.
  const reportDigest = useTaskReportDigest()
  const {
    tasks,
    projects,
    tags,
    taskTags,
    blockedTaskIds,
    hubIdByProject,
    hubIdByTask,
    registeredHubIds,
    loadedHubIds,
    setTasks,
    setProjects,
    setTags,
    setTaskTags,
    updateTask,
    recoverTask,
    loadArchived,
    moveTask,
    bulkMove,
    reorderTasks,
    reparentTask,
    bulkReparent,
    archiveTask: rawArchiveTask,
    archiveTasks: rawArchiveTasks,
    deleteTask: rawDeleteTask,
    bulkDelete: rawBulkDelete,
    contextMenuUpdate: rawContextMenuUpdate,
    bulkContextMenuUpdate: rawBulkContextMenuUpdate,
    setTaskPinned,
    setTasksPinned,
    setTaskCollapsed,
    reorderPinnedTasks,
    clearBlockers,
    updateProject,
    reorderProjects,
    setProjectStarred,
    deleteProject,
    refreshData,
    isRefreshing,
    refreshErrors
  } = tasksData

  // A desktop notification when the hub wakes a snoozed task (the hub does the waking)
  useSnoozeWakeNotifier(tasks)

  const { undo, redo } = boardTaskUndo
  const {
    contextMenuUpdate,
    archiveTask,
    archiveTasks,
    deleteTask,
    bulkContextMenuUpdate,
    bulkDelete
  } = useUndoableTaskActions(
    {
      tasks,
      updateTask,
      setTasks,
      archiveTask: rawArchiveTask,
      archiveTasks: rawArchiveTasks,
      deleteTask: rawDeleteTask,
      bulkDelete: rawBulkDelete,
      contextMenuUpdate: rawContextMenuUpdate,
      bulkContextMenuUpdate: rawBulkContextMenuUpdate
    },
    boardTaskUndo
  )

  // View state (tabs + selected project, persisted via zustand)
  const tabs = useTabStore((s) => s.tabs)
  const closedTabs = useTabStore((s) => s.closedTabs)
  // Deliberately no `activeTabIndex` here: a tab switch must not re-render App. What
  // depends on the active tab subscribes itself — AppTabBar, TabPanes, ActiveTabSync,
  // the search dialog — and handlers read it from the store when they fire.
  const activeView = useTabStore((s) => s.activeView)
  const sidebarAutoHide = useTabStore((s) => s.sidebarAutoHide)
  const sidebarView = useTabStore((s) => s.sidebarView)
  const selectedProjectId = useTabStore((s) => s.selectedProjectId)
  // The view the Home tab shows (docs/plans/spaces-and-views.md); null: the Home board.
  const activeViewId = useTabStore((s) => s.activeViewId)
  const setActiveTabIndex = useTabStore((s) => s.setActiveTabIndex)
  const setSelectedProjectId = useTabStore((s) => s.setSelectedProjectId)
  const rawOpenTask = useTabStore((s) => s.openTask)
  const openTaskInBackground = useTabStore((s) => s.openTaskInBackground)
  const reorderTabs = useTabStore((s) => s.reorderTabs)
  const [, startTransition] = useTransition()

  // Filter state (persisted per project)
  const [filter, setFilter] = useFilterState(selectedProjectId)
  const assigneeViewer = useAssigneeViewer()
  // A board without archived tasks loads them when the board shows them.
  useLoadArchivedWhenShown(loadArchived, selectedProjectId, getViewConfig(filter).showArchived)

  // Dialog state (from zustand store — see useDialogStore)
  const createTaskOpen = useDialogStore((s) => s.createTaskOpen)
  const feedbackOpen = useDialogStore((s) => s.feedbackOpen)
  const createTaskDraft = useDialogStore((s) => s.createTaskDraft)
  const editingTask = useDialogStore((s) => s.editingTask)
  const deletingTask = useDialogStore((s) => s.deletingTask)
  const createProjectOpen = useDialogStore((s) => s.createProjectOpen)
  // A file shared with the user on its own (T-100): opened outside its task.
  const [sharedArtifactId, setSharedArtifactId] = useState<string | null>(null)
  const [testGroupBy, setTestGroupBy] = useState<'none' | 'path' | 'label'>('none')
  const deletingProject = useDialogStore((s) => s.deletingProject)
  const groupSettingsTarget = useDialogStore((s) => s.groupSettingsTarget)
  // A settings save that had to reload the window (e.g. adding a hub, #161) asks
  // to land back on its tab: Settings then starts open on it.
  const settingsReopenTab = useSettingsReopenTab()
  const [initialSettingsReopen] = useState(settingsReopenTab)
  useEffect(() => {
    if (initialSettingsReopen !== null) openSettings(initialSettingsReopen)
  }, [initialSettingsReopen])
  // Bumped each time the Settings view closes: cached settings re-read.
  const settingsRevision = useSettingsViewStore((s) => s.revision)
  const settingsViewOpen = useSettingsViewStore((s) => s.open)

  // Project settings open in the Settings view, on the project's page.
  const openProjectSettings = useCallback(
    (
      project: Project,
      options?: {
        initialTab?: ProjectSettingsTab
        integrationOnboardingProvider?: ProjectIntegrationOnboardingProvider | null
      }
    ): void => {
      openProjectSettingsView(
        project.id,
        options?.initialTab ?? 'general',
        options?.integrationOnboardingProvider ?? null
      )
    },
    []
  )
  const [colorTintsEnabled, setColorTintsEnabled] = useState(true)
  const [showContextManager, setShowContextManager] = useState(true)
  const onboardingOpen = useDialogStore((s) => s.onboardingOpen)
  const [shouldMountOnboarding, setShouldMountOnboarding] = useState(onboardingOpen)
  const changelogOpen = useDialogStore((s) => s.changelogOpen)
  const [autoChangelogOpen, lastSeenVersion, dismissAutoChangelog] = useChangelogAutoOpen()
  const searchOpen = useDialogStore((s) => s.searchOpen)
  const completeActiveTaskRequested = useDialogStore((s) => s.completeActiveTaskRequested)
  const [terminalFocusRequests, setTerminalFocusRequests] = useState<Record<string, number>>({})
  const [zenMode, setZenMode] = useState(false)
  const [panelSizes, updatePanelSizes, resetPanelSize] = useGlobalPanelSizes()
  const {
    config: homePanelConfig,
    isBuiltinEnabled: isHomePanelEnabled,
    getOrderedHomeIds
  } = usePanelConfig()
  const orderedHomeIds = useMemo(() => getOrderedHomeIds(), [getOrderedHomeIds])
  const { updateVersion, updateDownloadPercent, updateToastDismissed, setUpdateToastDismissed } =
    useAppUpdates()

  // Warm keystroke-triggered lazy chunks (Cmd+K palette) on idle → no blank gap on first open.
  useIdlePreload()
  // Computer-backed views refetch once a computer connects (none stays on "connect a computer").
  useComputerConnectRefetch()
  // A task's worktree / custom folder changed on the hub: its paths are read again.
  useTaskPathChanges()

  // Home panel state (extracted — owns its own state fully)
  const homePanel = useHomePanel(selectedProjectId, panelSizes, homePanelConfig, orderedHomeIds)

  // Multi-hub federation: which hub owns the selected project (selection itself
  // stays a bare id). `local`-fallback when single-hub / not yet resolved.
  const fed = useFederationOrNull()
  const defaultHubId = fed?.defaultHubId ?? 'local'
  // Restored tabs render their detail from the board data, not 5 hub round trips each.
  usePrimeOpenTaskDetails({ tabs, tasks, projects, tags, taskTags, hubIdByTask, defaultHubId })
  const selectedProjectHubId = useMemo(
    () => hubIdByProject.get(selectedProjectId) ?? defaultHubId,
    [hubIdByProject, selectedProjectId, defaultHubId]
  )
  // Project-scoped calls made HERE (the shell, under the default hub's client) go to
  // the hub that OWNS the project / task: `clientForProject` / `clientForTask`. The
  // Home view's own calls (repos, git, editor…) run inside its HubScope instead.
  const clientForProject = useCallback(
    (projectId: string) => getClientForHub(getHubIdForProject(projectId), trpcClient),
    [trpcClient]
  )
  const clientForTask = useCallback(
    (taskId: string) => getClientForHub(getHubIdForTask(taskId), trpcClient),
    [trpcClient]
  )

  // Project path validation (extracted — validates on select + window focus)
  const {
    projectPathMissing,
    projectPathRefused,
    selectedProjectPathMissing,
    validateProjectPath,
    handleFixProjectPath,
    fixPickerOpen,
    setFixPickerOpen,
    applyFixedPath
  } = useProjectPathGuard(selectedProjectId, projects, updateProject)

  // Project rename state
  const [projectNameValue, setProjectNameValue] = useState('')
  const projectNameInputRef = useRef<HTMLTextAreaElement>(null)

  const openTaskIds = useMemo(
    () =>
      tabs
        .filter((t): t is { type: 'task'; taskId: string; title: string } => t.type === 'task')
        .map((t) => t.taskId),
    [tabs]
  )
  const activeAgentTaskIds = useActiveSessionTaskIds()

  // Explode mode (multi-task grid) — owns toggle, focused cell, grid ref + size,
  // and the user's arrangement (order + which terminals are parked in the tray).
  const {
    explodeMode,
    setExplodeMode,
    focusedExplodeTaskId,
    explodeGridRef,
    explodeGridWidth,
    explodeGridHeight,
    explodeVisibleTaskIds,
    explodeMinimizedTaskIds,
    minimizeExplodeTask,
    restoreExplodeTask,
    restoreAllExplodeTasks,
    swapExplodeTasks
  } = useExplodeMode(openTaskIds)

  // Tab lifecycle (extracted — manages sync, cleanup, cache eviction; page views: ActiveTabSync)
  useTabLifecycle({
    tasks,
    projects,
    tabs,
    setTerminalFocusRequests,
    hubIdByProject,
    hubIdByTask,
    defaultHubId,
    registeredHubIds,
    loadedHubIds,
    onTaskRecovered: recoverTask
  })

  // A new tab lands next to its checkout's siblings: the worktree path is the one the
  // client read from the task's computer (§9 Phase 7d), never a hub copy.
  const pathQueryClient = useQueryClient()
  useEffect(() => {
    setTabWorktreePathResolver((t) => {
      const full = useTabStore.getState()._taskLookup.tasks.find((x) => x.id === t.id) as
        | Task
        | undefined
      const paths = full ? peekTaskPath(pathQueryClient, full) : null
      return paths?.state === 'ok' ? paths.worktreePath : undefined
    })
    return () => setTabWorktreePathResolver(() => undefined)
  }, [pathQueryClient])

  // Tab colors (extracted — pure derivation)
  const { taskProjectColors, taskWorktreeColors, tabCycleOrder } = useTabColors(
    tabs,
    tasks,
    projects,
    colorTintsEnabled
  )

  // Per-tab task progress + completion state (mirrors Map-prop pattern above)
  const { taskProgress, doneTaskIds, unreadTaskIds } = useMemo(() => {
    const progress = new Map<string, number>()
    const done = new Set<string>()
    const unread = new Set<string>()
    const columnsByProject = new Map(projects.map((p) => [p.id, p.columns_config]))
    for (const task of tasks) {
      if (typeof task.task_progress === 'number' && task.task_progress > 0)
        progress.set(task.id, task.task_progress)
      if (isCompletedStatus(task.status, columnsByProject.get(task.project_id))) done.add(task.id)
      if (isUnread(task)) unread.add(task.id)
    }
    return { taskProgress: progress, doneTaskIds: done, unreadTaskIds: unread }
  }, [tasks, projects])

  // Convex/GitHub auth state, injected into the (now packaged) LeaderboardPage.
  // `configured` is false while Convex is off, which hides every entry point to it.
  const leaderboardAuth = useLeaderboardAuth()

  // Onboarding
  const showAnimatedTour = useDialogStore((s) => s.showAnimatedTour)
  const handleChecklistCheckLeaderboard = useCallback((): void => {
    useTabStore.getState().setActiveView('leaderboard')
  }, [])
  const handleChecklistJoinCommunity = useCallback((): void => {
    void trpcClient.app.shell.openExternal.mutate({ url: COMMUNITY_DISCORD_URL })
  }, [trpcClient])
  const handleChecklistFollowOnX = useCallback((): void => {
    void trpcClient.app.shell.openExternal.mutate({ url: COMMUNITY_X_URL })
  }, [trpcClient])

  const hasCreatedTask = useMemo(() => tasks.some((task) => !task.is_temporary), [tasks])
  const {
    checklist: onboardingChecklist,
    startTour,
    markSetupGuideCompleted
  } = useOnboardingChecklist({
    projectCount: projects.length,
    hasCreatedTask,
    leaderboardAvailable: leaderboardAuth.configured,
    onCheckLeaderboard: handleChecklistCheckLeaderboard,
    onJoinCommunity: handleChecklistJoinCommunity,
    onFollowOnX: handleChecklistFollowOnX
  })

  useEffect(() => {
    performance.mark('sz:app:mounted')
  }, [])
  useEffect(() => {
    return initShortcuts()
  }, [])

  useEffect(() => {
    Promise.all([
      trpcClient.settings.get.query({ key: 'onboarding_completed' }),
      trpcClient.settings.get.query({ key: 'tutorial_prompted' })
    ]).then(([onboarded, prompted]) => {
      if (onboarded === 'true' && !prompted) {
        void trpcClient.settings.set.mutate({ key: 'tutorial_prompted', value: 'true' })
        toast('Want a quick tour?', {
          duration: 8000,
          action: { label: 'Take the tour', onClick: startTour }
        })
      }
    })
  }, [startTour, trpcClient])

  // Opening onboarding mounts it for good (latched while rendering, not in an effect).
  if (onboardingOpen && !shouldMountOnboarding) setShouldMountOnboarding(true)

  useEffect(() => {
    if (onboardingOpen) return

    let cancelled = false

    trpcClient.settings.get.query({ key: 'onboarding_completed' }).then((value) => {
      if (!cancelled && value !== 'true') {
        setShouldMountOnboarding(true)
      }
    })

    return () => {
      cancelled = true
    }
  }, [onboardingOpen, trpcClient])

  // Usage, agent panel & agent-status panel state
  const { data: usageData, refresh: refreshUsage } = useUsage()
  const [globalAgentPanelState, setGlobalAgentPanelState] = useGlobalAgentPanelState()
  const [agentStatusState, setAgentStatusState] = useAgentStatusState()
  const [isSidePanelResizing, setIsSidePanelResizing] = useState(false)
  // Mount the global agent panel on first open, then keep it mounted.
  const [globalAgentPanelMounted, setGlobalAgentPanelMounted] = useState(false)
  if (globalAgentPanelState.isOpen && !globalAgentPanelMounted) setGlobalAgentPanelMounted(true)
  const agentMode = globalAgentPanelState.mode ?? 'claude-code'
  useEffect(() => {
    if (globalAgentPanelState.mode) return
    trpcClient.settings.get.query({ key: 'default_agent_id' }).then((m) => {
      // A random default: the panel is one session, so it starts on the pool's first.
      if (m) setGlobalAgentPanelState({ mode: primaryDefaultAgentId(m) })
    })
  }, [globalAgentPanelState.mode, setGlobalAgentPanelState, trpcClient])
  const columnsByProjectId = useMemo(() => {
    const map = new Map<string, ColumnConfig[] | null>()
    for (const p of projects) map.set(p.id, p.columns_config)
    return map
  }, [projects])
  // What views judge their tasks on (Show, badges, notifications): the board, across hubs.
  const viewBoard: ViewBoard = {
    tasks,
    projects,
    columnsByProjectId,
    tags,
    taskTags
  }
  const { idleTasks: rawIdleTasks } = useIdleTasks(tasks, null, columnsByProjectId)
  // Shut down / pause act on the hub that owns the task (a task on another hub has
  // its agents there). `pty.killTask` stops every terminal + chat agent of the task
  // wherever it runs; `pty.pauseTask` hibernates its main agent (resumes on open).
  const shutdownAgentForTask = useCallback(
    (taskId: string): Promise<void> =>
      clientForTask(taskId)
        .pty.killTask.mutate({ taskId })
        .catch((err: unknown) => {
          toast.error(
            `Couldn't shut down the agent: ${err instanceof Error ? err.message : String(err)}`
          )
        }),
    [clientForTask]
  )
  // A board mixes hubs: a hub without 'agent-pause' (no `pty.pauseTask`) gets no call.
  const pauseAgentForTask = useCallback(
    async (taskId: string): Promise<void> => {
      const client = clientForTask(taskId)
      if (!(await hubHasFeature(client, 'agent-pause'))) {
        toast.error("This task's hub can't pause agents yet: update it")
        return
      }
      await client.pty.pauseTask.mutate({ taskId }).catch((err: unknown) => {
        toast.error(`Couldn't pause the agent: ${err instanceof Error ? err.message : String(err)}`)
      })
    },
    [clientForTask]
  )
  const [dismissedIdle, setDismissedIdle] = useState<Map<string, number>>(new Map())
  const handleDismissIdle = useCallback((sessionId: string) => {
    setDismissedIdle((prev) => {
      const next = new Map(prev)
      next.set(sessionId, Date.now())
      return next
    })
  }, [])
  const allIdleTasks = useMemo(
    () =>
      rawIdleTasks.filter((t) => {
        const at = dismissedIdle.get(t.sessionId)
        return at === undefined || t.lastOutputTime > at
      }),
    [rawIdleTasks, dismissedIdle]
  )
  useAppBadge({
    tasks,
    idleTasks: allIdleTasks,
    hubIdByProject,
    defaultHubId,
    columnsByProjectId,
    taskTags,
    openTaskIds
  })
  const idleTasks = useMemo(
    () =>
      agentStatusState.filterCurrentProject
        ? allIdleTasks.filter((t) => t.task.project_id === selectedProjectId)
        : allIdleTasks,
    [allIdleTasks, agentStatusState.filterCurrentProject, selectedProjectId]
  )
  const idleByProject = useMemo(() => {
    const m = new Map<string, number>()
    for (const t of allIdleTasks) m.set(t.task.project_id, (m.get(t.task.project_id) ?? 0) + 1)
    return m
  }, [allIdleTasks])

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? null,
    [projects, selectedProjectId]
  )

  // Project lock guard — single chokepoint for task-open paths. Resolves the task's
  // project from `tasks` state, or accepts a `projectOverride` for freshly-created
  // tasks not yet in state (closure lag from setTasks).
  // Reactive: re-renders when the lock expires or is overridden (unlock early / re-lock).
  const { locked: durationLocked } = useProjectLockState(selectedProject)
  // Stable: it (and openTask below) reach every open task tab, and the task list it
  // reads changes constantly — a `tasks` dep would re-render all of them each time.
  const guardTaskOpen = useStableCallback(
    (taskId: string, fn: (id: string) => void, projectOverride?: Project) => {
      const started = performance.now()
      const existing = useTabStore
        .getState()
        .tabs.some((t) => t.type === 'task' && t.taskId === taskId)
      if (existing) {
        fn(taskId)
        return
      }
      const taskProject =
        projectOverride ??
        (() => {
          const task = tasks.find((t) => t.id === taskId)
          return task ? projects.find((p) => p.id === task.project_id) : undefined
        })()
      if (taskProject && isProjectLocked(taskProject)) {
        toast(PROJECT_LOCKED_TOAST)
        return
      }
      if (taskProject && isRateLimited(taskProject)) {
        toast('Task limit reached — try again later')
        return
      }
      if (taskProject) recordTaskOpen(taskProject.id)
      // Seed task detail from the board so the page needs at most one full-row read.
      // Keyed by hub exactly as the tab's TaskDetailDataLoader reads it (its
      // pane's HubScope). The path answer is only ours for the selected project.
      const snapshot = buildTaskDetailSnapshot(taskId, {
        tasks,
        projects,
        tags,
        taskTagIds: taskTags.get(taskId) ?? [],
        projectPathMissing:
          (taskProject?.id === selectedProjectId && selectedProjectPathMissing) || false
      })
      const hubId = hubIdByTask.get(taskId) ?? defaultHubId
      const hubKind = fed?.hubs.find((hub) => hub.id === hubId)?.kind ?? 'local'
      const start = `sz:taskOpen:${taskId}:start`
      performance.clearMarks(start)
      performance.mark(start, {
        startTime: started,
        detail: `${hubKind}:${snapshot ? 'board' : 'cold'}`
      })
      if (snapshot) {
        taskDetailCache.prime('taskDetail', [taskId, hubId], snapshot)
        void prefetchTaskPath(pathQueryClient, clientForTask(taskId), snapshot.task)
      }
      // The page's own reads in one round trip (task.openPage) — unless its page is
      // already up: it reads nothing new.
      if (!isTaskPageShown(taskId)) openTaskPageEarly(clientForTask(taskId), taskId, snapshot?.task)
      fn(taskId)
    }
  )

  // A pointer resting on a task's card or row: its page, without anything live.
  useEffect(
    () =>
      setTaskHoverPrefetcher((taskId) => {
        if (!isTaskPageShown(taskId)) prefetchTaskPage(clientForTask(taskId), taskId)
      }),
    [clientForTask]
  )

  const openTask = useCallback(
    (taskId: string, projectOverride?: Project) => {
      guardTaskOpen(taskId, (id) => startTransition(() => rawOpenTask(id)), projectOverride)
    },
    [guardTaskOpen, rawOpenTask, startTransition]
  )
  // A task page's links (chat `slayzone://task/<id>`) may name a task by a short
  // id prefix; the tab store looks tasks up by exact id only. Stable: it goes to
  // every open tab's page, and keyed on `tasks` it re-rendered all of them on any
  // task change (a new temporary task re-rendered 30 hidden pages — 117 e2e).
  const openTaskRef = useStableCallback((taskRef: string) => {
    openTask(
      resolveIdRef(
        taskRef,
        tasks.map((t) => t.id)
      ) ?? taskRef
    )
  })

  // Tab management (declared early so IPC-listener refs below can close over closeTab).
  // Closing a tab keeps its task; a scratch terminal's processes stop with it.
  const { closeTab, closeTabByTaskId } = useCloseTaskTab()
  // ⌘⇧T — reopens the preserved tab (also handles legacy discarded tabs).
  const reopenClosedTab = useReopenClosedTab(updateTask)
  const completeAndCloseTask = useCompleteAndCloseTask(
    { tasks, projects, updateTask, closeTabByTaskId, openTask },
    boardTaskUndo
  )

  const goBack = useCallback((): void => {
    const { activeTabIndex: idx } = useTabStore.getState()
    if (idx > 0) closeTab(idx)
  }, [closeTab])

  // Stale-skill dot on Context Manager tab
  const { count: staleSkillCount, refresh: refreshStaleSkillCount } = useStaleSkillCount(
    selectedProjectId,
    defaultProjectRoot(selectedProject)
  )
  const prevContextViewRef = useRef(activeView === 'context')
  useEffect(() => {
    const wasContext = prevContextViewRef.current
    const isContext = activeView === 'context'
    // Refresh when leaving context manager view (Sync All may have run)
    if (wasContext && !isContext) refreshStaleSkillCount()
    prevContextViewRef.current = isContext
  }, [activeView, refreshStaleSkillCount])

  useEffect(() => {
    if (projects.length === 0) return
    if (!selectedProjectId || !projects.some((p) => p.id === selectedProjectId))
      setSelectedProjectId(projects[0].id)
  }, [projects, selectedProjectId, setSelectedProjectId])

  // Task lookup map (used for tab props and active-tab project switching)
  const tasksMap = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks])
  const mainSessionIds = useMemo(
    () => new Map(tasks.map((task) => [task.id, mainAgentSessionId(task)])),
    [tasks]
  )

  // Visible tabs (project-scoped filtering — purely visual, full tabs stay mounted)
  const { visibleTabs, toFullIndex, toVisibleIndex } = useVisibleTabs(tabs, tasksMap)
  const visibleTaskCount = useMemo(
    () => visibleTabs.filter((t) => t.type === 'task').length,
    [visibleTabs]
  )

  // Explode grid + tray only cover the project-scoped visible tabs (the others are
  // not rendered in explode mode), so a filtered-out task never claims a cell.
  const explodeGridTaskIds = useMemo(() => {
    const visible = new Set(visibleTabs.flatMap((t) => (t.type === 'task' ? [t.taskId] : [])))
    return {
      cells: explodeVisibleTaskIds.filter((id) => visible.has(id)),
      tray: explodeMinimizedTaskIds.filter((id) => visible.has(id))
    }
  }, [visibleTabs, explodeVisibleTaskIds, explodeMinimizedTaskIds])

  // Explicit pixel rects per cell (see explodeLayout for why not CSS grid tracks),
  // laid out inside the grid's padding frame.
  const explodeRects = useMemo(() => {
    if (!explodeMode) return new Map()
    const { cells } = computeExplodeLayout({
      taskIds: explodeGridTaskIds.cells,
      width: Math.max(0, explodeGridWidth - EXPLODE_GRID_PAD * 2),
      height: Math.max(0, explodeGridHeight - EXPLODE_GRID_PAD * 2),
      gap: 4,
      minCellWidth: 480
    })
    return new Map(cells.map((c) => [c.taskId, c]))
  }, [explodeMode, explodeGridTaskIds, explodeGridWidth, explodeGridHeight])

  // Read settings on mount and whenever settings change
  useEffect(() => {
    trpcClient.settings.get
      .query({ key: 'project_color_tints_enabled' })
      .then((v) => setColorTintsEnabled(v !== '0'))
    trpcClient.settings.get
      .query({ key: 'show_context_manager' })
      .then((v) => setShowContextManager(v !== '0'))
  }, [settingsRevision, trpcClient])

  // A live query, not a read on Settings close: the Labs switch saves the flag
  // in the background and refreshes this query when the save lands, so closing
  // Settings right after flipping it can't read the old value.
  // A labs flag: this device's own (client.config.json), live across windows.
  const testsPanelEnabled = useClientSettings()?.labs.testsPanel ?? false

  // Close context manager when hidden
  useEffect(() => {
    if (!showContextManager && useTabStore.getState().activeView === 'context')
      useTabStore.getState().setActiveView('tabs')
  }, [showContextManager])

  // Re-sync the editable project name whenever the selection or the project list
  // changes (incl. first render) — adjusted while rendering, not in an effect.
  const [projectNameSyncedFor, setProjectNameSyncedFor] = useState<{
    selectedProjectId: typeof selectedProjectId
    projects: Project[]
  } | null>(null)
  if (
    projectNameSyncedFor?.selectedProjectId !== selectedProjectId ||
    projectNameSyncedFor.projects !== projects
  ) {
    setProjectNameSyncedFor({ selectedProjectId, projects })
    if (selectedProjectId) {
      const project = projects.find((p) => p.id === selectedProjectId)
      if (project) setProjectNameValue(project.name)
    }
  }

  // Computed values
  const projectTasks = selectedProjectId
    ? tasks.filter((t) => t.project_id === selectedProjectId)
    : []
  const projectTags = selectedProjectId
    ? tags.filter((t) => t.project_id === selectedProjectId)
    : tags
  const displayTasks = applyFilters(
    projectTasks,
    filter,
    taskTags,
    selectedProject?.columns_config,
    assigneeViewer
  )
  const projectsMap = new Map(projects.map((p) => [p.id, p]))
  const createTaskDialogDraft = useMemo(
    () => ({ projectId: selectedProjectId || projects[0]?.id, ...createTaskDraft }),
    [selectedProjectId, projects, createTaskDraft]
  )

  const handleTaskTagsChange = async (taskId: string, tagIds: string[]) => {
    await clientForTask(taskId).tags.setForTask.mutate({ taskId, tagIds })
    setTaskTags((prev) => {
      const next = new Map(prev)
      next.set(taskId, tagIds)
      return next
    })
  }

  // Back/forward history: recording, mouse buttons, trackpad swipe.
  useNavHistoryInputs()

  // Global keyboard shortcuts (extracted — react-hotkeys + home-tab keydown listener)
  useAppShortcuts({
    projects,
    homePanel,
    selectedProjectId,
    visibleTabs,
    toFullIndex,
    toVisibleIndex,
    tabCycleOrder,
    setActiveTabIndex,
    setSelectedProjectId,
    reopenClosedTab,
    openTask,
    undo,
    redo,
    zenMode,
    setZenMode,
    explodeMode,
    setExplodeMode,
    openTaskIds,
    globalAgentPanelState,
    setGlobalAgentPanelState,
    agentStatusState,
    setAgentStatusState,
    isHomePanelEnabled,
    testsPanelEnabled
  })

  // Shortcut display strings (reactive to user customization)
  const projectScopedTabs = useTabStore((s) => s.projectScopedTabs)
  const explodeModeShortcut = useShortcutDisplay('explode-mode')
  const zenModeShortcut = useShortcutDisplay('zen-mode')
  const projectTabsShortcut = useShortcutDisplay('toggle-project-tabs')
  const newTempTaskShortcut = useShortcutDisplay('new-temp-task')
  const panelGitShortcut = useShortcutDisplay('panel-git')
  const panelEditorShortcut = useShortcutDisplay('panel-editor')
  const panelProcessesShortcut = useShortcutDisplay('panel-processes')
  const panelTestsShortcut = useShortcutDisplay('panel-tests')
  const panelAutomationsShortcut = useShortcutDisplay('panel-automations')
  const globalAgentPanelShortcut = useShortcutDisplay('global-agent-panel')
  const agentStatusPanelShortcut = useShortcutDisplay('agent-status-panel')
  const agentSessionId = selectedProjectId
    ? globalAgentPanelSessionId(selectedProjectId, globalAgentPanelState.sessionIndex)
    : null

  // The panel's session lives on the project's own hub (its HubScope in
  // AppSidePanels), so it is killed there too.
  const killAgentSession = useCallback(async (): Promise<void> => {
    if (agentSessionId)
      await clientForProject(selectedProjectId).pty.kill.mutate({ sessionId: agentSessionId })
  }, [agentSessionId, clientForProject, selectedProjectId])

  const handleAgentNewSession = useCallback(async () => {
    await killAgentSession()
    setGlobalAgentPanelState({ sessionIndex: (globalAgentPanelState.sessionIndex ?? 0) + 1 })
  }, [killAgentSession, globalAgentPanelState.sessionIndex, setGlobalAgentPanelState])

  const handleAgentModeChange = useCallback(
    async (nextMode: string) => {
      if (nextMode === agentMode) return
      await killAgentSession()
      setGlobalAgentPanelState({
        mode: nextMode,
        sessionIndex: (globalAgentPanelState.sessionIndex ?? 0) + 1
      })
    },
    [agentMode, killAgentSession, globalAgentPanelState.sessionIndex, setGlobalAgentPanelState]
  )

  // Floating agent panel: push context to main-process state machine.
  // All detach/reattach decisions happen in main; renderer just keeps ctx in sync.
  // With what the floating window needs to show it: the folder, the agent and the
  // hub that owns the project (another hub's session runs there, #183).
  const agentSessionCwd = defaultProjectRoot(projects.find((p) => p.id === selectedProjectId)) ?? ''
  useEffect(() => {
    void trpcClient.app.floatingAgent.setSessionId.mutate({
      sessionId: agentSessionId,
      cwd: agentSessionCwd,
      mode: agentMode,
      hubId: selectedProjectHubId
    })
  }, [agentSessionId, agentSessionCwd, agentMode, selectedProjectHubId, trpcClient])
  useEffect(() => {
    void trpcClient.app.floatingAgent.setPanelOpen.mutate({ isOpen: globalAgentPanelState.isOpen })
  }, [globalAgentPanelState.isOpen, trpcClient])
  useEffect(() => {
    void trpcClient.app.floatingAgent.setEnabled.mutate({
      enabled: globalAgentPanelState.floatingEnabled
    })
  }, [globalAgentPanelState.floatingEnabled, trpcClient])

  // Floating-global-agent-panel state for menu label + sidebar visibility.
  // Initial via getState query; live updates via the onState subscription (both
  // typed FloatingAgentState now — no client-side cast).
  // kind is narrowed from the typed payload's `string` to the panel's domain
  // union at this boundary (the meaningful values the UI branches on).
  const [floatingGlobalAgentPanelState, setFloatingGlobalAgentPanelState] = useState<{
    kind: FloatingStateKind
    mode: 'auto' | 'manual' | null
  }>({ kind: 'attached', mode: null })
  const floatingStateQuery = useQuery(trpc.app.floatingAgent.getState.queryOptions())
  const floatingStateData = floatingStateQuery.data
  // Apply each new query result, incl. one already cached at mount (adjusted while
  // rendering, not in an effect).
  const [appliedFloatingStateData, setAppliedFloatingStateData] =
    useState<typeof floatingStateData>(undefined)
  if (floatingStateData !== appliedFloatingStateData) {
    setAppliedFloatingStateData(floatingStateData)
    if (floatingStateData) {
      setFloatingGlobalAgentPanelState({
        kind: floatingStateData.kind as FloatingStateKind,
        mode: floatingStateData.mode
      })
    }
  }
  useSubscription(
    trpc.app.floatingAgent.onState.subscriptionOptions(undefined, {
      onData: (s) =>
        setFloatingGlobalAgentPanelState({ kind: s.kind as FloatingStateKind, mode: s.mode })
    })
  )

  // Embedded @slayzone/hub exhausted its restart backoff (slice 7).
  // Persistent toast (no auto-dismiss) — calm copy, since while the sidecar is
  // dark the app keeps running on the in-process server unaffected.
  useSubscription(
    trpc.notify.onEmbeddedServerFailed.subscriptionOptions(undefined, {
      onData: ({ attempts, message }) =>
        toast.error('Background server failed', {
          id: 'embedded-server-failed',
          duration: Infinity,
          description: `Gave up after ${attempts} restart attempts: ${message}. See Settings → Diagnostics for the server log.`
        })
    })
  )
  // Hide sidebar panel when manually detached (auto mode keeps panel visible to avoid layout flash).
  const hideSidebarPanel =
    floatingGlobalAgentPanelState.kind === 'detached' &&
    floatingGlobalAgentPanelState.mode === 'manual'

  // A closed task tab ends the browser views kept for it.
  useClosedTabsDropBrowsers()

  // Main↔renderer IPC subscriptions (extracted — close/open/toggle/settings + browser view wiring)
  useAppIpcListeners({
    closeTab,
    setActiveTabIndex,
    selectedProjectId,
    globalAgentPanelState,
    setGlobalAgentPanelState,
    agentStatusState,
    setAgentStatusState,
    projects,
    openProjectSettings,
    tasksMap
  })

  const handleCompleteTaskConfirm = async (): Promise<void> => {
    const { tabs: currentTabs, activeTabIndex } = useTabStore.getState()
    const activeTab = currentTabs[activeTabIndex]
    if (activeTab?.type !== 'task') return
    await completeAndCloseTask(activeTab.taskId)
  }

  // Scratch terminal
  const handleCreateScratchTerminal = useCallback(
    async (
      projectIdArg?: string,
      pressedAt?: number,
      earlyInput?: { bind: (sessionId: string) => void; cancel: () => void },
      /** Made in Slay Mode: shown there, its tab opened behind it (the tab keeps its agent). */
      inSlayMode?: boolean
    ): Promise<void> => {
      const projectId = projectIdArg ?? selectedProjectId
      if (!projectId) {
        earlyInput?.cancel()
        return
      }
      if (durationLocked) {
        earlyInput?.cancel()
        toast(PROJECT_LOCKED_TOAST)
        return
      }
      const project = projects.find((p) => p.id === projectId)
      const createStart = performance.now()
      // The project can belong to any hub (the rail is a cross-hub union), and a
      // task INSERT is FK-bound to it — so create on the hub that owns it, then
      // record the new id's hub before openTask scopes its tab.
      const projectHubId = getHubIdForProject(projectId)
      // Every caller fires and forgets, so a refused create is reported here; thrown,
      // it is an unhandled rejection and ⌘T just does nothing.
      const task = await getClientForHub(projectHubId, trpcClient)
        .task.create.mutate(
          scratchTaskInput(
            { id: projectId, columns_config: project?.columns_config ?? null },
            tasks
          )
        )
        .catch((err: unknown) => {
          earlyInput?.cancel()
          toast.error(
            `Couldn't create the temporary task: ${err instanceof Error ? err.message : String(err)}`
          )
          return null
        })
      if (!task) return
      if (projectHubId) useHubOwnershipStore.getState().noteTaskHub(task.id, projectHubId)
      recordDiagnosticsTimeline('temp_task_created', {
        taskId: task.id,
        taskCreateMs: Math.round(performance.now() - createStart),
        ...(pressedAt === undefined
          ? {}
          : { pressToCreatedMs: Math.round(performance.now() - pressedAt) })
      })
      trackTask(task.id, 'temporary_task_created')
      setTasks((prev) => insertCreatedRow(prev, task, 'start'))
      // In Slay Mode the keys follow its Task focus setting, not the tab behind it.
      if (!inSlayMode)
        setTerminalFocusRequests((prev) => ({ ...prev, [task.id]: (prev[task.id] ?? 0) + 1 }))
      const lookup = useTabStore.getState()._taskLookup
      useTabStore.setState({
        _taskLookup: { ...lookup, tasks: insertCreatedRow(lookup.tasks, task, 'start') }
      })
      // Brand-new task: its main terminal has no PTY yet, so skip the attach probe;
      // trace the open so the mount timeline covers tab open → terminal init.
      markSessionUnspawned(mainAgentSessionId(task))
      traceSessionOpen(mainAgentSessionId(task), pressedAt)
      earlyInput?.bind(mainAgentSessionId(task))
      // Show its terminal while the task page loads — the page is not on the path
      // to typing into the agent.
      if (project) markTerminalFirst(task, project)
      if (inSlayMode) {
        // A temporary task's tab IS its agent (`useTemporaryAgentLive`): open it, not
        // switched to, under Slay Mode, which shows the task the way a pick does.
        guardTaskOpen(task.id, (id) => useTabStore.getState().openTaskInBackground(id), project)
        showInSlayMode(task.id)
        return
      }
      openTask(task.id, project)
    },
    [
      selectedProjectId,
      projects,
      tasks,
      setTasks,
      openTask,
      guardTaskOpen,
      durationLocked,
      trpcClient,
      trackTask
    ]
  )

  // Expose a programmatic task-opener so domain UI (e.g. Manager sidebar) can open a task as a tab.
  useEffect(() => {
    ;(window as { __slayzone_openTask?: (taskId: string) => void }).__slayzone_openTask = (
      taskId: string
    ) => openTask(taskId)
    return () => {
      delete (window as { __slayzone_openTask?: (taskId: string) => void }).__slayzone_openTask
    }
  }, [openTask])

  // New temporary task: the renderer handles its own keydown (no main → hub →
  // renderer relay on the critical path); the native menu accelerator stays as the
  // fallback for input the page does not see. One press may arrive by both paths.
  const [newTempTaskGate] = useState(() => createTriggerDedupe(MENU_RELAY_DEDUPE_MS))
  const triggerNewTempTask = (path: TriggerPath): void => {
    const pressedAt = performance.now()
    if (!newTempTaskGate.accept(path, pressedAt)) return
    // In Slay Mode: in the project of the task it shows (none shown: the selected
    // one), and shown there. Its keys stay Slay Mode's until it shows the task.
    if (getSlayModeState().open) {
      const shownId = slayModeShownTaskId()
      const shownProjectId = shownId ? tasks.find((t) => t.id === shownId)?.project_id : undefined
      void handleCreateScratchTerminal(shownProjectId, pressedAt, undefined, true)
      return
    }
    // Keys typed right after the press belong to the NEW terminal: never let them
    // reach whatever had focus (another agent — an Enter would submit its prompt).
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    // …and hold them until that terminal exists (it takes them as it focuses).
    const earlyInput = startEarlyInputCapture()
    void handleCreateScratchTerminal(undefined, pressedAt, earlyInput)
  }
  const newTempTaskKeys = useShortcutStore(
    (s) => resolveShortcutKeys(s.overrides, 'new-temp-task') ?? ''
  )
  const isRecordingShortcut = useShortcutStore((s) => s.isRecording)
  useGuardedHotkeys(
    newTempTaskKeys,
    (e) => {
      e.preventDefault()
      triggerNewTempTask('keydown')
    },
    { enableOnFormTags: true, enabled: !isRecordingShortcut && newTempTaskKeys !== '' }
  )
  useClientHostEvent('new-temporary-task', () => triggerNewTempTask('menu'))

  // Task handlers
  const handleTaskCreated = (task: Task): void => {
    setTasks((prev) => insertCreatedRow(prev, task, 'start'))
    useDialogStore.getState().closeCreateTask()
  }

  const handleTaskCreatedAndOpen = (task: Task): void => {
    setTasks((prev) => insertCreatedRow(prev, task, 'start'))
    useDialogStore.getState().closeCreateTask()
    setTerminalFocusRequests((prev) => ({ ...prev, [task.id]: (prev[task.id] ?? 0) + 1 }))
    const lookup = useTabStore.getState()._taskLookup
    useTabStore.setState({
      _taskLookup: { ...lookup, tasks: insertCreatedRow(lookup.tasks, task, 'start') }
    })
    // Pass project override — guardTaskOpen can't resolve from stale `tasks` closure.
    openTask(
      task.id,
      projects.find((p) => p.id === task.project_id)
    )
  }

  const handleTerminalFocusRequestHandled = useCallback(
    (taskId: string, requestId: number): void => {
      setTerminalFocusRequests((prev) => {
        if ((prev[taskId] ?? 0) !== requestId) return prev
        const next = { ...prev }
        delete next[taskId]
        return next
      })
    },
    []
  )

  const handleTaskUpdated = (task: Task): void => {
    updateTask(task)
    useDialogStore.getState().closeEditTask()
  }

  const handleConvertTask = useCallback(
    async (task: Task, title?: string): Promise<Task> => {
      const project = useTabStore
        .getState()
        ._taskLookup.projects.find((item) => item.id === task.project_id)
      const converted = await clientForTask(task.id).task.update.mutate(
        keepScratchTaskInput(task.id, project?.columns_config, title)
      )
      updateTask(converted)
      return converted
    },
    [updateTask, clientForTask]
  )

  // The dialog already ran `deleteTask` (onDeleteTask) and only calls this once the
  // task is gone; deleting again here would erase twice and report a false failure.
  const handleTaskDeleted = (): void => {
    useDialogStore.getState().closeDeleteTask()
  }
  // Stable: handed to every board card, so a new identity re-renders all of them.
  const handleTaskClick = useStableCallback((task: Task): void => {
    openTask(task.id)
  })
  // Stable: the test-seam effect below installs it, and every board card gets it.
  const handleTaskMove = useStableCallback(
    (taskId: string, newColumnId: string, targetIndex: number): void => {
      moveTask(taskId, newColumnId, targetIndex, getViewConfig(filter).groupBy)
    }
  )
  const handleTaskBulkMove = (
    taskIds: string[],
    newColumnId: string,
    targetIndex: number
  ): void => {
    bulkMove(taskIds, newColumnId, targetIndex, getViewConfig(filter).groupBy)
  }
  const handleSidebarTaskMove = (
    taskId: string,
    newColumnId: string,
    targetIndex: number,
    groupBy: 'none' | 'status' | 'priority'
  ): void => {
    moveTask(taskId, newColumnId, targetIndex, groupBy)
  }

  useEffect(() => {
    ;(
      window as {
        __slayzone_moveTaskForTest?: (
          taskId: string,
          newColumnId: string,
          targetIndex: number
        ) => void
      }
    ).__slayzone_moveTaskForTest = handleTaskMove
    return () => {
      delete (
        window as {
          __slayzone_moveTaskForTest?: (
            taskId: string,
            newColumnId: string,
            targetIndex: number
          ) => void
        }
      ).__slayzone_moveTaskForTest
    }
  }, [handleTaskMove])

  // Test seam: the bulk context-menu actions (undoable wrappers, as the menu calls
  // them) + undo, so a multi-hub spec can drive a cross-hub selection directly.
  useEffect(() => {
    const w = window as { __slayzone_bulkTaskActionsForTest?: unknown }
    w.__slayzone_bulkTaskActionsForTest = {
      update: bulkContextMenuUpdate,
      archive: archiveTasks,
      delete: bulkDelete,
      undo
    }
    return () => {
      delete w.__slayzone_bulkTaskActionsForTest
    }
  }, [bulkContextMenuUpdate, archiveTasks, bulkDelete, undo])

  const { visibleAuthFailures, reconnectAuthFailure, dismissAuthFailures } = useAuthFailureBanner(
    settingsViewOpen,
    selectedProjectId,
    projects,
    openProjectSettings
  )

  const handleProjectCreated = (project: Project, context: ProjectCreationContext): void => {
    setProjects((prev) => insertCreatedRow(prev, project, 'end'))
    setSelectedProjectId(project.id)
    useDialogStore.getState().closeCreateProject()
    if (context.startMode === 'github' || context.startMode === 'linear')
      openProjectSettings(project, {
        initialTab: 'integrations',
        integrationOnboardingProvider: context.startMode
      })
  }

  const handleProjectUpdated = (project: Project): void => {
    updateProject(project)
    validateProjectPath(project)
  }

  const handleProjectNameSave = async (): Promise<void> => {
    if (!selectedProjectId) return
    const trimmed = projectNameValue.trim()
    if (!trimmed) {
      const p = projects.find((p) => p.id === selectedProjectId)
      if (p) setProjectNameValue(p.name)
      return
    }
    const project = projects.find((p) => p.id === selectedProjectId)
    if (project && trimmed !== project.name) {
      try {
        const updated = await clientForProject(selectedProjectId).projects.update.mutate({
          id: selectedProjectId,
          name: trimmed,
          color: project.color
        })
        updateProject(updated)
      } catch {
        if (project) setProjectNameValue(project.name)
      }
    }
  }

  const handleProjectNameKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleProjectNameSave()
      projectNameInputRef.current?.blur()
    } else if (e.key === 'Escape') {
      const p = projects.find((p) => p.id === selectedProjectId)
      if (p) setProjectNameValue(p.name)
      projectNameInputRef.current?.blur()
    }
  }

  const handleProjectDeleted = (): void => {
    if (deletingProject) {
      const { open, route } = useSettingsViewStore.getState()
      if (open && route.kind === 'project' && route.projectId === deletingProject.id)
        closeSettings()
      deleteProject(deletingProject.id, selectedProjectId, setSelectedProjectId)
      useDialogStore.getState().closeDeleteProject()
    }
  }
  const handleSidebarSelectProject = (projectId: string, opts?: { home?: boolean }): void => {
    trackProject(projectId, 'project_switched')
    useTabStore.getState().selectProject(projectId, opts)
    // A project's 🏠 shows its dashboard (docs/plans/spaces-and-views.md), on the project.
    if (opts?.home) useTabStore.getState().openProjectView(projectId)
  }
  const handleOpenSettings = (): void => openSettings()
  // `open-settings` and `open-project-settings` → the Settings view.
  useEffect(() => installSettingsEventBridge({ projects: true }), [])

  // What a view's task pages and panels read: the board, a task page's actions, the
  // selected project's folder. Shared by the Home tab's view and Slay Mode.
  const withViewContexts = (children: React.ReactNode): React.JSX.Element => (
    <BoardDataContext value={tasksData}>
      <TaskPageActionsContext
        value={{
          onArchiveTask: archiveTask,
          onDeleteTask: deleteTask,
          onSetTaskPinned: setTaskPinned,
          onConvertTask: handleConvertTask
        }}
      >
        <ViewBoardContext value={viewBoard}>
          <ViewProjectPathContext
            value={{
              projectId: selectedProjectId,
              // Only a confirmed answer about the selected project's current folder.
              missing: selectedProjectPathMissing === true,
              refused: selectedProjectPathMissing === true && projectPathRefused,
              fix: handleFixProjectPath
            }}
          >
            {children}
          </ViewProjectPathContext>
        </ViewBoardContext>
      </TaskPageActionsContext>
    </BoardDataContext>
  )
  // Slay Mode's queue and Settings › Slay Mode's counts: the board, across hubs.
  const slayModeBoard = {
    tasks,
    projects,
    tags,
    taskTags,
    blockedTaskIds,
    sessionTaskIds: activeAgentTaskIds
  }
  // Slay Mode's Triage mode: an action goes to the task's own hub, its answer onto the board.
  const triageHubs = { hubIdOf: (taskId: string) => hubIdByTask.get(taskId) ?? null, updateTask }
  const slayModeTriage = {
    triage: useTriageAction(triageHubs),
    undo: useTriageUndo(triageHubs)
  }

  const renderHome = (isViewActive: boolean, isHomeTabActive: boolean): React.JSX.Element =>
    // The Home tab shows the active view (docs/plans/spaces-and-views.md); none: the board.
    activeViewId ? (
      withViewContexts(
        <ViewPage viewId={activeViewId} isActive={isViewActive && isHomeTabActive} />
      )
    ) : (
      <HomeDetail
        durationLocked={durationLocked}
        selectedProject={selectedProject}
        selectedProjectId={selectedProjectId}
        projects={projects}
        projectsLoaded={loadedHubIds.size > 0}
        refreshData={refreshData}
        isRefreshing={isRefreshing}
        refreshErrors={refreshErrors}
        updateProject={updateProject}
        updateTask={updateTask}
        projectNameInputRef={projectNameInputRef}
        projectNameValue={projectNameValue}
        setProjectNameValue={setProjectNameValue}
        handleProjectNameSave={handleProjectNameSave}
        handleProjectNameKeyDown={handleProjectNameKeyDown}
        projectPathMissing={projectPathMissing}
        projectPathRefused={projectPathRefused}
        handleFixProjectPath={handleFixProjectPath}
        filter={filter}
        setFilter={setFilter}
        projectTags={projectTags}
        homePanel={homePanel}
        homePanelConfig={homePanelConfig}
        isHomePanelEnabled={isHomePanelEnabled}
        panelSizes={panelSizes}
        updatePanelSizes={updatePanelSizes}
        resetPanelSize={resetPanelSize}
        testsPanelEnabled={testsPanelEnabled}
        testGroupBy={testGroupBy}
        isViewActive={isViewActive}
        isHomeTabActive={isHomeTabActive}
        tasks={tasks}
        displayTasks={displayTasks}
        taskTags={taskTags}
        blockedTaskIds={blockedTaskIds}
        handleTaskMove={handleTaskMove}
        handleTaskBulkMove={handleTaskBulkMove}
        reorderTasks={reorderTasks}
        handleTaskClick={handleTaskClick}
        handleTaskTagsChange={handleTaskTagsChange}
        contextMenuUpdate={contextMenuUpdate}
        bulkContextMenuUpdate={bulkContextMenuUpdate}
        clearBlockers={clearBlockers}
        archiveTask={archiveTask}
        deleteTask={deleteTask}
        bulkDelete={bulkDelete}
        archiveTasks={archiveTasks}
        activeAgentTaskIds={activeAgentTaskIds}
        shutdownAgentForTask={shutdownAgentForTask}
        pauseAgentForTask={pauseAgentForTask}
        globalAgentPanelState={globalAgentPanelState}
        agentStatusState={agentStatusState}
        openProjectSettings={openProjectSettings}
        panelGitShortcut={panelGitShortcut}
        panelEditorShortcut={panelEditorShortcut}
        panelProcessesShortcut={panelProcessesShortcut}
        panelTestsShortcut={panelTestsShortcut}
        panelAutomationsShortcut={panelAutomationsShortcut}
      />
    )

  const headerHidden = sidebarView === 'tree'
  // Tree view: align with the top icon row.
  // Projects rail: align horizontally with project cards + vertically with the
  //   TabBar (default x=10 sits near the rail's icon center at ~36px).
  useEffect(() => {
    const pos = sidebarView === 'tree' ? { x: 22, y: 20 } : { x: 9, y: 15 }
    void trpcClient.app.window.setTrafficLightPosition.mutate({ pos })
  }, [sidebarView, trpcClient])
  // The macOS window buttons: shown as the sidebar wants (zen mode, auto-hide), and hidden
  // while Slay Mode covers the window — its title sits where they would be. Settings opened
  // over Slay Mode gets them back.
  const slayModeOpen = useSlayMode((s) => s.open)
  const [sidebarWindowButtons, setSidebarWindowButtons] = useState(true)
  const windowButtonsVisible = sidebarWindowButtons && (!slayModeOpen || settingsViewOpen)
  useEffect(() => {
    void trpcClient.app.window.setWindowButtonVisibility.mutate({ visible: windowButtonsVisible })
  }, [windowButtonsVisible, trpcClient])
  const activePtyCount = usePtyStatus().size
  const tabBarRightContent = (
    <div className="flex items-center gap-1">
      <BoostPill />
      <div className="w-4" />
      <UsagePopover data={usageData} onRefresh={refreshUsage} />
      <div className="w-4" />
      <AppHeaderActions
        compact
        projectScopedTabs={projectScopedTabs}
        projectTabsShortcut={projectTabsShortcut}
        zenMode={zenMode}
        setZenMode={setZenMode}
        zenModeShortcut={zenModeShortcut}
        explodeMode={explodeMode}
        setExplodeMode={setExplodeMode}
        explodeModeShortcut={explodeModeShortcut}
        openTaskIds={openTaskIds}
        selectedProjectId={selectedProjectId}
        durationLocked={durationLocked}
        handleCreateScratchTerminal={handleCreateScratchTerminal}
        newTempTaskShortcut={newTempTaskShortcut}
        agentStatusState={agentStatusState}
        setAgentStatusState={setAgentStatusState}
        attentionTaskIds={unreadTaskIds}
        agentStatusPanelShortcut={agentStatusPanelShortcut}
        globalAgentPanelState={globalAgentPanelState}
        setGlobalAgentPanelState={setGlobalAgentPanelState}
        globalAgentPanelShortcut={globalAgentPanelShortcut}
        updateVersion={updateVersion}
        updateDownloadPercent={updateDownloadPercent}
      />
    </div>
  )
  const toolbarMoreItems = treeToolbarMoreItems({
    explodeMode,
    setExplodeMode,
    openTaskIds,
    activePtyCount,
    globalAgentPanelState,
    setGlobalAgentPanelState,
    selectedProjectId,
    agentStatusState,
    setAgentStatusState,
    idleTasks,
    updateVersion
  })

  return (
    <AppearanceProvider settingsRevision={settingsRevision}>
      <AppRefs
        data={{ tasks, projects, tags, hubIdByTask }}
        openTask={openTask}
        openTaskInBackground={openTaskInBackground}
        openExternal={(url) => void trpcClient.app.shell.openExternal.mutate({ url })}
      >
        <SidebarProvider defaultOpen={true}>
          <div id="app-shell" className="relative h-full w-full flex">
            <HubTaskEvents
              openTask={openTask}
              openTaskInBackground={openTaskInBackground}
              guardTaskOpen={guardTaskOpen}
            />
            <ComputerListFresh />
            {/* Views' Notify me: desktop notifications for their tasks' reports. */}
            <ViewNotifier board={viewBoard} />
            {/* …and for a Pull requests view: a PR newly needing my review or returned to me. */}
            <ReviewNotifier />
            {/* …and for a Triage view: a task newly in triage. */}
            <TriageNotifier
              tasks={tasks}
              projects={projects}
              loaded={
                registeredHubIds.size > 0 &&
                [...registeredHubIds].every((hubId) => loadedHubIds.has(hubId))
              }
              onRaise={() => void trpcClient.app.window.raise.mutate().catch(() => undefined)}
            />
            {/* A file shared with the user on its own (T-100): opened from Shared. */}
            <SharedArtifactDialog
              artifactId={sharedArtifactId}
              onClose={() => setSharedArtifactId(null)}
            />
            <AppSidebar
              projects={projects}
              tasks={tasks}
              selectedProjectId={selectedProjectId}
              onSelectProject={handleSidebarSelectProject}
              onProjectSettings={(project) => openProjectSettings(project)}
              onSettings={handleOpenSettings}
              onManageSpaces={() => openSettings({ kind: 'prefs', page: 'spaces' })}
              onLeaderboard={() => {
                useTabStore.getState().setActiveView('leaderboard')
              }}
              leaderboardButtonSlot={(button) => (
                <LeaderboardNudge
                  onOpen={() => useTabStore.getState().setActiveView('leaderboard')}
                >
                  {button}
                </LeaderboardNudge>
              )}
              onUsageAnalytics={() => {
                useTabStore.getState().setActiveView('usage-analytics')
              }}
              onTaskClick={openTask}
              onCloseTab={closeTabByTaskId}
              onCloseTabAndShutdownAgent={(id) => {
                closeTabByTaskId(id)
                void shutdownAgentForTask(id)
              }}
              onOpenTaskInBackground={(id) => useTabStore.getState().openTaskInBackground(id)}
              onCreateTemporaryTask={(projectId) => {
                void handleCreateScratchTerminal(projectId)
              }}
              zenMode={zenMode}
              onboardingChecklist={onboardingChecklist}
              onSetWindowButtonVisibility={setSidebarWindowButtons}
              convexConfigured={leaderboardAuth.configured}
              feedbackSlot={
                <ConvexScope>
                  <FeedbackDialog
                    open={feedbackOpen}
                    onOpenChange={(open) =>
                      open
                        ? useDialogStore.getState().openFeedback()
                        : useDialogStore.getState().closeFeedback()
                    }
                    // The tree toolbar's More menu opens it; only the rail shows the icon.
                    showTrigger={headerHidden === false}
                  />
                </ConvexScope>
              }
              sharedSlot={(placement) => (
                <SharedArtifactsButton {...placement} onOpenArtifact={setSharedArtifactId} />
              )}
              keyRecorder={KeyRecorder}
              sessionTaskIds={activeAgentTaskIds}
              idleByProject={idleByProject}
              onReorderProjects={reorderProjects}
              onTaskReorder={reorderTasks}
              onTaskMove={handleSidebarTaskMove}
              onTaskReparent={reparentTask}
              onTaskBulkReparent={bulkReparent}
              onTaskFieldUpdate={(taskId, updates) => {
                void rawContextMenuUpdate(taskId, updates)
              }}
              onTaskBulkFieldUpdate={(taskIds, updates) => {
                void rawBulkContextMenuUpdate(taskIds, updates)
              }}
              onSetTasksPinned={setTasksPinned}
              onSetCollapsed={setTaskCollapsed}
              onPinnedReorder={reorderPinnedTasks}
              onSetProjectStarred={setProjectStarred}
              taskProgress={taskProgress}
              doneTaskIds={doneTaskIds}
              columnsByProjectId={columnsByProjectId}
              tags={tags}
              taskTags={taskTags}
              blockedTaskIds={blockedTaskIds}
              taskStatusLines={reportDigest.statusLines}
              toolbarMoreItems={toolbarMoreItems}
              usageSlot={<UsagePopover data={usageData} onRefresh={refreshUsage} compact />}
              statusSlot={<StartupProgressStatus />}
              updateState={
                updateDownloadPercent != null
                  ? { phase: 'downloading', percent: updateDownloadPercent, version: updateVersion }
                  : updateVersion
                    ? {
                        phase: 'ready',
                        version: updateVersion,
                        onRestart: () => void getClientHost().call('update.restart')
                      }
                    : null
              }
              taskContextMenuRender={(task, child) => (
                <TaskContextMenu
                  task={task}
                  projects={projects}
                  columns={columnsByProjectId.get(task.project_id) ?? null}
                  tags={tags.filter((t) => t.project_id === task.project_id)}
                  taskTagIds={taskTags.get(task.id) ?? []}
                  isBlocked={blockedTaskIds.has(task.id)}
                  onUpdateTask={contextMenuUpdate}
                  onArchiveTask={archiveTask}
                  onDeleteTask={deleteTask}
                  onTaskTagsChange={handleTaskTagsChange}
                  onTagCreated={(tag) => setTags((prev) => [...prev, tag])}
                  onShutdownAgent={
                    activeAgentTaskIds.has(task.id)
                      ? () => shutdownAgentForTask(task.id)
                      : undefined
                  }
                  onPauseAgent={
                    activeAgentTaskIds.has(task.id) ? () => pauseAgentForTask(task.id) : undefined
                  }
                  isPinned={!!task.pinned}
                  onTogglePin={() => setTaskPinned(task.id, !task.pinned)}
                >
                  {child}
                </TaskContextMenu>
              )}
              taskBulkContextMenuRender={(taskIds, child) => {
                const idSet = new Set(taskIds)
                const selectedTasks = tasks.filter((t) => idSet.has(t.id))
                const firstProjectId = selectedTasks[0]?.project_id
                const allSameProject =
                  !!firstProjectId && selectedTasks.every((t) => t.project_id === firstProjectId)
                return (
                  <BulkTaskContextMenu
                    taskIds={taskIds}
                    tasks={selectedTasks}
                    projects={projects}
                    tags={allSameProject ? tags.filter((t) => t.project_id === firstProjectId) : []}
                    taskTagsMap={taskTags}
                    onBulkUpdate={bulkContextMenuUpdate}
                    onBulkArchive={archiveTasks}
                    onBulkDelete={bulkDelete}
                    onTaskTagsChange={handleTaskTagsChange}
                  >
                    {child}
                  </BulkTaskContextMenu>
                )
              }}
            />

            <div
              id="right-column"
              // A page released by Slay Mode can remount its chat in the active tab
              // underneath. Keep its effects alive without letting it take the keys.
              inert={slayModeOpen || undefined}
              // No frame around the main area: it meets the sidebar (and the window's
              // edges) in a clean cut.
              className="relative flex-1 flex min-w-0 bg-sidebar"
            >
              {/* The window drags from the top edge (over the main area's 16px top frame). */}
              {headerHidden && (
                <div aria-hidden className="absolute inset-x-0 top-0 h-2 window-drag-region" />
              )}
              <div id="right-main" className="flex-1 flex flex-col min-w-0 min-h-0">
                {!headerHidden && (
                  <div className={zenMode || sidebarAutoHide ? 'pl-16' : ''}>
                    <AppTabBar
                      hideTabs={explodeMode}
                      tabs={visibleTabs}
                      toVisibleIndex={toVisibleIndex}
                      activeView={activeView}
                      projectColors={taskProjectColors}
                      worktreeColors={taskWorktreeColors}
                      mainSessionIds={mainSessionIds}
                      taskProgress={taskProgress}
                      doneTaskIds={doneTaskIds}
                      unreadTaskIds={unreadTaskIds}
                      onTabClick={(i) => setActiveTabIndex(toFullIndex(i))}
                      onTabClose={(i) => closeTab(toFullIndex(i))}
                      onTabReorder={(from, to) => reorderTabs(toFullIndex(from), toFullIndex(to))}
                      onTabRename={async (taskId, title) => {
                        const t = await clientForTask(taskId).task.update.mutate({
                          id: taskId,
                          title
                        })
                        updateTask(t)
                      }}
                      leftContent={
                        showContextManager || explodeMode ? (
                          <>
                            {showContextManager && (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <div
                                    className={cn(
                                      'relative ml-1 flex items-center gap-1.5 h-7 px-3 rounded-md cursor-pointer transition-colors select-none flex-shrink-0',
                                      'hover:bg-accent/80 dark:hover:bg-accent/50',
                                      'border',
                                      activeView === 'context'
                                        ? 'bg-tab-active border-border'
                                        : 'border-transparent text-muted-foreground dark:text-muted-foreground'
                                    )}
                                    onClick={() =>
                                      useTabStore
                                        .getState()
                                        .setActiveView(
                                          activeView === 'context' ? 'tabs' : 'context'
                                        )
                                    }
                                  >
                                    <BookOpen className="size-3.5" />
                                    {staleSkillCount > 0 && (
                                      <span
                                        aria-label={`${staleSkillCount} stale skill${staleSkillCount === 1 ? '' : 's'}`}
                                        data-testid="context-manager-stale-dot"
                                        className="absolute top-1 right-1 w-2 h-2 rounded-full bg-amber-500"
                                      />
                                    )}
                                  </div>
                                </TooltipTrigger>
                                <TooltipContent side="bottom" className="text-xs">
                                  {staleSkillCount > 0
                                    ? `Context Manager (${staleSkillCount} stale)`
                                    : 'Context Manager'}
                                </TooltipContent>
                              </Tooltip>
                            )}
                            {explodeMode && (
                              <div className="ml-2 text-sm text-muted-foreground select-none flex-shrink-0">
                                {visibleTaskCount} {visibleTaskCount === 1 ? 'task' : 'tasks'}
                              </div>
                            )}
                            {explodeMode && explodeGridTaskIds.tray.length > 0 && (
                              <ExplodeMinimizedTray
                                taskIds={explodeGridTaskIds.tray}
                                titleFor={(id) => tasksMap.get(id)?.title ?? 'Untitled'}
                                onRestore={restoreExplodeTask}
                                onRestoreAll={restoreAllExplodeTasks}
                              />
                            )}
                          </>
                        ) : undefined
                      }
                      rightContent={tabBarRightContent}
                    />
                  </div>
                )}

                <div id="content-wrapper" className="flex-1 min-h-0 flex">
                  <div
                    id="main-area"
                    // No padding in normal mode: each content region owns its own 16px
                    // frame (TaskDetailPage's header/#task-panels, #home-detail below), so
                    // the focused-panel glow renders INSIDE its scroll box instead of being
                    // cropped here. Explode keeps p-4 (its minis frame themselves).
                    className={cn(
                      'flex-1 min-w-0 min-h-0 bg-surface-0 flex flex-col overflow-hidden gap-2',
                      explodeMode ? 'p-4' : ''
                    )}
                  >
                    {/* One banner per hub whose connection has a problem. Same 16px
                    frame rule as the integrations banner below. */}
                    <HubIssueBanners className={cn(!explodeMode && 'mx-4 mt-4')} />
                    {visibleAuthFailures.length > 0 ? (
                      <div
                        data-testid="integrations-auth-failure-banner"
                        // Owns its 16px frame in normal mode (mirrors #main-area's
                        // `explodeMode ? 'p-4' : ''`); explode already pads via p-4.
                        className={cn(
                          'flex items-center gap-2 rounded-md border border-destructive/20 bg-destructive/10 px-3 py-1.5 text-xs text-destructive',
                          !explodeMode && 'mx-4 mt-4'
                        )}
                      >
                        <AlertTriangle className="size-3.5 shrink-0" />
                        <button
                          type="button"
                          onClick={reconnectAuthFailure}
                          className="flex-1 text-left hover:underline"
                          title={visibleAuthFailures
                            .map(
                              (f) => `${f.connection.provider}: ${f.connection.auth_error ?? ''}`
                            )
                            .join('\n')}
                        >
                          {visibleAuthFailures.length === 1
                            ? authFailureText(visibleAuthFailures[0].connection)
                            : `${visibleAuthFailures.length} integrations need re-authentication — click to reconnect`}
                        </button>
                        <button
                          type="button"
                          onClick={dismissAuthFailures}
                          className="text-destructive/70 hover:text-destructive"
                          aria-label="Dismiss"
                        >
                          ×
                        </button>
                      </div>
                    ) : null}
                    <div className="flex-1 min-h-0 flex overflow-hidden">
                      <div
                        ref={explodeGridRef}
                        className={cn(
                          'flex-1 min-w-0 min-h-0 rounded-lg overflow-hidden relative',
                          explodeMode ? 'p-1' : ''
                        )}
                        // Drag-to-swap drop side, in the CAPTURE phase on the grid rather
                        // than per cell: `Terminal.tsx` attaches a `dragover` listener that
                        // calls stopPropagation() unconditionally (it owns file-drop-to-
                        // paste-path), so a bubbling handler on the cell never fires over
                        // terminal content — most of a cell, all of a full-height one.
                        // Gated on our own mime so file/text drags still reach the terminal.
                        onDragOverCapture={
                          explodeMode
                            ? (e) => {
                                if (!e.dataTransfer.types.includes(EXPLODE_DRAG_TYPE)) return
                                e.preventDefault()
                                e.dataTransfer.dropEffect = 'move'
                              }
                            : undefined
                        }
                        onDropCapture={
                          explodeMode
                            ? (e) => {
                                if (!e.dataTransfer.types.includes(EXPLODE_DRAG_TYPE)) return
                                const from = e.dataTransfer.getData(EXPLODE_DRAG_TYPE)
                                // In capture phase `e.target` is still the deepest node (the
                                // terminal), so walk up to whichever cell owns it.
                                const cell = (e.target as HTMLElement | null)?.closest?.(
                                  '[data-explode-task-id]'
                                )
                                const to = cell?.getAttribute('data-explode-task-id')
                                e.preventDefault()
                                e.stopPropagation()
                                if (from && to && from !== to) swapExplodeTasks(from, to)
                              }
                            : undefined
                        }
                      >
                        <TabPanes
                          tabs={tabs}
                          activeView={activeView}
                          covered={slayModeOpen}
                          explodeMode={explodeMode}
                          focusedExplodeTaskId={focusedExplodeTaskId}
                          explodeRects={explodeRects}
                          onMinimizeExplodeTask={minimizeExplodeTask}
                          toVisibleIndex={toVisibleIndex}
                          hubIdByTask={hubIdByTask}
                          defaultHubId={defaultHubId}
                          selectedProjectHubId={selectedProjectHubId}
                          tasksMap={tasksMap}
                          projectsMap={projectsMap}
                          zenMode={zenMode}
                          settingsRevision={settingsRevision}
                          terminalFocusRequests={terminalFocusRequests}
                          isSidePanelResizing={isSidePanelResizing}
                          renderHome={renderHome}
                          onBack={goBack}
                          onTaskUpdated={updateTask}
                          onArchiveTask={archiveTask}
                          onDeleteTask={deleteTask}
                          onSetTaskPinned={setTaskPinned}
                          onNavigateToTask={openTaskRef}
                          onConvertTask={handleConvertTask}
                          onCloseTab={closeTabByTaskId}
                          onTerminalFocusRequestHandled={handleTerminalFocusRequestHandled}
                        />
                        {activeView === 'leaderboard' && (
                          <div className="absolute inset-0 z-20">
                            <Suspense fallback={null}>
                              <LeaderboardPage auth={leaderboardAuth} />
                            </Suspense>
                          </div>
                        )}
                        {activeView === 'usage-analytics' && (
                          <div className="absolute inset-0 z-20">
                            <Suspense fallback={null}>
                              <UsageAnalyticsPage onTaskClick={openTask} />
                            </Suspense>
                          </div>
                        )}
                        {activeView === 'context' && (
                          <div className="absolute inset-0 z-20">
                            <Suspense fallback={null}>
                              <ContextManagerPage
                                selectedProjectId={selectedProjectId}
                                projectPath={
                                  defaultProjectRoot(
                                    projects.find((p) => p.id === selectedProjectId)
                                  ) ?? undefined
                                }
                                projectName={projects.find((p) => p.id === selectedProjectId)?.name}
                                onBack={() => useTabStore.getState().setActiveView('tabs')}
                              />
                            </Suspense>
                          </div>
                        )}
                      </div>

                      <AppSidePanels
                        agentSessionId={agentSessionId}
                        globalAgentPanelMounted={globalAgentPanelMounted}
                        hideSidebarPanel={hideSidebarPanel}
                        globalAgentPanelState={globalAgentPanelState}
                        setGlobalAgentPanelState={setGlobalAgentPanelState}
                        isSidePanelResizing={isSidePanelResizing}
                        setIsSidePanelResizing={setIsSidePanelResizing}
                        projects={projects}
                        selectedProjectId={selectedProjectId}
                        selectedProjectHubId={selectedProjectHubId}
                        agentMode={agentMode}
                        handleAgentNewSession={handleAgentNewSession}
                        handleAgentModeChange={handleAgentModeChange}
                        floatingState={floatingGlobalAgentPanelState.kind}
                        agentStatusState={agentStatusState}
                        setAgentStatusState={setAgentStatusState}
                        idleTasks={idleTasks}
                        openTask={openTask}
                        handleDismissIdle={handleDismissIdle}
                        columnsByProjectId={columnsByProjectId}
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Slay Mode: the waiting tasks one after another, full-window under Settings. */}
            {/* Unfocus (⇧Esc): every panel unfocused, single keys act on the task. */}
            {withViewContexts(<UnfocusHost board={slayModeBoard} />)}

            {withViewContexts(
              <SlayModeHost
                board={slayModeBoard}
                triage={slayModeTriage}
                usage={<UsagePopover data={usageData} onRefresh={refreshUsage} align="start" />}
                spaceMenu={(waitingIn) => (
                  <SlayModeSpaceMenu
                    waitingIn={waitingIn}
                    onManageSpaces={() => openSettings({ kind: 'prefs', page: 'spaces' })}
                  />
                )}
              />
            )}

            {/* `slay tasks browser` for the browser tabs no panel shows (parked, kept live). */}
            <KeptBrowserRelays />

            {/* Full-window Settings: covers sidebar + tab bar, panes stay mounted below. */}
            {settingsViewOpen && (
              <Suspense fallback={null}>
                {/* Settings › Views names the views' projects and picks from them;
                  Settings › Slay Mode counts the waiting tasks. */}
                <ViewBoardContext value={viewBoard}>
                  <SlayModeBoardContext value={slayModeBoard}>
                    <SettingsView
                      appBadgeProjects={projects}
                      projects={projects}
                      projectHost={{
                        onUpdated: handleProjectUpdated,
                        groupBy: testGroupBy,
                        onGroupByChange: setTestGroupBy,
                        renderTemplatesTab: (projectId) => (
                          <TemplatesSettingsTab projectId={projectId} />
                        )
                      }}
                    />
                  </SlayModeBoardContext>
                </ViewBoardContext>
              </Suspense>
            )}

            <ActiveTabSync
              tabs={tabs}
              tasksMap={tasksMap}
              selectedProjectId={selectedProjectId}
              activeView={activeView}
              projects={projects}
              taskCount={tasks.length}
              displayTaskCount={displayTasks.length}
              selectedProjectPathMissing={selectedProjectPathMissing}
            />
            {/* Moves of tasks to another hub: progress, pause/resume, resumed at start; read again
                when a hub pushes a change or reconnects, not on board changes. */}
            <TaskMovesPanel
              hubIds={[...registeredHubIds]}
              hubName={(hubId) => fed?.hubs.find((h) => h.id === hubId)?.label ?? hubId}
              projectName={(projectId) => projects.find((p) => p.id === projectId)?.name}
            />
            <AppDialogs
              shouldMount={shouldMount}
              createTaskOpen={createTaskOpen}
              handleTaskCreated={handleTaskCreated}
              handleTaskCreatedAndOpen={handleTaskCreatedAndOpen}
              createTaskDialogDraft={createTaskDialogDraft}
              projectTags={projectTags}
              setTags={setTags}
              editingTask={editingTask}
              handleTaskUpdated={handleTaskUpdated}
              deletingTask={deletingTask}
              handleDeleteTask={deleteTask}
              handleTaskDeleted={handleTaskDeleted}
              createProjectOpen={createProjectOpen}
              handleProjectCreated={handleProjectCreated}
              handleProjectUpdated={handleProjectUpdated}
              deletingProject={deletingProject}
              handleProjectDeleted={handleProjectDeleted}
              groupSettingsTarget={groupSettingsTarget}
              searchOpen={searchOpen}
              tasks={tasks}
              projects={projects}
              closedTabs={closedTabs}
              openTaskTabs={tabs.filter(
                (t): t is Extract<typeof t, { type: 'task' }> => t.type === 'task'
              )}
              openTask={openTask}
              setSelectedProjectId={setSelectedProjectId}
              setActiveTabIndex={setActiveTabIndex}
              handleCreateScratchTerminal={handleCreateScratchTerminal}
              reopenClosedTab={reopenClosedTab}
              selectedProjectId={selectedProjectId}
              globalAgentPanelState={globalAgentPanelState}
              setGlobalAgentPanelState={setGlobalAgentPanelState}
              handleOpenSettings={handleOpenSettings}
              shouldMountOnboarding={shouldMountOnboarding}
              onboardingOpen={onboardingOpen}
              markSetupGuideCompleted={markSetupGuideCompleted}
              startTour={startTour}
              showAnimatedTour={showAnimatedTour}
              changelogOpen={changelogOpen}
              autoChangelogOpen={autoChangelogOpen}
              dismissAutoChangelog={dismissAutoChangelog}
              lastSeenVersion={lastSeenVersion}
              completeActiveTaskRequested={completeActiveTaskRequested}
              handleCompleteTaskConfirm={handleCompleteTaskConfirm}
              updateToastDismissed={updateToastDismissed}
              updateVersion={updateVersion}
              setUpdateToastDismissed={setUpdateToastDismissed}
            />
            {/* Re-point a project whose directory has moved. Rendered here rather
              than inside the guard hook (a hook cannot render), and browsing the
              COMPUTER that owns the project — the native dialog it replaces browsed
              this desktop, so on a remote computer it returned a path that did not
              exist there. In the project's OWN hub's scope: the shell's default
              hub does not know another hub's project. */}
            <HubScope hubId={selectedProjectHubId}>
              <WorkspaceDirPicker
                open={fixPickerOpen}
                onOpenChange={setFixPickerOpen}
                onSelect={(path) =>
                  applyFixedPath(path).catch((err: unknown) =>
                    toast.error("Couldn't use that folder", {
                      description: err instanceof Error ? err.message : String(err)
                    })
                  )
                }
                target={{ projectId: selectedProjectId }}
                title="Select project directory"
                defaultPath={
                  placementOn(
                    projects.find((p) => p.id === selectedProjectId),
                    projects.find((p) => p.id === selectedProjectId)?.resolved_computer_id
                  )?.path ?? null
                }
              />
            </HubScope>
          </div>
        </SidebarProvider>
      </AppRefs>
    </AppearanceProvider>
  )
}

export default App
