import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  cn
} from '@slayzone/ui'
import { useTabStore } from '@slayzone/tabs-state'
import type { ReactNode } from 'react'
import type { Task } from '@slayzone/task-contracts'
import type { Tag } from '@slayzone/tags/shared'
import type {
  Project,
  ProjectGroup,
  ColumnConfig,
  TopLevelEntryRef
} from '@slayzone/projects-contracts'
import type { OnboardingChecklistState, KeyRecorderComponent, SidebarFooterSlot } from './types'
import { useDialogStore } from '@slayzone/dialogs'
import { SidebarFooterIcons } from './SidebarFooterIcons'
import { SidebarViewSwitcher } from './SidebarViewSwitcher'
import { SidebarToolbar } from './SidebarToolbar'
import type { SidebarMenuEntry } from './toolbar-menu'
import { ShortcutsDialog } from './ShortcutsDialog'
import { SidebarResizeHandle } from './SidebarResizeHandle'
import { getView } from './views/registry'

interface AppSidebarProps {
  projects: Project[]
  projectGroups: ProjectGroup[]
  tasks: Task[]
  selectedProjectId: string
  onSelectProject: (id: string, opts?: { home?: boolean }) => void
  onProjectSettings: (project: Project) => void
  onSettings: () => void
  /** Open Settings › Spaces (the space builder). Omitted = no "Manage spaces…" entries. */
  onManageSpaces?: () => void
  onUsageAnalytics: () => void
  onLeaderboard: () => void
  /** Host decoration of the tree toolbar's pinned Leaderboard button (the rank nudge). */
  leaderboardButtonSlot?: (button: ReactNode) => ReactNode
  // Task navigation is required, not optional: every host must wire it. An
  // unwired handler fails silently (the row still takes the selection outline
  // but nothing opens) — how the web shell once shipped with dead task rows.
  onTaskClick: (taskId: string) => void
  onCloseTab: (taskId: string) => void
  /** Cmd+Click on a tab's close X: close the tab AND shut down its agent. Omitted = plain close. */
  onCloseTabAndShutdownAgent?: (taskId: string) => void
  onOpenTaskInBackground: (taskId: string) => void
  onCreateTemporaryTask: (projectId: string) => void
  zenMode?: boolean
  /** Null: no Getting Started entry (a host without onboarding, the web shell). */
  onboardingChecklist: OnboardingChecklistState | null
  /** App injects the tRPC call toggling native window-button visibility; fork no-ops. */
  onSetWindowButtonVisibility?: (visible: boolean) => void
  /** Convex backend configured — gates the leaderboard + feedback entry points. */
  convexConfigured?: boolean
  /** App-supplied feedback entry, rendered in the footer when convex is configured. */
  feedbackSlot?: ReactNode
  /** App-supplied "Shared" toolbar entry (T-100): files shared with the user on their own; renders nothing while nothing is shared. */
  sharedSlot?: SidebarFooterSlot
  /** App-supplied renderless KeyRecorder, threaded to the shortcuts dialog. */
  keyRecorder: KeyRecorderComponent
  /** Task ids with an active agent session — always pass the tree filter. */
  sessionTaskIds?: Set<string>
  idleByProject?: Map<string, number>
  onReorderProjects: (projectIds: string[]) => void
  onCreateProjectGroup?: (name?: string) => void
  onCreateFolderWithProjects?: (projectIds: string[]) => void
  onRenameProjectGroup?: (id: string, name: string) => void
  onDeleteProjectGroup?: (id: string) => void
  onSetGroupCollapsed?: (id: string, collapsed: boolean) => void
  onReorderTopLevel?: (entries: TopLevelEntryRef[]) => void
  onMoveProjectToGroup?: (projectId: string, groupId: string | null, targetIndex: number) => void
  onReorderProjectsInGroup?: (groupId: string, projectIds: string[]) => void
  onTaskReorder?: (taskIds: string[]) => void
  onTaskMove?: (
    taskId: string,
    newColumnId: string,
    targetIndex: number,
    groupBy: 'none' | 'status' | 'priority'
  ) => void
  onTaskReparent?: (taskId: string, newParentId: string | null, newSiblingTaskIds: string[]) => void
  onTaskBulkReparent?: (
    taskIds: string[],
    newParentId: string | null,
    newSiblingTaskIds: string[]
  ) => void
  onTaskFieldUpdate?: (taskId: string, updates: Partial<Task>) => void
  onTaskBulkFieldUpdate?: (taskIds: string[], updates: Partial<Task>) => void
  onSetTasksPinned?: (taskIds: string[], pinned: boolean) => void
  onSetCollapsed?: (taskId: string, collapsed: boolean) => void
  onPinnedReorder?: (taskIds: string[]) => void
  onSetProjectStarred?: (projectId: string, starred: boolean) => void
  taskContextMenuRender?: (task: Task, child: ReactNode) => ReactNode
  taskBulkContextMenuRender?: (taskIds: string[], child: ReactNode) => ReactNode
  taskProgress?: Map<string, number>
  doneTaskIds?: Set<string>
  columnsByProjectId?: Map<string, ColumnConfig[] | null>
  tags?: Tag[]
  taskTags?: Map<string, string[]>
  blockedTaskIds?: Set<string>
  /** Task id → its agent's latest note, for Tasks blocks showing a status line. */
  taskStatusLines?: ReadonlyMap<string, string>
  /** Tasks with an open ask, for Tasks blocks showing why a task needs you. */
  taskOpenAsks?: ReadonlySet<string>
  /** Host-only More-menu entries for the tree toolbar (explode mode, agent panels, …). */
  toolbarMoreItems?: SidebarMenuEntry[]
  /** Host-supplied usage meter, at the left of the footer toolbar. */
  usageSlot?: ReactNode
  updateState?: UpdateState | null
  /**
   * Host-supplied status card at the top of the footer, above its icon row — the
   * startup progress card (`StartupProgressCard`). A slot, not data: its frequent
   * updates re-render only the host's small component, never the sidebar or the app
   * around it.
   */
  statusSlot?: ReactNode
}

type UpdateState =
  | { phase: 'downloading'; percent: number; version: string | null }
  | { phase: 'ready'; version: string; onRestart: () => void }

function UpdateStatusCard({ state }: { state: UpdateState }) {
  const [restarting, setRestarting] = useState(false)
  const downloading = state.phase === 'downloading'
  const disabled = downloading || restarting
  const handleClick = () => {
    if (state.phase !== 'ready' || restarting) return
    setRestarting(true)
    state.onRestart()
  }
  const showSpinner = downloading || restarting
  return (
    <div className="px-2">
      <button
        type="button"
        onClick={handleClick}
        disabled={disabled}
        className={cn(
          'relative w-full flex items-center gap-2.5 rounded-md border border-border bg-surface-2 px-3 py-2 text-left transition-colors overflow-hidden',
          state.phase === 'ready' && !restarting ? 'hover:bg-surface-3' : 'cursor-default'
        )}
      >
        {showSpinner ? (
          <Loader2 className="size-3 text-green-500 animate-spin shrink-0" />
        ) : (
          <span className="relative flex size-2 shrink-0">
            <span className="absolute inset-0 rounded-full bg-green-500 opacity-75 animate-ping" />
            <span className="relative rounded-full bg-green-500 size-2" />
          </span>
        )}
        <span className="flex flex-col leading-tight flex-1 min-w-0">
          <span className="text-xs font-medium text-foreground">
            {downloading ? 'Downloading update' : restarting ? 'Restarting…' : 'Update ready'}
          </span>
          <span className="text-[10px] text-muted-foreground tabular-nums">
            {downloading ? `${state.percent}%` : restarting ? 'Installing' : 'Click to restart'}
          </span>
        </span>
        {state.version && (
          <span className="shrink-0 rounded-full bg-green-500/15 text-green-500 px-2 py-0.5 text-[10px] font-medium tabular-nums">
            v{state.version}
          </span>
        )}
        {downloading && (
          <span
            aria-hidden
            className="absolute bottom-0 left-0 h-0.5 bg-green-500 transition-[width] duration-300"
            style={{ width: `${state.percent}%` }}
          />
        )}
      </button>
    </div>
  )
}

export function AppSidebar({
  projects,
  projectGroups,
  tasks,
  selectedProjectId,
  onSelectProject,
  onProjectSettings,
  onSettings,
  onManageSpaces,
  onUsageAnalytics,
  onLeaderboard,
  leaderboardButtonSlot,
  onTaskClick,
  onCloseTab,
  onCloseTabAndShutdownAgent,
  onOpenTaskInBackground,
  onCreateTemporaryTask,
  zenMode,
  onboardingChecklist,
  onSetWindowButtonVisibility,
  convexConfigured,
  feedbackSlot,
  sharedSlot,
  keyRecorder,
  sessionTaskIds,
  idleByProject,
  onReorderProjects,
  onCreateProjectGroup,
  onCreateFolderWithProjects,
  onRenameProjectGroup,
  onDeleteProjectGroup,
  onSetGroupCollapsed,
  onReorderTopLevel,
  onMoveProjectToGroup,
  onReorderProjectsInGroup,
  onTaskReorder,
  onTaskMove,
  onTaskReparent,
  onTaskBulkReparent,
  onTaskFieldUpdate,
  onTaskBulkFieldUpdate,
  onSetTasksPinned,
  onSetCollapsed,
  onPinnedReorder,
  onSetProjectStarred,
  taskContextMenuRender,
  taskBulkContextMenuRender,
  taskProgress,
  doneTaskIds,
  columnsByProjectId,
  tags,
  taskTags,
  blockedTaskIds,
  taskStatusLines,
  taskOpenAsks,
  toolbarMoreItems,
  usageSlot,
  updateState,
  statusSlot
}: AppSidebarProps) {
  const shortcutsOpen = useDialogStore((s) => s.shortcutsOpen)
  const sidebarView = useTabStore((s) => s.sidebarView)
  const setSidebarView = useTabStore((s) => s.setSidebarView)
  const sidebarWidth = useTabStore((s) => s.sidebarWidth)
  const setSidebarWidth = useTabStore((s) => s.setSidebarWidth)
  const sidebarAutoHide = useTabStore((s) => s.sidebarAutoHide)
  const setSidebarAutoHide = useTabStore((s) => s.setSidebarAutoHide)
  const view = getView(sidebarView)

  const [hoverRevealed, setHoverRevealed] = useState(false)
  const [resizing, setResizing] = useState(false)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const cancelClose = useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }, [])

  const scheduleClose = useCallback(() => {
    cancelClose()
    const tick = () => {
      // Keep card open while a dropdown / context menu / popover / dialog is
      // *actually open*. Radix lazy-mounted dialogs stay in DOM after close
      // with data-state="closed", so filter by data-state="open" — otherwise
      // any once-opened dialog blocks auto-close forever.
      if (
        document.querySelector(
          '[role="menu"][data-state="open"], [role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]'
        )
      ) {
        closeTimerRef.current = setTimeout(tick, 200)
        return
      }
      setHoverRevealed(false)
      closeTimerRef.current = null
    }
    closeTimerRef.current = setTimeout(tick, 400)
  }, [cancelClose])

  useEffect(() => () => cancelClose(), [cancelClose])

  const autoHideActive = sidebarAutoHide && !zenMode
  const buttonsVisible = !zenMode && (!autoHideActive || hoverRevealed)
  useEffect(() => {
    onSetWindowButtonVisibility?.(buttonsVisible)
  }, [buttonsVisible, onSetWindowButtonVisibility])
  const isResizable = !zenMode && !!view.resizable
  const effectiveWidth = isResizable ? (sidebarWidth ?? view.defaultWidth ?? 288) : null

  const sidebarBody = (
    <Sidebar
      collapsible="none"
      style={effectiveWidth != null ? { width: effectiveWidth } : undefined}
      className={cn(
        'relative h-svh',
        zenMode && '!w-0 overflow-hidden',
        !zenMode && effectiveWidth == null && view.width,
        autoHideActive && 'shadow-[0_0_60px_-10px_rgba(0,0,0,0.6)]'
      )}
    >
      <SidebarContent
        className={cn('scrollbar-hide', sidebarView === 'tree' ? 'overflow-hidden' : 'pt-11 pb-4')}
      >
        <SidebarGroup className={sidebarView === 'tree' ? 'pt-0 pb-0 min-h-0 flex-1' : undefined}>
          <SidebarGroupContent className={sidebarView === 'tree' ? 'h-full min-h-0' : undefined}>
            {view.render({
              projects,
              projectGroups,
              tasks,
              selectedProjectId,
              onSelectProject,
              onProjectSettings,
              onTaskClick,
              onCloseTab,
              onCloseTabAndShutdownAgent,
              onOpenTaskInBackground,
              onCreateTemporaryTask,
              onReorderProjects,
              onCreateProjectGroup,
              onCreateFolderWithProjects,
              onRenameProjectGroup,
              onDeleteProjectGroup,
              onSetGroupCollapsed,
              onReorderTopLevel,
              onMoveProjectToGroup,
              onReorderProjectsInGroup,
              onTaskReorder,
              onTaskMove,
              onTaskReparent,
              onTaskBulkReparent,
              onTaskFieldUpdate,
              onTaskBulkFieldUpdate,
              onSetTasksPinned,
              onSetCollapsed,
              onPinnedReorder,
              onSetProjectStarred,
              sessionTaskIds,
              idleByProject,
              taskContextMenuRender,
              taskBulkContextMenuRender,
              taskProgress,
              doneTaskIds,
              columnsByProjectId,
              tags,
              taskTags,
              blockedTaskIds,
              taskStatusLines,
              taskOpenAsks,
              usageSlot,
              onManageSpaces
            })}
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter
        className={cn(
          'gap-3',
          view.footerLayout === 'horizontal' ? 'py-2 border-t border-border/60' : 'py-4'
        )}
      >
        {statusSlot}
        {view.footerLayout === 'horizontal' ? (
          <>
            <SidebarToolbar
              leadingSlot={usageSlot}
              projects={projects}
              onboardingChecklist={onboardingChecklist}
              onSettings={onSettings}
              onUsageAnalytics={onUsageAnalytics}
              onLeaderboard={onLeaderboard}
              leaderboardButtonSlot={leaderboardButtonSlot}
              onCreateProjectGroup={onCreateProjectGroup}
              convexConfigured={convexConfigured}
              moreItems={toolbarMoreItems}
              sharedSlot={sharedSlot}
              onManageSpaces={onManageSpaces}
            />
            {/* The toolbar's "Send feedback" opens it; the slot shows no button of its own here. */}
            {convexConfigured && feedbackSlot}
          </>
        ) : (
          <>
            <SidebarFooterIcons
              layout={view.footerLayout}
              tasks={tasks}
              onTaskClick={onTaskClick}
              onSettings={onSettings}
              onUsageAnalytics={onUsageAnalytics}
              onLeaderboard={onLeaderboard}
              onboardingChecklist={onboardingChecklist}
              convexConfigured={convexConfigured}
              feedbackSlot={feedbackSlot}
              sharedSlot={sharedSlot}
            />
            <div className="flex justify-center">
              <SidebarViewSwitcher
                current={sidebarView}
                onChange={setSidebarView}
                compact
                autoHide={sidebarAutoHide}
                onToggleAutoHide={() => setSidebarAutoHide(!sidebarAutoHide)}
              />
            </div>
          </>
        )}
        <ShortcutsDialog
          open={shortcutsOpen}
          onOpenChange={(open) =>
            open
              ? useDialogStore.getState().openShortcuts()
              : useDialogStore.getState().closeShortcuts()
          }
          keyRecorder={keyRecorder}
        />
        {updateState && <UpdateStatusCard state={updateState} />}
      </SidebarFooter>
      {isResizable && effectiveWidth != null && (
        <SidebarResizeHandle
          currentWidth={effectiveWidth}
          minWidth={view.minWidth ?? 200}
          maxWidth={view.maxWidth ?? 600}
          defaultWidth={view.defaultWidth ?? 288}
          onChange={setSidebarWidth}
          onReset={() => setSidebarWidth(null)}
          onDragStateChange={setResizing}
        />
      )}
    </Sidebar>
  )

  if (autoHideActive) {
    return (
      <>
        {/* Zero-width height anchor so the parent flex row keeps its h-svh height
            (the floating sidebar below is `fixed` and contributes no flow height). */}
        <div className="h-svh w-0 shrink-0" aria-hidden />
        {/* Hover trigger strip on far left edge */}
        <div
          className="fixed inset-y-0 left-0 w-2 z-30"
          onMouseEnter={() => {
            cancelClose()
            setHoverRevealed(true)
          }}
        />
        {/* Floating card overlay (with right-edge spatial grace buffer) */}
        <div
          // Marks the card as a popover-class overlay so the browser
          // WebContentsView hides itself while the card covers it (native
          // views always render above renderer DOM — z-index can't beat them).
          data-slot={hoverRevealed ? 'sidebar-reveal-overlay' : undefined}
          className={cn(
            'fixed inset-y-0 left-0 z-40 transition-transform duration-200 ease-out pr-10',
            hoverRevealed ? 'translate-x-0' : '-translate-x-full pointer-events-none'
          )}
          onMouseEnter={() => {
            cancelClose()
            setHoverRevealed(true)
          }}
          onMouseLeave={() => {
            if (!resizing) scheduleClose()
          }}
        >
          {sidebarBody}
        </div>
      </>
    )
  }

  return sidebarBody
}
