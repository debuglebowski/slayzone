import React, {
  Suspense,
  type ComponentProps,
  type Dispatch,
  type SetStateAction,
  type RefObject,
  type KeyboardEventHandler
} from 'react'
import {
  Kanban,
  GitBranch,
  FileCode,
  Cpu,
  FlaskConical,
  Zap,
  Lock,
  AlertTriangle,
  RefreshCw
} from 'lucide-react'
import { useTRPCClient } from './trpc'
import { Button, PanelToggle, cn } from '@slayzone/ui'
import type { Task } from '@slayzone/task-contracts'
import type { Project } from '@slayzone/projects-contracts'
import type { Tag } from '@slayzone/tags/shared'
import { defaultProjectRoot, placementOn } from '@slayzone/projects-contracts'
import {
  ProjectLockPopover,
  ProjectLockScreen,
  clearLockOverrides,
  useProjectLockState
} from '@slayzone/projects'
import { ResizeHandle } from '@slayzone/task/client/ResizeHandle'
import {
  useGlobalPanelSizes,
  applyBoundaryResize,
  effectiveLayout,
  unstretchPx
} from '@slayzone/task/client/usePanelSizes'
import { usePanelConfig } from '@slayzone/task/client/usePanelConfig'
import { getViewConfig } from '@slayzone/tasks/hooks'
import { ProjectTaskLibrary } from '@slayzone/tasks/client'
import { useHomePanel, HOME_PANEL_SIZE_KEY } from './useHomePanel'
import { useHomeRepos } from './useHomeRepos'
import { ProjectsEmptyState } from './ProjectsEmptyState'
import {
  FilterBar,
  KanbanBoard,
  KanbanListView,
  UnifiedGitPanel,
  FileEditorView,
  ProcessesPanel,
  TestPanel,
  AutomationsPanel
} from './lazy'

// Minimal structural shapes for app-chrome props — the Electron app passes
// richer objects; only these fields are read here. Keeps @slayzone/home
// decoupled from app-local agent-panel state + settings-tab constants.
type GlobalAgentPanelState = { isOpen: boolean }
type AgentStatusState = { isLocked: boolean }
type ProjectSettingsTab = string

type KanbanProps = ComponentProps<typeof KanbanBoard>
type FilterBarProps = ComponentProps<typeof FilterBar>
type PanelSizesApi = ReturnType<typeof useGlobalPanelSizes>
type PanelConfigApi = ReturnType<typeof usePanelConfig>
type HomePanelApi = ReturnType<typeof useHomePanel>

export interface HomeDetailProps {
  durationLocked: boolean
  selectedProject: Project | null
  selectedProjectId: string
  projects: Project[]
  /** False until at least one hub's projects have loaded, so an empty list is real. */
  projectsLoaded?: boolean
  refreshData: () => Promise<void>
  isRefreshing: boolean
  refreshErrors: string[]
  updateProject: (project: Project) => void
  updateTask: (task: Task) => void
  projectNameInputRef: RefObject<HTMLTextAreaElement | null>
  projectNameValue: string
  setProjectNameValue: Dispatch<SetStateAction<string>>
  handleProjectNameSave: () => void | Promise<void>
  handleProjectNameKeyDown: KeyboardEventHandler<HTMLTextAreaElement>
  projectPathMissing: boolean
  /** The folder exists but is outside its computer's allowed folders. */
  projectPathRefused?: boolean
  handleFixProjectPath: () => void
  filter: FilterBarProps['filter']
  setFilter: FilterBarProps['onChange']
  projectTags: Tag[]
  homePanel: HomePanelApi
  homePanelConfig: PanelConfigApi['config']
  isHomePanelEnabled: PanelConfigApi['isBuiltinEnabled']
  panelSizes: PanelSizesApi[0]
  updatePanelSizes: PanelSizesApi[1]
  resetPanelSize: PanelSizesApi[2]
  testsPanelEnabled: boolean
  testGroupBy: ComponentProps<typeof TestPanel>['groupBy']
  isViewActive: boolean
  isHomeTabActive: boolean
  tasks: Task[]
  displayTasks: KanbanProps['tasks']
  taskTags: KanbanProps['taskTags']
  blockedTaskIds: KanbanProps['blockedTaskIds']
  handleTaskMove: KanbanProps['onTaskMove']
  handleTaskBulkMove: KanbanProps['onTaskBulkMove']
  reorderTasks: KanbanProps['onTaskReorder']
  handleTaskClick: (task: Task) => void
  handleTaskTagsChange: KanbanProps['onTaskTagsChange']
  contextMenuUpdate: KanbanProps['onUpdateTask']
  bulkContextMenuUpdate: KanbanProps['onBulkUpdateTasks']
  clearBlockers: KanbanProps['onClearBlockers']
  archiveTask: KanbanProps['onArchiveTask']
  deleteTask: (taskId: string) => Promise<void>
  bulkDelete: KanbanProps['onBulkDeleteTasks']
  archiveTasks: KanbanProps['onArchiveAllTasks']
  activeAgentTaskIds: KanbanProps['activeAgentTaskIds']
  shutdownAgentForTask: KanbanProps['onShutdownAgent']
  pauseAgentForTask: KanbanProps['onPauseAgent']
  globalAgentPanelState: GlobalAgentPanelState
  agentStatusState: AgentStatusState
  // Method syntax (bivariant params) so the Electron app's richer
  // openProjectSettings (union initialTab + extra options) stays assignable to
  // this shared, decoupled signature.
  openProjectSettings(project: Project, options?: { initialTab?: ProjectSettingsTab }): void
  panelGitShortcut: string | null
  panelEditorShortcut: string | null
  panelProcessesShortcut: string | null
  panelTestsShortcut: string | null
  panelAutomationsShortcut: string | null
}

export function HomeDetail({
  durationLocked,
  selectedProject,
  selectedProjectId,
  projects,
  projectsLoaded = true,
  refreshData,
  isRefreshing,
  refreshErrors,
  updateProject,
  updateTask,
  projectNameInputRef,
  projectNameValue,
  setProjectNameValue,
  handleProjectNameSave,
  handleProjectNameKeyDown,
  projectPathMissing,
  projectPathRefused = false,
  handleFixProjectPath,
  filter,
  setFilter,
  projectTags,
  homePanel,
  homePanelConfig,
  isHomePanelEnabled,
  panelSizes,
  updatePanelSizes,
  resetPanelSize,
  testsPanelEnabled,
  testGroupBy,
  isViewActive,
  isHomeTabActive,
  tasks,
  displayTasks,
  taskTags,
  blockedTaskIds,
  handleTaskMove,
  handleTaskBulkMove,
  reorderTasks,
  handleTaskClick,
  handleTaskTagsChange,
  contextMenuUpdate,
  bulkContextMenuUpdate,
  clearBlockers,
  archiveTask,
  deleteTask,
  bulkDelete,
  archiveTasks,
  activeAgentTaskIds,
  shutdownAgentForTask,
  pauseAgentForTask,
  globalAgentPanelState,
  agentStatusState,
  openProjectSettings,
  panelGitShortcut,
  panelEditorShortcut,
  panelProcessesShortcut,
  panelTestsShortcut,
  panelAutomationsShortcut
}: HomeDetailProps): React.JSX.Element {
  const trpcClient = useTRPCClient()
  // Here, not in the caller: inside the Home view's hub scope (the selected project's hub).
  const { homeResolvedRepo, homeDetectedRepos, handleHomeRepoChange } = useHomeRepos(
    selectedProject,
    updateProject
  )
  const {
    homeContainerRef,
    homeContainerWidth,
    homeEditorRefCallback,
    homeGitDefaultTab,
    homeGitPanelRef,
    homeLeftCount,
    homePanelVisibility,
    homeRenderOrder,
    homeResolved,
    homeResolvedWidths,
    orderedHomePanelIds,
    setHomeGitDefaultTab,
    setHomePanelVisibility
  } = homePanel
  const { overrideActive: lockOverrideActive } = useProjectLockState(selectedProject)
  return (
    <div id="home-detail" className="flex flex-col flex-1 h-full p-4">
      {durationLocked && selectedProject?.lock_config ? (
        <ProjectLockScreen
          // Fresh countdown per project + lock — remaining is sampled at mount.
          key={`${selectedProject.id}:${selectedProject.lock_config.locked_until ?? ''}`}
          project={selectedProject}
          lockedUntil={selectedProject.lock_config?.locked_until}
          schedule={selectedProject.lock_config?.schedule}
          onUnlocked={updateProject}
        />
      ) : projects.length === 0 ? (
        <>
          {refreshErrors.length > 0 && (
            <p role="alert" className="text-sm text-destructive window-no-drag">
              Couldn’t refresh: {refreshErrors.join(', ')}. Some data may be out of date.
            </p>
          )}
          {projectsLoaded && <ProjectsEmptyState />}
        </>
      ) : (
        <>
          <header className="mb-4 window-no-drag space-y-2">
            <div className="flex items-center gap-4">
              <div className="flex-shrink-0">
                <textarea
                  ref={selectedProject ? projectNameInputRef : undefined}
                  value={selectedProject ? projectNameValue : 'No project selected'}
                  readOnly={!selectedProject}
                  tabIndex={selectedProject ? undefined : -1}
                  onChange={
                    selectedProject ? (e) => setProjectNameValue(e.target.value) : undefined
                  }
                  onBlur={selectedProject ? handleProjectNameSave : undefined}
                  onKeyDown={selectedProject ? handleProjectNameKeyDown : undefined}
                  className={cn(
                    'text-2xl font-bold bg-transparent border-none outline-none resize-none p-0',
                    selectedProject ? 'cursor-text' : 'cursor-default select-none'
                  )}
                  style={
                    {
                      caretColor: 'currentColor',
                      fieldSizing: 'content'
                    } as React.CSSProperties
                  }
                  rows={1}
                />
              </div>
              <Button
                variant="ghost"
                size="icon"
                className="size-7 shrink-0"
                aria-label="Refresh projects and tasks"
                title="Refresh projects and tasks from all hubs"
                disabled={isRefreshing}
                onClick={() => void refreshData()}
              >
                <RefreshCw className={cn('size-3.5', isRefreshing && 'animate-spin')} />
              </Button>
              {selectedProject && (
                <ProjectTaskLibrary
                  key={selectedProject.id}
                  project={selectedProject}
                  tasks={tasks}
                  onOpen={handleTaskClick}
                  onUpdate={updateTask}
                  onDelete={deleteTask}
                />
              )}
              {projects.length > 0 && !(projectPathMissing && selectedProjectId) && (
                <div className="ml-auto flex items-center gap-1">
                  {selectedProject && lockOverrideActive && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 gap-1.5 px-2 text-xs font-medium text-amber-600 dark:text-amber-400"
                      onClick={() => {
                        clearLockOverrides(selectedProject.id)
                        updateProject(selectedProject)
                      }}
                    >
                      <Lock className="size-3.5" />
                      Re-lock
                    </Button>
                  )}
                  {selectedProject && (
                    <ProjectLockPopover project={selectedProject} onUpdated={updateProject} />
                  )}
                  <div className="h-4 w-px bg-border" />
                  <Suspense fallback={null}>
                    <FilterBar
                      filter={filter}
                      onChange={setFilter}
                      tags={projectTags}
                      columns={selectedProject?.columns_config}
                      projectId={selectedProject?.id}
                    />
                  </Suspense>
                </div>
              )}
              {projects.length > 0 &&
                (() => {
                  const entries: Record<
                    string,
                    {
                      id: string
                      icon: typeof Kanban
                      label: string
                      shortcut?: string | null
                      active: boolean
                      disabled: boolean
                    }
                  > = {
                    kanban: {
                      id: 'kanban',
                      icon: Kanban,
                      label: 'Kanban',
                      active: homePanelVisibility.kanban,
                      disabled: !selectedProjectId
                    },
                    git: {
                      id: 'git',
                      icon: GitBranch,
                      label: 'Git',
                      shortcut: panelGitShortcut,
                      active: homePanelVisibility.git,
                      disabled: !selectedProjectId
                    },
                    editor: {
                      id: 'editor',
                      icon: FileCode,
                      label: 'Editor',
                      shortcut: panelEditorShortcut,
                      active: homePanelVisibility.editor,
                      disabled: !selectedProjectId
                    },
                    processes: {
                      id: 'processes',
                      icon: Cpu,
                      label: 'Processes',
                      shortcut: panelProcessesShortcut,
                      active: homePanelVisibility.processes,
                      disabled: !selectedProjectId
                    },
                    tests: {
                      id: 'tests',
                      icon: FlaskConical,
                      label: 'Tests',
                      shortcut: panelTestsShortcut,
                      active: homePanelVisibility.tests,
                      disabled: !selectedProjectId
                    },
                    automations: {
                      id: 'automations',
                      icon: Zap,
                      label: 'Automations',
                      shortcut: panelAutomationsShortcut,
                      active: homePanelVisibility.automations,
                      disabled: !selectedProjectId
                    }
                  }
                  const ordered = orderedHomePanelIds
                    .map((id) => entries[id])
                    .filter((e): e is NonNullable<typeof e> => !!e)
                    .filter((p) => p.id === 'kanban' || isHomePanelEnabled(p.id, 'home'))
                    .filter((p) => p.id !== 'tests' || testsPanelEnabled)
                  return (
                    <div className="min-w-0">
                      <PanelToggle
                        panels={ordered}
                        onChange={(id, active) =>
                          setHomePanelVisibility((prev) => ({
                            ...prev,
                            [id]: active
                          }))
                        }
                      />
                    </div>
                  )
                })()}
            </div>
            {refreshErrors.length > 0 && (
              <p role="alert" className="text-sm text-destructive">
                Couldn’t refresh: {refreshErrors.join(', ')}. Some data may be out of date.
              </p>
            )}
          </header>

          {projectPathMissing && selectedProjectId ? (
            <div className="flex-1 flex items-center justify-center">
              <div className="text-center space-y-4">
                <AlertTriangle className="h-8 w-8 text-amber-500 mx-auto" />
                <p className="text-lg font-medium">
                  {projectPathRefused
                    ? 'Project folder is outside the folders this computer allows'
                    : 'Project path not found'}
                </p>
                <p className="text-sm text-muted-foreground">
                  <code className="bg-muted px-2 py-1 rounded">
                    {
                      placementOn(
                        projects.find((p) => p.id === selectedProjectId),
                        projects.find((p) => p.id === selectedProjectId)?.resolved_computer_id
                      )?.path
                    }
                  </code>
                </p>
                <Button onClick={handleFixProjectPath}>Update path</Button>
              </div>
            </div>
          ) : (
            <div ref={homeContainerRef} className="flex-1 min-h-0 flex overflow-x-auto">
              {homeRenderOrder.map((id, j) => {
                const projectPath =
                  homeResolvedRepo.path ??
                  defaultProjectRoot(projects.find((p) => p.id === selectedProjectId)) ??
                  null
                const sizeKey = HOME_PANEL_SIZE_KEY[id]
                const w = homeResolvedWidths[sizeKey] ?? 400
                // Cluster boundary (left→right anchor): the leftover gap sits
                // just before the boundary handle (or the left edge if no
                // left cluster).
                const isClusterBoundary = j === homeLeftCount && homeResolved.rightKeys.length > 0
                // A handle renders before every panel except the very first —
                // including the boundary (last-left ↔ first-right).
                const leftId = j > 0 ? homeRenderOrder[j - 1] : undefined
                const leftL = leftId
                  ? effectiveLayout(HOME_PANEL_SIZE_KEY[leftId], homePanelConfig, panelSizes)
                  : undefined
                const rightL = effectiveLayout(sizeKey, homePanelConfig, panelSizes)
                return (
                  <React.Fragment key={id}>
                    {isClusterBoundary && (
                      <div
                        aria-hidden
                        data-testid="panel-gap"
                        className="shrink-0"
                        style={{ width: homeResolved.gapPx }}
                      />
                    )}
                    {leftId && leftL && (
                      <ResizeHandle
                        leftWidth={homeResolvedWidths[HOME_PANEL_SIZE_KEY[leftId]] ?? 400}
                        rightWidth={w}
                        leftMinWidth={homeResolved.minPx[HOME_PANEL_SIZE_KEY[leftId]] ?? 200}
                        rightMinWidth={homeResolved.minPx[sizeKey] ?? 200}
                        leftMaxWidth={homeResolved.maxPx[HOME_PANEL_SIZE_KEY[leftId]]}
                        rightMaxWidth={homeResolved.maxPx[sizeKey]}
                        onResize={(lw, rw) =>
                          updatePanelSizes(
                            applyBoundaryResize(
                              leftL,
                              rightL,
                              HOME_PANEL_SIZE_KEY[leftId],
                              sizeKey,
                              unstretchPx(homeResolved, HOME_PANEL_SIZE_KEY[leftId], lw),
                              unstretchPx(homeResolved, sizeKey, rw),
                              homeContainerWidth
                            )
                          )
                        }
                        onReset={() => {
                          resetPanelSize(HOME_PANEL_SIZE_KEY[leftId])
                          resetPanelSize(sizeKey)
                        }}
                      />
                    )}
                    <div
                      className={cn(
                        'shrink-0 min-h-0 overflow-hidden',
                        cn(
                          'rounded-lg border border-border',
                          id === 'kanban' &&
                            Object.values(homePanelVisibility).filter(Boolean).length <= 1 &&
                            !globalAgentPanelState.isOpen &&
                            !agentStatusState.isLocked
                            ? 'border-transparent'
                            : id === 'kanban'
                              ? 'bg-surface-1 p-3'
                              : 'bg-surface-1'
                        )
                      )}
                      style={{ width: w }}
                    >
                      {id === 'kanban' && filter.viewMode !== 'list' && (
                        <Suspense fallback={null}>
                          <KanbanBoard
                            tasks={displayTasks}
                            columns={selectedProject?.columns_config}
                            viewConfig={getViewConfig(filter)}
                            isActive={isHomeTabActive}
                            onTaskMove={handleTaskMove}
                            onTaskBulkMove={handleTaskBulkMove}
                            onTaskReorder={reorderTasks}
                            onTaskClick={handleTaskClick}
                            cardProperties={filter.cardProperties}
                            taskTags={taskTags}
                            tags={projectTags}
                            onTaskTagsChange={handleTaskTagsChange}
                            blockedTaskIds={blockedTaskIds}
                            allProjects={projects}
                            onUpdateTask={contextMenuUpdate}
                            onBulkUpdateTasks={bulkContextMenuUpdate}
                            onClearBlockers={clearBlockers}
                            onArchiveTask={archiveTask}
                            onDeleteTask={deleteTask}
                            onBulkDeleteTasks={bulkDelete}
                            onArchiveAllTasks={archiveTasks}
                            activeAgentTaskIds={activeAgentTaskIds}
                            onShutdownAgent={shutdownAgentForTask}
                            onPauseAgent={pauseAgentForTask}
                            selectionResetKey={selectedProjectId}
                          />
                        </Suspense>
                      )}
                      {id === 'kanban' && filter.viewMode === 'list' && (
                        <Suspense fallback={null}>
                          <KanbanListView
                            tasks={displayTasks}
                            columns={selectedProject?.columns_config}
                            viewConfig={getViewConfig(filter)}
                            onTaskMove={handleTaskMove}
                            onTaskReorder={reorderTasks}
                            onTaskClick={handleTaskClick}
                            cardProperties={filter.cardProperties}
                            blockedTaskIds={blockedTaskIds}
                            allProjects={projects}
                            onUpdateTask={contextMenuUpdate}
                            onArchiveTask={archiveTask}
                            onDeleteTask={deleteTask}
                            tags={projectTags}
                            taskTags={taskTags}
                            onTaskTagsChange={handleTaskTagsChange}
                            activeAgentTaskIds={activeAgentTaskIds}
                            onShutdownAgent={shutdownAgentForTask}
                            onPauseAgent={pauseAgentForTask}
                          />
                        </Suspense>
                      )}
                      {id === 'git' && (
                        <Suspense
                          fallback={<div className="h-full animate-pulse bg-muted/30 rounded" />}
                        >
                          <UnifiedGitPanel
                            ref={homeGitPanelRef}
                            projectId={selectedProjectId}
                            projectPath={projectPath}
                            visible={isViewActive}
                            defaultTab={homeGitDefaultTab}
                            onTabChange={setHomeGitDefaultTab}
                            tasks={tasks}
                            filter={filter}
                            projects={projects}
                            onTaskClick={(t) => handleTaskClick(t)}
                            onUpdateTask={(data) =>
                              trpcClient.task.update.mutate(data).then((t) => {
                                updateTask(t)
                                return t
                              })
                            }
                            detectedRepos={homeDetectedRepos}
                            selectedRepoName={selectedProject?.selected_repo}
                            isRepoStale={homeResolvedRepo.stale}
                            onRepoChange={handleHomeRepoChange}
                          />
                        </Suspense>
                      )}
                      {id === 'editor' && (
                        <Suspense>
                          <FileEditorView
                            ref={homeEditorRefCallback}
                            projectPath={projectPath ?? ''}
                            // The project's files (its path scope, §9 Phase 7b): the
                            // computer confines every editor path to its folder.
                            target={
                              selectedProjectId ? { projectId: selectedProjectId } : undefined
                            }
                          />
                        </Suspense>
                      )}
                      {id === 'processes' && (
                        <Suspense
                          fallback={<div className="h-full animate-pulse bg-muted/30 rounded" />}
                        >
                          <ProcessesPanel
                            taskId={null}
                            projectId={selectedProjectId}
                            cwd={projectPath}
                          />
                        </Suspense>
                      )}
                      {id === 'tests' && (
                        <Suspense
                          fallback={<div className="h-full animate-pulse bg-muted/30 rounded" />}
                        >
                          <TestPanel
                            projectId={selectedProjectId}
                            projectPath={projectPath}
                            groupBy={testGroupBy}
                            onOpenSettings={() => {
                              if (selectedProject)
                                openProjectSettings(selectedProject, {
                                  initialTab: 'tests'
                                })
                            }}
                          />
                        </Suspense>
                      )}
                      {id === 'automations' && (
                        <Suspense
                          fallback={<div className="h-full animate-pulse bg-muted/30 rounded" />}
                        >
                          <AutomationsPanel
                            projectId={selectedProjectId}
                            columns={selectedProject?.columns_config}
                          />
                        </Suspense>
                      )}
                    </div>
                  </React.Fragment>
                )
              })}
            </div>
          )}
        </>
      )}
    </div>
  )
}
