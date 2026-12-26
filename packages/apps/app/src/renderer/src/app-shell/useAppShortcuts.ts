import { useEffect, type Dispatch, type SetStateAction } from 'react'
import {
  useGuardedHotkeys,
  matchesShortcut,
  useShortcutStore,
  resolveShortcutKeys,
  yieldsToText,
  withModalGuard,
  useStableCallback,
  toast
} from '@slayzone/ui'
import { focusOwnsUndoKey } from '@slayzone/ui'
import type { boardTaskUndo } from '@slayzone/task/client/taskUndo'
import {
  navigateBack,
  navigateForward,
  slayModeSpace,
  useTabStore,
  viewProjectOf,
  type Tab
} from '@slayzone/tabs-state'
import { useDialogStore, type SearchFileContext } from '@slayzone/dialogs'
import { useTrack } from '@slayzone/telemetry/client'
import type { Project } from '@slayzone/projects-contracts'
import { defaultProjectRoot } from '@slayzone/projects-contracts'
import { useHomePanel } from '@slayzone/home/client'
import { useVisibleTabs } from '@/hooks/useVisibleTabs'
import { usePanelConfig } from '@slayzone/task/client/usePanelConfig'
import { useSlayMode, viewCommands } from '@slayzone/task/client'
import { type GlobalAgentPanelState, type AgentStatusState } from '@slayzone/agent-panels'

/** The active tab, read when a key fires — the shell does not re-render on a tab switch. */
function activeTabType(): Tab['type'] | undefined {
  const { tabs, activeTabIndex } = useTabStore.getState()
  return tabs[activeTabIndex]?.type
}
type VisibleTabsApi = ReturnType<typeof useVisibleTabs>
type UndoApi = typeof boardTaskUndo

export interface AppShortcutsDeps {
  projects: Project[]
  homePanel: ReturnType<typeof useHomePanel>
  selectedProjectId: string
  visibleTabs: VisibleTabsApi['visibleTabs']
  toFullIndex: VisibleTabsApi['toFullIndex']
  toVisibleIndex: VisibleTabsApi['toVisibleIndex']
  tabCycleOrder: number[]
  setActiveTabIndex: (index: number) => void
  setSelectedProjectId: (id: string) => void
  reopenClosedTab: () => Promise<void>
  openTask: (taskId: string, projectOverride?: Project) => void
  undo: UndoApi['undo']
  redo: UndoApi['redo']
  zenMode: boolean
  setZenMode: Dispatch<SetStateAction<boolean>>
  explodeMode: boolean
  setExplodeMode: Dispatch<SetStateAction<boolean>>
  openTaskIds: string[]
  globalAgentPanelState: GlobalAgentPanelState
  setGlobalAgentPanelState: (updates: Partial<GlobalAgentPanelState>) => void
  agentStatusState: AgentStatusState
  setAgentStatusState: (updates: Partial<AgentStatusState>) => void
  isHomePanelEnabled: ReturnType<typeof usePanelConfig>['isBuiltinEnabled']
  testsPanelEnabled: boolean
}

interface KeyBindingOptions {
  /** Extra condition, besides "bound" and "not recording". */
  active?: boolean
  /** Fire while a text field, a contenteditable or the terminal has focus (default true). */
  inText?: boolean
  /** Leave the event's default alone; the handler decides (default: prevented). */
  keepDefault?: boolean
}

/**
 * One app hotkey through `useGuardedHotkeys`: bound to `keys` (nothing when unbound)
 * and silent while the Keyboard Shortcuts dialog records a combo.
 */
function useKeyBinding(
  keys: string | null,
  run: (e: KeyboardEvent, keys: string) => void,
  { active = true, inText = true, keepDefault = false }: KeyBindingOptions = {}
): void {
  const recording = useShortcutStore((s) => s.isRecording)
  const fire = useStableCallback((e: KeyboardEvent) => {
    if (!keys) return
    if (!keepDefault) e.preventDefault()
    run(e, keys)
  })
  const live = active && !recording && !!keys
  useGuardedHotkeys(keys ?? '', fire, {
    enabled: live,
    enableOnFormTags: inText,
    enableOnContentEditable: inText
  })
}

/** The user's binding for registry shortcut `id`, kept current with their overrides. */
function useBoundKeys(id: string): string | null {
  return useShortcutStore((s) => resolveShortcutKeys(s.overrides, id))
}

/** `prefix+1,…,prefix+9`: the nine digit chords of a `…1-9` binding. */
function digitChords(prefix: string): string {
  return Array.from({ length: 9 }, (_, i) => `${prefix}${i + 1}`).join(',')
}

/** Which digit 1–9 a key event pressed, by physical key (Shift turns 1 into !). */
function pressedDigit(e: KeyboardEvent): number | null {
  const fromCode = /^Digit([1-9])$/.exec(e.code)?.[1]
  const raw = fromCode ?? (/^[1-9]$/.test(e.key) ? e.key : null)
  return raw === null ? null : Number(raw)
}

/** Next position in a ring of `size`, or its first/last end when `from` is outside it. */
function ringStep(from: number, size: number, dir: 1 | -1): number {
  if (from < 0) return dir === 1 ? 0 : size - 1
  return (from + dir + size) % size
}

type HomePanelKind = 'git' | 'editor' | 'processes' | 'tests' | 'automations'

export function useAppShortcuts(deps: AppShortcutsDeps): void {
  const { track, trackShortcut } = useTrack()
  const { homePanel, selectedProjectId, isHomePanelEnabled, testsPanelEnabled } = deps
  // Named refs, so they read as refs (mutable `.current`), not as plain props.
  const { homeEditorRef, homeGitPanelRef, pendingHomeEditorFileRef, pendingHomeSearchToggleRef } =
    homePanel

  // Slay Mode covers the whole shell: a key acting on what lies under it (its tabs, Home,
  // the side panels) would change what you cannot see. Those keys are off while it is
  // open; new task, undo and redo stay (their dialog and toast show above it).
  const covered = useSlayMode((s) => s.open)
  const shown = !covered

  // Overrides come from the hub/client config; read them once the shell mounts.
  useEffect(() => {
    void useShortcutStore.getState().load()
  }, [])

  // ── Home: opening a file from the search palette ──────────────────────────────
  const openInHomeEditor = useStableCallback((filePath: string) => {
    const editor = homeEditorRef.current
    if (editor) editor.openFile(filePath)
    else pendingHomeEditorFileRef.current = filePath
    homePanel.setHomePanelVisibility((shown) => ({ ...shown, editor: true }))
  })

  /** What the palette searches from Home: the project it shows, if exactly one. */
  const homeFileContext = useStableCallback((): SearchFileContext | undefined => {
    const { activeViewId, views } = useTabStore.getState()
    const rootOf = (projectId: string): string | null =>
      defaultProjectRoot(deps.projects.find((p) => p.id === projectId))
    if (activeViewId !== null) {
      const viewProject = viewProjectOf(views, activeViewId)
      const root = viewProject ? rootOf(viewProject) : null
      if (!viewProject || !root) return undefined
      return {
        target: { projectId: viewProject },
        projectPath: root,
        openFile: (filePath) => viewCommands(activeViewId)?.openFile(filePath)
      }
    }
    const root = selectedProjectId ? rootOf(selectedProjectId) : null
    if (!root) return undefined
    return {
      target: { projectId: selectedProjectId },
      projectPath: root,
      openFile: openInHomeEditor
    }
  })

  // ── Customisable app shortcuts ────────────────────────────────────────────────
  useKeyBinding(useBoundKeys('new-task'), (_e, keys) => {
    if (deps.projects.length === 0) return
    trackShortcut(keys)
    useDialogStore.getState().openCreateTask()
  })

  // A task page answers search itself, with its own files.
  useKeyBinding(
    useBoundKeys('search'),
    (e, keys) => {
      if (activeTabType() !== 'home') return
      e.preventDefault()
      trackShortcut(keys)
      useDialogStore.getState().openSearch({ fileContext: homeFileContext() })
    },
    { keepDefault: true, active: shown }
  )

  // Task undo/redo — unless the focused field keeps its own text history.
  const runHistory = (e: KeyboardEvent, which: 'undo' | 'redo'): void => {
    if (focusOwnsUndoKey(e)) return
    e.preventDefault()
    const step = which === 'undo' ? deps.undo : deps.redo
    void step().then((label) => {
      if (!label) return
      track(which === 'undo' ? 'undo_used' : 'redo_used')
      toast(`${which === 'undo' ? 'Undid' : 'Redid'}: ${label}`)
    })
  }
  useKeyBinding('mod+z', (e) => runHistory(e, 'undo'), { keepDefault: true })
  useKeyBinding('mod+shift+z', (e) => runHistory(e, 'redo'), { keepDefault: true })

  // ⌘1–9: the N-th visible tab, counting Home as 0.
  useKeyBinding(
    digitChords('mod+'),
    (e) => {
      const n = pressedDigit(e)
      if (n !== null && n < deps.visibleTabs.length) deps.setActiveTabIndex(deps.toFullIndex(n))
    },
    { active: shown }
  )

  // ⌘⇧1–9: the N-th project, shown on Home.
  useKeyBinding(
    digitChords('mod+shift+'),
    (e) => {
      const n = pressedDigit(e)
      const project = n === null ? undefined : deps.projects[n - 1]
      if (!project) return
      deps.setSelectedProjectId(project.id)
      const home = useTabStore.getState().tabs.findIndex((t) => t.type === 'home')
      if (home >= 0) deps.setActiveTabIndex(home)
    },
    { active: shown }
  )

  // Sidebar spaces by switcher position (only while spaces are on); in Slay Mode too, while
  // it takes its tasks from the space (`slayModeSpace`).
  const spacesEnabled = useTabStore((s) => s.spacesEnabled)
  const slayModeTakesSpace = useTabStore((s) => slayModeSpace(s) !== null)
  const spaceKeys = useBoundKeys('switch-space-1-9')
  const spacePrefix = spaceKeys?.endsWith('1-9') ? spaceKeys.slice(0, -3) : null
  useKeyBinding(
    spacePrefix === null ? null : digitChords(spacePrefix),
    (e) => {
      const n = pressedDigit(e)
      if (n !== null) useTabStore.getState().applySpaceAt(n - 1)
    },
    { active: spacesEnabled && (shown || slayModeTakesSpace) }
  )

  // Ctrl+Tab family. The tree sidebar cycles its own task rows; otherwise the tabs.
  const cycle = useStableCallback((dir: 1 | -1) => {
    const tabState = useTabStore.getState()
    if (tabState.sidebarView === 'tree') {
      const rows = Array.from(
        document.querySelectorAll<HTMLElement>('[data-sidebar-tree-item="task"][data-task-id]')
      )
      if (rows.length > 0) {
        const at = rows.findIndex((row) => row.dataset.active === 'true')
        const taskId = rows[ringStep(at, rows.length, dir)].dataset.taskId
        if (taskId) deps.openTask(taskId)
        tabState.setActiveView('tabs')
        return
      }
    }
    const ring = deps.tabCycleOrder.filter((full) => deps.toVisibleIndex(full) >= 0)
    if (ring.length === 0) return
    const at = tabState.activeView === 'tabs' ? ring.indexOf(tabState.activeTabIndex) : -1
    deps.setActiveTabIndex(ring[ringStep(at, ring.length, dir)])
    useTabStore.getState().setActiveView('tabs')
  })
  useKeyBinding(useBoundKeys('next-tab'), () => cycle(1), { active: shown })
  useKeyBinding(useBoundKeys('prev-tab'), () => cycle(-1), { active: shown })

  // The task tab beside the active one in the strip (Home and other tabs skipped).
  const stepTaskTab = useStableCallback((dir: 1 | -1) => {
    const strip: number[] = []
    deps.visibleTabs.forEach((tab, visible) => {
      if (tab.type === 'task') strip.push(deps.toFullIndex(visible))
    })
    if (strip.length === 0) return
    const { activeView, activeTabIndex } = useTabStore.getState()
    const at = activeView === 'tabs' ? strip.indexOf(activeTabIndex) : -1
    deps.setActiveTabIndex(strip[ringStep(at, strip.length, dir)])
  })
  useKeyBinding(useBoundKeys('next-task-tab'), () => stepTaskTab(1), { active: shown })
  useKeyBinding(useBoundKeys('prev-task-tab'), () => stepTaskTab(-1), { active: shown })

  // Back / forward through what the window showed. On caret keys they leave text alone.
  const backKeys = useBoundKeys('nav-back')
  useKeyBinding(backKeys, () => navigateBack(), {
    inText: !yieldsToText('nav-back', backKeys),
    active: shown
  })
  const forwardKeys = useBoundKeys('nav-forward')
  useKeyBinding(forwardKeys, () => navigateForward(), {
    inText: !yieldsToText('nav-forward', forwardKeys),
    active: shown
  })

  useKeyBinding(
    useBoundKeys('reopen-closed-tab'),
    () => {
      void deps.reopenClosedTab()
      track('tab_reopened')
    },
    { active: shown }
  )

  useKeyBinding(
    useBoundKeys('toggle-project-tabs'),
    (_e, keys) => {
      trackShortcut(keys)
      useTabStore.getState().toggleProjectScopedTabs()
    },
    { active: shown }
  )

  // Under Slay Mode the key marks the task Slay Mode shows done (`SlayModeView`).
  useKeyBinding(
    useBoundKeys('complete-close-tab'),
    () => {
      if (activeTabType() === 'task') useDialogStore.getState().requestCompleteActiveTask()
    },
    { active: shown }
  )

  useKeyBinding(
    useBoundKeys('zen-mode'),
    (_e, keys) => {
      trackShortcut(keys)
      track('zen_mode_toggled')
      deps.setZenMode((on) => !on)
    },
    { active: shown }
  )

  useKeyBinding(
    useBoundKeys('sidebar-auto-hide'),
    (_e, keys) => {
      trackShortcut(keys)
      const { sidebarAutoHide, setSidebarAutoHide } = useTabStore.getState()
      setSidebarAutoHide(!sidebarAutoHide)
    },
    { active: shown }
  )

  // Explode lays open tasks side by side: pointless with fewer than two.
  useKeyBinding(
    useBoundKeys('explode-mode'),
    (_e, keys) => {
      if (deps.openTaskIds.length < 2) return
      trackShortcut(keys)
      track('explode_mode_toggled')
      deps.setExplodeMode((on) => !on)
    },
    { active: shown }
  )

  useKeyBinding(
    useBoundKeys('exit-zen-explode'),
    () => {
      if (deps.explodeMode) deps.setExplodeMode(false)
      else if (deps.zenMode) deps.setZenMode(false)
    },
    { keepDefault: true, active: shown }
  )

  useKeyBinding(
    useBoundKeys('global-agent-panel'),
    (_e, keys) => {
      if (!selectedProjectId) return
      trackShortcut(keys)
      deps.setGlobalAgentPanelState({ isOpen: !deps.globalAgentPanelState.isOpen })
    },
    { active: shown }
  )

  useKeyBinding(
    useBoundKeys('agent-status-panel'),
    (_e, keys) => {
      trackShortcut(keys)
      deps.setAgentStatusState({ isLocked: !deps.agentStatusState.isLocked })
    },
    { active: shown }
  )

  // ── Home-tab panel keys ───────────────────────────────────────────────────────
  // One window listener for the life of the shell; the handler reads the latest
  // render's panel settings and state when a key fires.
  const onHomePanelKey = useStableCallback((e: KeyboardEvent) => {
    const { tabs, activeTabIndex, activeViewId } = useTabStore.getState()
    if (covered || tabs[activeTabIndex]?.type !== 'home' || activeViewId !== null) return
    if (!selectedProjectId) return
    const { isRecording, overrides } = useShortcutStore.getState()
    if (isRecording) return
    const pressed = (id: string): boolean => matchesShortcut(e, resolveShortcutKeys(overrides, id))
    const allowed = (kind: HomePanelKind): boolean => isHomePanelEnabled(kind, 'home')
    const setShown = homePanel.setHomePanelVisibility
    const flip = (kind: HomePanelKind): void =>
      setShown((shown) => ({ ...shown, [kind]: !shown[kind] }))

    type GitTab = Parameters<typeof homePanel.setHomeGitDefaultTab>[0]
    const gitOn = (tab: GitTab): void => {
      if (!homePanel.homePanelVisibility.git) {
        homePanel.setHomeGitDefaultTab(tab)
        setShown((shown) => ({ ...shown, git: true }))
        return
      }
      const git = homeGitPanelRef.current
      const showing = git?.getActiveTab() ?? homePanel.homeGitDefaultTab
      if (showing === tab) {
        setShown((shown) => ({ ...shown, git: false }))
        return
      }
      git?.switchToTab(tab)
      homePanel.setHomeGitDefaultTab(tab)
    }

    const actions: Array<[id: string, ok: boolean, run: () => void]> = [
      [
        'editor-search',
        allowed('editor'),
        () => {
          const editor = homeEditorRef.current
          if (editor) editor.toggleSearch()
          else pendingHomeSearchToggleRef.current = true
          setShown((shown) => ({ ...shown, editor: true }))
        }
      ],
      ['panel-git-diff', allowed('git'), () => gitOn('changes')],
      ['panel-git', allowed('git'), () => gitOn('general')],
      ['panel-editor', allowed('editor'), () => flip('editor')],
      ['panel-processes', allowed('processes'), () => flip('processes')],
      ['panel-automations', allowed('automations'), () => flip('automations')],
      ['panel-tests', testsPanelEnabled && allowed('tests'), () => flip('tests')]
    ]
    const hit = actions.find(([id, ok]) => ok && pressed(id))
    if (!hit) return
    e.preventDefault()
    hit[2]()
  })
  useEffect(() => {
    const listener = withModalGuard(onHomePanelKey)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [onHomePanelKey])
}
