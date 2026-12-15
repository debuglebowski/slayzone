import { primaryDefaultAgentId } from '@slayzone/settings-core/default-agent'
import { mainAgentSessionId } from '@slayzone/task-contracts'
// Chromium-fork Home — the real AppSidebar (left) + the shared @slayzone/home
// shell (right), both fed by ONE lifted useTasksData() instance.
//
// useTasksData() is called once here and passed to both the sidebar (projects/
// tasks + CRUD/reorder mutations) and HomeContainer (via its `data` prop), so
// the two consumers share a single board-data instance instead of each minting
// their own. Sidebar selection drives HomeContainer's selectedProjectId.
//
// Right-side agent panels: the Global Agent panel (a terminal/claude-code
// session) and the Agent Status panel (idle/stalled agent list) are mounted
// here as resizable flex siblings of the main column, with their header toggles
// in the tab bar. Both are the canonical @slayzone/agent-panels components —
// extracted from the Electron renderer, not reimplemented.
//
// PRIMARY-WINDOW ONLY (permanent product constraint): the agent-panel toggles
// MUST NEVER appear in a secondary task window. HomeView is the fork's primary
// surface — a secondary task window renders a different view entirely (mirrors
// the Electron app's SecondaryTaskWindow, which omits the header actions). So
// keeping the toggles + panels confined to HomeView IS the gate; never wire
// them into any task-detail / secondary surface.
import { boardTaskUndo } from '@slayzone/task/client/taskUndo'
import {
  lazy,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import {
  installSettingsEventBridge,
  openProjectSettings,
  openSettings,
  useSettingsViewStore
} from '@slayzone/settings'
import {
  SidebarProvider,
  useGuardedHotkeys,
  useShortcutStore,
  useShortcutDisplay,
  resolveShortcutKeys,
  KeyRecorder,
  focusOwnsUndoKey,
  toast,
  cn,
  HIDDEN_PANE_CLASS
} from '@slayzone/ui'
import { useExplodeMode, AppHeaderActions, HubTaskEvents } from '@slayzone/app-shell/client'
import {
  useTasksData,
  useUndoableTaskActions,
  useCloseTaskTab,
  useReopenClosedTab,
  useCompleteAndCloseTask,
  FaultedTasksProvider
} from '@slayzone/tasks/client'
import { useTabStore, loadTabStoreState } from '@slayzone/tabs-state'
import { useDialogStore, type SearchFileContext } from '@slayzone/dialogs'
import { TabBar } from '@slayzone/tabs'
import { HomeContainer, type HomeContainerHandle } from '@slayzone/home/client'
import { taskDetailCache } from '@slayzone/task/client/taskDetailCache'
import { useTaskReportDigest } from '@slayzone/task/client/taskReportDigest'
import { ResizeHandle } from '@slayzone/task/client/ResizeHandle'
import {
  getHubIdForProject,
  useHubOwnershipStore,
  useReloadWhenHubDataReplaced
} from '@slayzone/transport/client'
import { useTRPCClient, getClientForHub } from './trpc'
import { TerminalStatusButton } from '@slayzone/terminal'
import type { AgentId } from '@slayzone/terminal-contracts'
import { globalAgentPanelSessionId } from '@slayzone/terminal-contracts'
import { defaultProjectRoot } from '@slayzone/projects-contracts'
import { scratchTaskInput } from '@slayzone/tasks/board'
import type { ColumnConfig } from '@slayzone/projects-contracts'
import {
  useGlobalAgentPanelState,
  GlobalAgentSidePanel,
  GLOBAL_AGENT_PANEL_MIN_WIDTH,
  GLOBAL_AGENT_PANEL_MAX_WIDTH,
  DEFAULT_GLOBAL_AGENT_PANEL_WIDTH,
  useAgentStatusState,
  AgentStatusSidePanel,
  AGENT_STATUS_PANEL_MIN_WIDTH,
  AGENT_STATUS_PANEL_MAX_WIDTH,
  DEFAULT_AGENT_STATUS_PANEL_WIDTH,
  useIdleTasks
} from '@slayzone/agent-panels'
import { AppSidebar } from '@slayzone/sidebar'
import { SharedArtifactsButton } from '@slayzone/projects/client'
import { SharedArtifactDialog } from '@slayzone/task-artifacts/client'
import { FeedbackDialog } from '@slayzone/feedback/client'
import { ConvexScope, LeaderboardNudge, useLeaderboardAuth } from '@slayzone/leaderboard'
import {
  useOnboardingChecklist,
  COMMUNITY_DISCORD_URL,
  COMMUNITY_X_URL
} from '@slayzone/onboarding'
import { TaskDetailView } from './TaskDetailView'
import { OverlayViewRouter } from './OverlayViewRouter'
import { AppDialogs } from './AppDialogs'
import { isUnread } from '@slayzone/task-contracts'

function Centered({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="flex h-full items-center justify-center bg-background px-6 text-center text-sm text-muted-foreground">
      {children}
    </div>
  )
}

// Stable defaults for the app-chrome props the Electron app supplies but the
// fork doesn't have yet (no native window chrome / convex / feedback in the
// shell). Module-level → referentially stable.
const EMPTY_SESSION_IDS = new Set<string>()
/** Satisfies required app-chrome callbacks the fork has no native window to drive. */
const NOOP = (): void => {
  // Deliberately inert — see above.
}

// Expose the tab + dialog stores for e2e / CDP introspection — same module-scope
// escape hatch as the Electron App.tsx (render must not write globals).
const testWindow = window as unknown as Record<string, unknown>
testWindow.__slayzone_tabStore ??= useTabStore
testWindow.__slayzone_dialogStore ??= useDialogStore

const SettingsView = lazy(() =>
  import('@slayzone/settings/client/SettingsView').then((m) => ({ default: m.SettingsView }))
)

export function HomeView({
  onboarding
}: {
  /** First-run onboarding runs on this host (mountApp's `onboarding`). */
  onboarding: boolean
}): React.JSX.Element {
  const rawData = useTasksData()
  // Status lines and open asks, for the sidebar's Tasks blocks that show them.
  const reportDigest = useTaskReportDigest()
  const settingsViewOpen = useSettingsViewStore((s) => s.open)
  useEffect(() => installSettingsEventBridge({ projects: true }), [])
  const trpcClient = useTRPCClient()
  // A backup restore replaced the hub's data: every open view is stale — reload.
  useReloadWhenHubDataReplaced(trpcClient)
  // Convex backend configured for this host — gates the leaderboard + feedback entry points.
  const convexConfigured = useLeaderboardAuth().configured

  // Wrap task mutations with undo (toast + undo/redo) and merge them over the
  // raw board data, so EVERY consumer — sidebar context-menu edits, the board,
  // task-detail archive/delete, the delete-task dialog — gets the same undo
  // affordance the Electron app provides (App.tsx useUndoableTaskActions). The
  // underlying useTasksData instance stays single; only the wrapped action fns
  // are swapped in.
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
      tasks: rawData.tasks,
      updateTask: rawData.updateTask,
      setTasks: rawData.setTasks,
      archiveTask: rawData.archiveTask,
      archiveTasks: rawData.archiveTasks,
      deleteTask: rawData.deleteTask,
      bulkDelete: rawData.bulkDelete,
      contextMenuUpdate: rawData.contextMenuUpdate,
      bulkContextMenuUpdate: rawData.bulkContextMenuUpdate
    },
    boardTaskUndo
  )
  const data = useMemo(
    () => ({
      ...rawData,
      contextMenuUpdate,
      archiveTask,
      archiveTasks,
      deleteTask,
      bulkContextMenuUpdate,
      bulkDelete
    }),
    [
      rawData,
      contextMenuUpdate,
      archiveTask,
      archiveTasks,
      deleteTask,
      bulkContextMenuUpdate,
      bulkDelete
    ]
  )
  const { projects, boardStatus, boardError } = data

  // Canonical tab store (the exact store the Electron app uses). Primitive
  // selectors keep re-renders scoped; actions are read off getState() (stable
  // zustand refs). The home tab is always tabs[0]; task tabs follow.
  const tabs = useTabStore((s) => s.tabs)
  const activeTabIndex = useTabStore((s) => s.activeTabIndex)
  const deferredActiveTabIndex = useDeferredValue(activeTabIndex)
  const activeView = useTabStore((s) => s.activeView)
  const projectScopedTabs = useTabStore((s) => s.projectScopedTabs)
  // Tree sidebar mode hides the top tab-bar header (mirrors the Electron App.tsx
  // `headerHidden = sidebarView === 'tree'`); the tree sidebar owns navigation.
  const sidebarView = useTabStore((s) => s.sidebarView)
  const feedbackOpen = useDialogStore((s) => s.feedbackOpen)
  const storeProjectId = useTabStore((s) => s.selectedProjectId)
  const selectedProjectId = storeProjectId || projects[0]?.id || ''

  // ── Special view modes (zen + explode) — mirrors the Electron App.tsx shell ──
  // Zen is a plain boolean that collapses the sidebar (AppSidebar `zenMode` prop)
  // and hides the header chrome. Explode tiles the open task tabs into a grid;
  // useExplodeMode (shared @slayzone/app-shell) owns the toggle, focused cell,
  // grid ref + responsive width.
  const [zenMode, setZenMode] = useState(false)
  const [sharedArtifactId, setSharedArtifactId] = useState<string | null>(null)
  const openTaskIds = useMemo(
    () => tabs.filter((t) => t.type === 'task').map((t) => (t as { taskId: string }).taskId),
    [tabs]
  )
  const { explodeMode, setExplodeMode, focusedExplodeTaskId, explodeGridRef, explodeGridWidth } =
    useExplodeMode(openTaskIds)
  const visibleTaskCount = openTaskIds.length

  // Keep the store's task/project lookup fresh — openTask reads it to build a
  // tab's title and worktree-grouped insert position.
  useEffect(() => {
    useTabStore.setState({ _taskLookup: { tasks: data.tasks, projects: data.projects } })
  }, [data.tasks, data.projects])

  // Hydrate persisted tabs/view state once on boot (mirrors the Electron
  // renderer main.tsx loadTabStoreState() call). Flips the store's isLoaded gate
  // so subsequent tab changes persist back to settings.
  useEffect(() => {
    void loadTabStoreState()
  }, [])

  // Warm the Suspense cache for every open task tab so switching to / restoring a
  // tab paints without the cold use() scheduling delay (mirrors the Electron tab
  // lifecycle's prefetch of open tabs).
  useEffect(() => {
    for (const tab of tabs) {
      if (tab.type === 'task') taskDetailCache.prefetch('taskDetail', tab.taskId)
    }
  }, [tabs])

  // Open or focus a task tab (sidebar / board / sibling-link / agent-panel
  // clicks). Prefetch first so the page is warm by the time the tab activates.
  const openTask = useCallback((id: string) => {
    if (!id) return
    taskDetailCache.prefetch('taskDetail', id)
    useTabStore.getState().openTask(id)
  }, [])

  const openTaskInBackground = useCallback((id: string) => {
    if (!id) return
    taskDetailCache.prefetch('taskDetail', id)
    useTabStore.getState().openTaskInBackground(id)
  }, [])

  // Expose openTask for e2e / CDP + domain UI that calls it (mirrors the Electron
  // App.tsx window.__slayzone_openTask hook).
  useEffect(() => {
    ;(window as unknown as Record<string, unknown>).__slayzone_openTask = openTask
  }, [openTask])

  // Close a tab by index. Keeps the task; a scratch terminal's processes stop
  // with its tab (shared with the Electron app).
  const { closeTab, closeTabByTaskId } = useCloseTaskTab()
  // ⌘⇧T — reopens the preserved tab (also handles legacy discarded tabs).
  const reopenClosedTab = useReopenClosedTab(rawData.updateTask)

  // Complete & Close Tab (⌘⇧D) — confirm dialog lives in AppDialogs.
  const completeAndCloseTask = useCompleteAndCloseTask(
    {
      tasks: rawData.tasks,
      projects,
      updateTask: rawData.updateTask,
      closeTabByTaskId,
      openTask
    },
    boardTaskUndo
  )

  // Scratch terminal — create a "Temporary N" and open it (mirrors the
  // Electron App.tsx handleCreateScratchTerminal). No project-duration lock in the fork.
  const handleCreateScratchTerminal = useCallback(
    async (projectIdArg?: string): Promise<void> => {
      // The tree sidebar's per-project "+" passes its project; the header button
      // creates in the selected one.
      const projectId = projectIdArg ?? selectedProjectId
      if (!projectId) return
      const project = projects.find((p) => p.id === projectId)
      // Create on the hub that owns the project (a task INSERT is FK-bound to it),
      // and record the new id's hub before its tab opens. Single-hub → the ambient
      // client, unchanged.
      const projectHubId = getHubIdForProject(projectId)
      const task = await getClientForHub(projectHubId, trpcClient).task.create.mutate(
        scratchTaskInput(
          { id: projectId, columns_config: project?.columns_config ?? null },
          data.tasks
        )
      )
      if (projectHubId) useHubOwnershipStore.getState().noteTaskHub(task.id, projectHubId)
      data.setTasks((prev) => [task, ...prev])
      const lookup = useTabStore.getState()._taskLookup
      useTabStore.setState({ _taskLookup: { ...lookup, tasks: [task, ...lookup.tasks] } })
      openTask(task.id)
    },
    [selectedProjectId, projects, data, trpcClient, openTask]
  )

  // ── Command palette (Cmd+K) ───────────────────────────────────────────────
  // Imperative handle into the Home file-editor panel so palette file results
  // open in the Home editor (mirrors the canonical buildHomeFileContext path).
  const homeEditorHandle = useRef<HomeContainerHandle>(null)

  // Resolve the search hotkey from user overrides (defaults to mod+k). load()
  // hydrates overrides from settings; useGuardedHotkeys auto-skips when a modal
  // is already open and maps `mod` → meta/ctrl per platform.
  const shortcutOverrides = useShortcutStore((s) => s.overrides)
  useEffect(() => {
    void useShortcutStore.getState().load()
  }, [])
  const searchKeys = resolveShortcutKeys(shortcutOverrides, 'search') ?? ''
  // Settings shortcuts (mod+, / mod+shift+,). The Electron app gets these from its
  // menu; this shell has no menu, so it binds them here.
  const settingsKeys = resolveShortcutKeys(shortcutOverrides, 'global-settings') ?? ''
  const projectSettingsKeys = resolveShortcutKeys(shortcutOverrides, 'project-settings') ?? ''
  useGuardedHotkeys(
    settingsKeys,
    (e) => {
      e.preventDefault()
      openSettings()
    },
    { enableOnFormTags: true }
  )
  useGuardedHotkeys(
    projectSettingsKeys,
    (e) => {
      e.preventDefault()
      if (selectedProjectId) openProjectSettings(selectedProjectId)
    },
    { enableOnFormTags: true }
  )

  // The palette's file results open in the Home editor: switch to the Home tab so
  // the file is visible, then drive the editor through HomeContainer's handle.
  const buildHomeFileContext = useCallback((): SearchFileContext | undefined => {
    const project = projects.find((p) => p.id === selectedProjectId)
    const projectPath = defaultProjectRoot(project)
    if (!project || !projectPath) return undefined
    return {
      target: { projectId: project.id },
      projectPath,
      openFile: (filePath) => {
        const hi = useTabStore.getState().tabs.findIndex((t) => t.type === 'home')
        if (hi >= 0) useTabStore.getState().setActiveTabIndex(hi)
        homeEditorHandle.current?.openFile(filePath)
      }
    }
  }, [projects, selectedProjectId])

  useGuardedHotkeys(
    searchKeys,
    (e) => {
      e.preventDefault()
      useDialogStore.getState().openSearch({ fileContext: buildHomeFileContext() })
    },
    { enableOnFormTags: true }
  )

  // Resolve a shortcut id → key string (user override else default). Used for the
  // zen / explode / exit bindings below (mirrors the Electron useAppShortcuts getKeys).
  const getKeys = useCallback(
    (id: string): string => resolveShortcutKeys(shortcutOverrides, id) ?? '',
    [shortcutOverrides]
  )

  // Zen / explode / exit — mirrors useAppShortcuts. Explode gated on ≥2 task tabs.
  useGuardedHotkeys(
    getKeys('zen-mode'),
    (e) => {
      e.preventDefault()
      setZenMode((prev) => !prev)
    },
    { enableOnFormTags: true }
  )
  useGuardedHotkeys(
    getKeys('explode-mode'),
    (e) => {
      e.preventDefault()
      if (openTaskIds.length >= 2) setExplodeMode((prev) => !prev)
    },
    { enableOnFormTags: true }
  )
  useGuardedHotkeys(
    getKeys('exit-zen-explode'),
    () => {
      if (explodeMode) setExplodeMode(false)
      else if (zenMode) setZenMode(false)
    },
    { enableOnFormTags: true }
  )

  // ── Remaining global shortcuts — ported from the Electron useAppShortcuts.
  // Gated on !isRecording so capturing a new binding in Settings doesn't fire
  // them. (Home-panel toggles — Cmd+E/G/P/U/Y, editor-search — live in
  // HomeContainer and aren't ported here yet.)
  const isRecording = useShortcutStore((s) => s.isRecording)

  // Complete active task → close tab. Store-driven; dialog rendered in AppDialogs.
  useGuardedHotkeys(
    getKeys('complete-close-tab'),
    (e) => {
      e.preventDefault()
      if (tabs[activeTabIndex]?.type === 'task')
        useDialogStore.getState().requestCompleteActiveTask()
    },
    { enableOnFormTags: true, enabled: !isRecording }
  )

  // New task (only when a project exists).
  useGuardedHotkeys(
    getKeys('new-task'),
    (e) => {
      if (projects.length === 0) return
      e.preventDefault()
      useDialogStore.getState().openCreateTask()
    },
    { enableOnFormTags: true, enabled: !isRecording }
  )

  // Undo / redo — unless the focused element owns the key (focusOwnsUndoKey).
  useGuardedHotkeys(
    'mod+z',
    async (e) => {
      if (focusOwnsUndoKey(e)) return
      e.preventDefault()
      const label = await undo()
      if (label) toast(`Undid: ${label}`)
    },
    { enableOnFormTags: true, enabled: !isRecording }
  )
  useGuardedHotkeys(
    'mod+shift+z',
    async (e) => {
      if (focusOwnsUndoKey(e)) return
      e.preventDefault()
      const label = await redo()
      if (label) toast(`Redid: ${label}`)
    },
    { enableOnFormTags: true, enabled: !isRecording }
  )

  // Switch to tab N (mod+1..9) — index into the full tab list.
  useGuardedHotkeys(
    'mod+1,mod+2,mod+3,mod+4,mod+5,mod+6,mod+7,mod+8,mod+9',
    (e) => {
      e.preventDefault()
      const num = parseInt(e.key, 10)
      const store = useTabStore.getState()
      if (num < store.tabs.length) {
        store.setActiveView('tabs')
        store.setActiveTabIndex(num)
      }
    },
    { enableOnFormTags: true, enabled: !isRecording }
  )

  // Switch project (mod+shift+1..9) → select + jump to its home tab.
  useGuardedHotkeys(
    'mod+shift+1,mod+shift+2,mod+shift+3,mod+shift+4,mod+shift+5,mod+shift+6,mod+shift+7,mod+shift+8,mod+shift+9',
    (e) => {
      e.preventDefault()
      const num = parseInt(e.code.replace('Digit', ''), 10)
      if (num > 0 && num <= projects.length) {
        const store = useTabStore.getState()
        store.selectProject(projects[num - 1].id)
        store.setActiveTabIndex(0)
      }
    },
    { enableOnFormTags: true, enabled: !isRecording }
  )

  // Cycle tabs (next / prev).
  const navigateTabCycle = (dir: 1 | -1): void => {
    const store = useTabStore.getState()
    const len = store.tabs.length
    if (len === 0) return
    const target = (store.activeTabIndex + dir + len) % len
    store.setActiveView('tabs')
    store.setActiveTabIndex(target)
  }
  useGuardedHotkeys(
    getKeys('next-tab'),
    (e) => {
      e.preventDefault()
      navigateTabCycle(1)
    },
    { enableOnFormTags: true, enabled: !isRecording }
  )
  useGuardedHotkeys(
    getKeys('prev-tab'),
    (e) => {
      e.preventDefault()
      navigateTabCycle(-1)
    },
    { enableOnFormTags: true, enabled: !isRecording }
  )

  // Reopen the last-closed tab.
  useGuardedHotkeys(
    getKeys('reopen-closed-tab'),
    (e) => {
      e.preventDefault()
      void reopenClosedTab()
    },
    { enableOnFormTags: true, enabled: !isRecording }
  )

  // Toggle project-scoped tab filtering.
  useGuardedHotkeys(
    getKeys('toggle-project-tabs'),
    (e) => {
      e.preventDefault()
      useTabStore.getState().toggleProjectScopedTabs()
    },
    { enableOnFormTags: true, enabled: !isRecording }
  )

  // Toggle sidebar auto-hide.
  useGuardedHotkeys(
    getKeys('sidebar-auto-hide'),
    (e) => {
      e.preventDefault()
      const store = useTabStore.getState()
      store.setSidebarAutoHide(!store.sidebarAutoHide)
    },
    { enableOnFormTags: true, enabled: !isRecording }
  )

  // Shortcut display strings for the header action tooltips.
  const projectTabsShortcut = useShortcutDisplay('toggle-project-tabs')
  const zenModeShortcut = useShortcutDisplay('zen-mode')
  const explodeModeShortcut = useShortcutDisplay('explode-mode')
  const newTempTaskShortcut = useShortcutDisplay('new-temp-task')
  const agentStatusPanelShortcut = useShortcutDisplay('agent-status-panel')
  const globalAgentPanelShortcut = useShortcutDisplay('global-agent-panel')

  // ── Onboarding checklist (sidebar footer popover) ─────────────────────────
  // Real checklist hook, extracted to @slayzone/onboarding and shared with the
  // Electron renderer (no reimplementation). Setup-guide / take-tour flip store
  // dialogs; community + X open through the sidecar's app.shell.openExternal;
  // leaderboard flips the overlay view. startTour / markSetupGuideCompleted feed
  // AppDialogs' onboarding close-flow. Off (no onboarding on this host): no
  // checklist, so the sidebar has no Getting Started entry.
  const {
    checklist: onboardingChecklist,
    startTour,
    markSetupGuideCompleted
  } = useOnboardingChecklist({
    projectCount: projects.length,
    hasCreatedTask: data.tasks.some((t) => !t.is_temporary),
    enabled: onboarding,
    leaderboardAvailable: convexConfigured,
    onCheckLeaderboard: () => useTabStore.getState().setActiveView('leaderboard'),
    onJoinCommunity: () =>
      void trpcClient.app.shell.openExternal.mutate({ url: COMMUNITY_DISCORD_URL }),
    onFollowOnX: () => void trpcClient.app.shell.openExternal.mutate({ url: COMMUNITY_X_URL })
  })

  // ── Agent panels (primary-window only — see file header) ──────────────────
  const [globalAgentPanelState, setGlobalAgentPanelState] = useGlobalAgentPanelState()
  const [agentStatusState, setAgentStatusState] = useAgentStatusState()
  const [isSidePanelResizing, setIsSidePanelResizing] = useState(false)

  // Agent-panel toggles (primary-window only — see file header). Defined here,
  // after the panel state, so the handlers close over the live values.
  useGuardedHotkeys(
    getKeys('global-agent-panel'),
    (e) => {
      e.preventDefault()
      if (selectedProjectId) setGlobalAgentPanelState({ isOpen: !globalAgentPanelState.isOpen })
    },
    { enableOnFormTags: true, enabled: !isRecording }
  )
  useGuardedHotkeys(
    getKeys('agent-status-panel'),
    (e) => {
      e.preventDefault()
      setAgentStatusState({ isLocked: !agentStatusState.isLocked })
    },
    { enableOnFormTags: true, enabled: !isRecording }
  )

  // Default the agent mode from the user's `default_agent_id` setting until
  // they pick one explicitly (mirrors the Electron App.tsx bootstrap).
  const agentMode = globalAgentPanelState.mode ?? 'claude-code'
  useEffect(() => {
    if (globalAgentPanelState.mode) return
    void trpcClient.settings.get.query({ key: 'default_agent_id' }).then((m) => {
      // A random default: the panel is one session, so it starts on the pool's first.
      if (m) setGlobalAgentPanelState({ mode: primaryDefaultAgentId(m) })
    })
  }, [globalAgentPanelState.mode, setGlobalAgentPanelState, trpcClient])

  const columnsByProjectId = useMemo(() => {
    const map = new Map<string, ColumnConfig[] | null>()
    for (const p of projects) map.set(p.id, p.columns_config)
    return map
  }, [projects])

  // Global-agent session key — one persistent session per (project, sessionIndex);
  // "clear conversation" / mode-change bump the index to spawn a fresh session.
  const agentSessionId = selectedProjectId
    ? globalAgentPanelSessionId(selectedProjectId, globalAgentPanelState.sessionIndex)
    : null
  // Keep the panel mounted once opened so the terminal session survives toggling.
  const [globalAgentMounted, setGlobalAgentMounted] = useState(globalAgentPanelState.isOpen)
  if (globalAgentPanelState.isOpen && !globalAgentMounted) setGlobalAgentMounted(true)

  const handleAgentNewSession = useCallback(async () => {
    if (agentSessionId) await trpcClient.pty.kill.mutate({ sessionId: agentSessionId })
    setGlobalAgentPanelState({ sessionIndex: (globalAgentPanelState.sessionIndex ?? 0) + 1 })
  }, [agentSessionId, globalAgentPanelState.sessionIndex, setGlobalAgentPanelState, trpcClient])

  const handleAgentModeChange = useCallback(
    async (nextMode: string) => {
      if (nextMode === agentMode) return
      if (agentSessionId) await trpcClient.pty.kill.mutate({ sessionId: agentSessionId })
      setGlobalAgentPanelState({
        mode: nextMode,
        sessionIndex: (globalAgentPanelState.sessionIndex ?? 0) + 1
      })
    },
    [
      agentMode,
      agentSessionId,
      globalAgentPanelState.sessionIndex,
      setGlobalAgentPanelState,
      trpcClient
    ]
  )

  // Idle-agent list for the Agent Status panel. useIdleTasks fetches unfiltered;
  // dismissals + the All/Current toggle are applied here (mirrors Electron App.tsx).
  const mainSessionIds = useMemo(
    () => new Map(data.tasks.map((task) => [task.id, mainAgentSessionId(task)])),
    [data.tasks]
  )
  const { idleTasks: rawIdleTasks } = useIdleTasks(data.tasks, null, columnsByProjectId)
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
  const idleTasks = useMemo(
    () =>
      agentStatusState.filterCurrentProject
        ? allIdleTasks.filter((t) => t.task.project_id === selectedProjectId)
        : allIdleTasks,
    [allIdleTasks, agentStatusState.filterCurrentProject, selectedProjectId]
  )
  const attentionTaskIds = useMemo(
    () => new Set(data.tasks.filter((t) => isUnread(t)).map((t) => t.id)),
    [data.tasks]
  )

  // A dead tRPC WebSocket leaves the board query PENDING forever (wsLink retries,
  // it never errors). Escalate a long pending state to a connection warning.
  const [stalled, setStalled] = useState(false)
  // Leaving `pending` clears the flag — adjusted during render (it is only read
  // while pending, so this never changes what renders).
  if (boardStatus !== 'pending' && stalled) setStalled(false)
  useEffect(() => {
    if (boardStatus !== 'pending') return
    const t = setTimeout(() => setStalled(true), 5000)
    return () => clearTimeout(t)
  }, [boardStatus])

  if (boardStatus === 'error') {
    return (
      <Centered>
        Couldn’t load the board: {boardError?.message ?? 'unknown error'}. Retrying…
      </Centered>
    )
  }
  if (boardStatus === 'pending') {
    return (
      <Centered>
        {stalled ? 'Can’t reach the sidecar — is the server running?' : 'Connecting…'}
      </Centered>
    )
  }
  // No projects is NOT an early return: the sidebar's "Add project" must render, and
  // HomeContainer shows its own empty state.

  const currentProjectName = projects.find((p) => p.id === selectedProjectId)?.name
  const currentProjectPath =
    defaultProjectRoot(projects.find((p) => p.id === selectedProjectId)) ?? ''
  const globalAgentVisible =
    agentSessionId !== null && globalAgentMounted && globalAgentPanelState.isOpen

  // Header action bar — fork-only TerminalStatusButton + the shared
  // AppHeaderActions (project-tabs / zen / explode / scratch terminal / agent
  // status / global agent / update). All confined to HomeView (the primary
  // surface) → the agent-panel toggles never leak into a secondary window. The
  // fork has no auto-updater backend, so UpdateButton gets null version → hidden.
  const headerActions = (
    <>
      {/* Active-terminals trigger — auto-hides at 0 running PTYs; opens the
          store-driven TerminalStatusDialog rendered in AppDialogs. */}
      <TerminalStatusButton side="bottom" />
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
        durationLocked={false}
        handleCreateScratchTerminal={handleCreateScratchTerminal}
        newTempTaskShortcut={newTempTaskShortcut}
        agentStatusState={agentStatusState}
        setAgentStatusState={setAgentStatusState}
        attentionTaskIds={attentionTaskIds}
        agentStatusPanelShortcut={agentStatusPanelShortcut}
        globalAgentPanelState={globalAgentPanelState}
        setGlobalAgentPanelState={setGlobalAgentPanelState}
        globalAgentPanelShortcut={globalAgentPanelShortcut}
        updateVersion={null}
        updateDownloadPercent={null}
      />
    </>
  )

  return (
    <FaultedTasksProvider>
      <SidebarProvider defaultOpen className="relative h-svh min-h-0 bg-background text-foreground">
        {/* A hub's own task open/close requests (`slay tasks open`, Done, Archive). */}
        <HubTaskEvents
          openTask={openTask}
          openTaskInBackground={openTaskInBackground}
          guardTaskOpen={(id, open) => open(id)}
        />
        {/* A file shared with the user on its own (T-100): opened from Shared. */}
        <SharedArtifactDialog
          artifactId={sharedArtifactId}
          onClose={() => setSharedArtifactId(null)}
        />
        <AppSidebar
          projects={projects}
          tasks={data.tasks}
          selectedProjectId={selectedProjectId}
          onSelectProject={(id) => useTabStore.getState().selectProject(id)}
          // Store-driven orchestration: sidebar buttons flip useDialogStore /
          // useTabStore state; AppDialogs + OverlayViewRouter (below) render the
          // target. Settings + project (create/settings/delete) + group dialogs are
          // registered in AppDialogs; the sidebar's create/delete/group-settings
          // buttons flip the store directly (ProjectsRailView/TreeView), so only
          // onProjectSettings is routed through here.
          onProjectSettings={(project) => openProjectSettings(project.id)}
          onSettings={() => openSettings()}
          onManageSpaces={() => openSettings({ kind: 'prefs', page: 'spaces' })}
          onUsageAnalytics={() => useTabStore.getState().setActiveView('usage-analytics')}
          onLeaderboard={() => useTabStore.getState().setActiveView('leaderboard')}
          leaderboardButtonSlot={(button) => (
            <LeaderboardNudge onOpen={() => useTabStore.getState().setActiveView('leaderboard')}>
              {button}
            </LeaderboardNudge>
          )}
          onTaskClick={openTask}
          onCloseTab={closeTabByTaskId}
          onOpenTaskInBackground={openTaskInBackground}
          onCreateTemporaryTask={(projectId) => void handleCreateScratchTerminal(projectId)}
          onboardingChecklist={onboardingChecklist}
          zenMode={zenMode}
          onSetWindowButtonVisibility={NOOP}
          convexConfigured={convexConfigured}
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
                showTrigger={sidebarView !== 'tree'}
              />
            </ConvexScope>
          }
          sharedSlot={(placement) => (
            <SharedArtifactsButton {...placement} onOpenArtifact={setSharedArtifactId} />
          )}
          keyRecorder={KeyRecorder}
          sessionTaskIds={EMPTY_SESSION_IDS}
          onReorderProjects={data.reorderProjects}
          onTaskReorder={data.reorderTasks}
          onTaskMove={data.moveTask}
          onTaskReparent={data.reparentTask}
          onTaskBulkReparent={data.bulkReparent}
          onTaskFieldUpdate={data.contextMenuUpdate}
          onTaskBulkFieldUpdate={data.bulkContextMenuUpdate}
          onSetTasksPinned={data.setTasksPinned}
          onSetCollapsed={data.setTaskCollapsed}
          onPinnedReorder={data.reorderPinnedTasks}
          tags={data.tags}
          taskTags={data.taskTags}
          blockedTaskIds={data.blockedTaskIds}
          taskStatusLines={reportDigest.statusLines}
        />
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {sidebarView !== 'tree' && (
            <TabBar
              tabs={tabs}
              mainSessionIds={mainSessionIds}
              activeIndex={activeTabIndex}
              activeView={activeView}
              onTabClick={(i) => useTabStore.getState().setActiveTabIndex(i)}
              onTabClose={(i) => void closeTab(i)}
              onTabReorder={(from, to) => useTabStore.getState().reorderTabs(from, to)}
              onTabRename={async (taskId, title) => {
                const updated = await trpcClient.task.update.mutate({ id: taskId, title })
                data.updateTask(updated)
              }}
              hideTabs={explodeMode}
              rightContent={headerActions}
            />
          )}
          {/* `relative` so OverlayViewRouter's `absolute inset-0` plane covers the
            content. Every tab stays mounted; inactive tabs hide via `invisible` +
            `inert` so terminal/chat sessions survive tab switches (matches
            canonical App.tsx). In explode mode this same container becomes a CSS
            grid that tiles the open task tabs (mirrors canonical App.tsx). */}
          <div
            ref={explodeGridRef}
            className={cn(
              'relative min-h-0 flex-1 overflow-hidden',
              explodeMode && 'grid gap-1 p-1'
            )}
            style={
              explodeMode
                ? (() => {
                    const MIN_CELL_W = 480
                    const widthCols =
                      explodeGridWidth > 0
                        ? Math.max(1, Math.floor(explodeGridWidth / MIN_CELL_W))
                        : Math.ceil(Math.sqrt(visibleTaskCount))
                    const cols = Math.max(1, Math.min(widthCols, visibleTaskCount))
                    const rows = Math.ceil(visibleTaskCount / cols)
                    return {
                      gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
                      gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`
                    }
                  })()
                : undefined
            }
          >
            {tabs.map((tab, i) => {
              const isViewActive = activeView === 'tabs' && i === deferredActiveTabIndex
              // Explode mode tiles only task tabs; the home tab is hidden.
              if (explodeMode && tab.type !== 'task') return null
              const isExplodeFocused =
                explodeMode && tab.type === 'task' && focusedExplodeTaskId === tab.taskId
              return (
                <div
                  key={tab.type === 'home' ? 'home' : tab.taskId}
                  data-explode-task-id={explodeMode && tab.type === 'task' ? tab.taskId : undefined}
                  className={
                    explodeMode
                      ? cn(
                          'relative min-h-0 overflow-hidden rounded border',
                          isExplodeFocused
                            ? 'border-primary/60 ring-2 ring-primary/40'
                            : 'border-border'
                        )
                      : `absolute inset-0 ${!isViewActive ? HIDDEN_PANE_CLASS : 'z-10'}`
                  }
                  inert={!explodeMode && !isViewActive ? true : undefined}
                >
                  {tab.type === 'home' ? (
                    <HomeContainer
                      data={data}
                      selectedProjectId={selectedProjectId}
                      isActive={isViewActive}
                      onTaskClick={(task) => openTask(task.id)}
                      editorHandleRef={homeEditorHandle}
                    />
                  ) : (
                    <div className={explodeMode ? 'absolute inset-0' : 'h-full'}>
                      <TaskDetailView
                        data={data}
                        taskId={tab.taskId}
                        isActive={explodeMode || isViewActive}
                        hasShortcutFocus={
                          explodeMode ? focusedExplodeTaskId === tab.taskId : isViewActive
                        }
                        compact={explodeMode}
                        zenMode={zenMode}
                        onClose={() => closeTabByTaskId(tab.taskId)}
                        onNavigateToTask={openTask}
                      />
                    </div>
                  )}
                </div>
              )
            })}
            <OverlayViewRouter
              selectedProjectId={selectedProjectId}
              projectName={currentProjectName}
              projectPath={currentProjectPath}
              onTaskClick={openTask}
            />
          </div>
        </div>

        {/* Global Agent panel — kept mounted (hidden, not unmounted) once opened so
          the terminal session persists across toggles. Floating-window controls
          are omitted (no floating-window infra in the fork) → the panel renders
          without the detach dropdown. */}
        {agentSessionId !== null && globalAgentMounted && (
          <>
            {globalAgentVisible && (
              <ResizeHandle
                leftWidth={100_000}
                rightWidth={globalAgentPanelState.panelWidth}
                leftMinWidth={0}
                rightMinWidth={GLOBAL_AGENT_PANEL_MIN_WIDTH}
                onResize={(_lw, rw) =>
                  setGlobalAgentPanelState({
                    panelWidth: Math.min(
                      GLOBAL_AGENT_PANEL_MAX_WIDTH,
                      Math.max(GLOBAL_AGENT_PANEL_MIN_WIDTH, rw)
                    )
                  })
                }
                onDragStart={() => setIsSidePanelResizing(true)}
                onDragEnd={() => setIsSidePanelResizing(false)}
                onReset={() =>
                  setGlobalAgentPanelState({ panelWidth: DEFAULT_GLOBAL_AGENT_PANEL_WIDTH })
                }
              />
            )}
            <div
              className={globalAgentVisible ? 'min-h-0' : 'invisible w-0 overflow-hidden'}
              style={globalAgentVisible ? undefined : { position: 'absolute' }}
            >
              <GlobalAgentSidePanel
                width={globalAgentPanelState.panelWidth}
                sessionId={agentSessionId}
                cwd={currentProjectPath}
                mode={agentMode as AgentId}
                isActive={globalAgentPanelState.isOpen}
                isResizing={isSidePanelResizing}
                onNewSession={handleAgentNewSession}
                onModeChange={handleAgentModeChange}
              />
            </div>
          </>
        )}

        {/* Agent Status panel — idle/stalled agent list with dismiss + navigate. */}
        {agentStatusState.isLocked && (
          <>
            <ResizeHandle
              leftWidth={100_000}
              rightWidth={agentStatusState.panelWidth}
              leftMinWidth={0}
              rightMinWidth={AGENT_STATUS_PANEL_MIN_WIDTH}
              onResize={(_lw, rw) =>
                setAgentStatusState({
                  panelWidth: Math.min(
                    AGENT_STATUS_PANEL_MAX_WIDTH,
                    Math.max(AGENT_STATUS_PANEL_MIN_WIDTH, rw)
                  )
                })
              }
              onDragStart={() => setIsSidePanelResizing(true)}
              onDragEnd={() => setIsSidePanelResizing(false)}
              onReset={() => setAgentStatusState({ panelWidth: DEFAULT_AGENT_STATUS_PANEL_WIDTH })}
            />
            <AgentStatusSidePanel
              width={agentStatusState.panelWidth}
              idleTasks={idleTasks}
              filterCurrentProject={agentStatusState.filterCurrentProject}
              onFilterToggle={() =>
                setAgentStatusState({
                  filterCurrentProject: !agentStatusState.filterCurrentProject
                })
              }
              onNavigate={openTask}
              onDismiss={handleDismissIdle}
              columnsByProjectId={columnsByProjectId}
              selectedProjectId={selectedProjectId}
              currentProjectName={currentProjectName}
            />
          </>
        )}

        {/* Store-driven dialog registry + toast surface (mounted once at root).
          Project CRUD + group dialogs patch the lifted board (`data`) + selection
          so the sidebar updates without forking a second useTasksData instance. */}
        <AppDialogs
          data={data}
          selectedProjectId={selectedProjectId}
          onSelectProject={(id) => useTabStore.getState().selectProject(id)}
          onOpenTask={openTask}
          onCompleteTask={completeAndCloseTask}
          onReopenClosedTab={reopenClosedTab}
          onboarding={onboarding}
          startTour={startTour}
          markSetupGuideCompleted={markSetupGuideCompleted}
        />
        {/* Full-window Settings: covers sidebar + tab bar, panes stay mounted below. */}
        {settingsViewOpen && (
          <Suspense fallback={null}>
            <SettingsView projects={projects} />
          </Suspense>
        )}
      </SidebarProvider>
    </FaultedTasksProvider>
  )
}
