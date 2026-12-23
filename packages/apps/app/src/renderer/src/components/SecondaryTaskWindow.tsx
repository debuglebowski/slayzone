import { useEffect, useState, useCallback, lazy, Suspense } from 'react'
import { Pin } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { useSubscription } from '@slayzone/transport/client'
import { KeptBrowserRelays, useBrowserEngagementForwarder } from '@slayzone/task-browser/client'
import { useTRPC, useTRPCClient } from '../trpc'
import type { Task, PanelVisibility } from '@slayzone/task-contracts'
import { ComputerListFresh } from '@slayzone/task/client/ComputerListFresh'
import { TaskShell } from '@slayzone/task/client/TaskShell'
import { settleDeleteTaskResult } from '@slayzone/task/client/deleteTaskResult'

const TaskDetailPage = lazy(() =>
  import('@slayzone/task/client/TaskDetailPage').then((m) => ({ default: m.TaskDetailPage }))
)
import {
  fetchTaskDetail,
  isTaskDetailTimeoutError,
  type TaskDetailData
} from '@slayzone/task/client/taskDetailCache'
import { AUTO_RETRY_DELAYS_MS } from './ErrorBoundary'
import { useTaskScopedQueriesFreshOnTasksChanged } from '@slayzone/task/client/taskScopedQueries'
import { Tooltip, TooltipTrigger, TooltipContent, cn } from '@slayzone/ui'
import { BoostPill } from '@/components/usage/BoostPill'
import { UsagePopover } from '@/components/usage/UsagePopover'
import { useUsage } from '@/components/usage/useUsage'

interface Props {
  taskId: string
}

const DEFAULT_PANEL_VIS: PanelVisibility = {
  terminal: false,
  browser: false,
  diff: false,
  settings: false,
  editor: false,
  artifacts: false,
  processes: false
}

export function SecondaryTaskWindow({ taskId: initialTaskId }: Props) {
  const trpc = useTRPC()
  const trpcClient = useTRPCClient()
  // This window has no board, so it gets no board-driven refresh: refresh the task's
  // per-task queries (artifacts, tags, sub-tasks) on external changes here.
  useTaskScopedQueriesFreshOnTasksChanged()
  // Input in this window's web views → the task's hub (idle-close, `slay browser` owner).
  // The main window may be closed (macOS), so this window forwards its own.
  useBrowserEngagementForwarder()
  const [taskId, setTaskId] = useState(initialTaskId)
  const [data, setData] = useState<TaskDetailData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [followPrimary, setFollowPrimary] = useState(false)
  const [panelVis, setPanelVis] = useState<PanelVisibility>(DEFAULT_PANEL_VIS)
  // Loads of `taskId` in a row that timed out (hub too busy to answer). Each one
  // keeps the shell up and re-runs the load after the matching backoff delay, the
  // same policy as the main window's task panes — a timeout is not a dead end.
  // Keyed by task so following another task starts the count over.
  const [timedOut, setTimedOut] = useState({ taskId, count: 0 })
  const timeouts = timedOut.taskId === taskId ? timedOut.count : 0
  const { data: usageData, refresh: refreshUsage } = useUsage()

  useEffect(() => {
    if (!followPrimary) return
    let alive = true
    trpcClient.app.taskWindows.getPrimaryActive.query().then((id) => {
      if (alive && id && id !== taskId) setTaskId(id)
    })
    return () => {
      alive = false
    }
  }, [followPrimary, trpcClient]) // eslint-disable-line react-hooks/exhaustive-deps

  useSubscription(
    trpc.app.taskWindows.onPrimaryActiveChanged.subscriptionOptions(undefined, {
      enabled: followPrimary,
      onData: (id) => {
        if (id) setTaskId(id)
      }
    })
  )

  // Promise chain (not async/await) so every setState visibly runs after the
  // fetch settles; `then(onFulfilled, onRejected)` keeps the single-tick timing.
  const loadTask = useCallback(
    (): Promise<void> =>
      fetchTaskDetail(taskId).then(
        (detail) => {
          if (!detail) {
            setError(`Task not found: ${taskId}`)
            return
          }
          setError(null)
          setTimedOut({ taskId, count: 0 })
          setData(detail)
          document.title = `${detail.task.title} — SlayZone`
        },
        (e: unknown) => {
          if (isTaskDetailTimeoutError(e))
            setTimedOut((prev) => ({
              taskId,
              count: prev.taskId === taskId ? prev.count + 1 : 1
            }))
          else setError(String(e))
        }
      ),
    [taskId]
  )

  useEffect(() => {
    loadTask()
  }, [loadTask])

  useEffect(() => {
    if (timeouts === 0) return
    const timer = setTimeout(
      () => void loadTask(),
      AUTO_RETRY_DELAYS_MS[Math.min(timeouts, AUTO_RETRY_DELAYS_MS.length) - 1]
    )
    return () => clearTimeout(timer)
  }, [timeouts, loadTask])

  const handleTaskUpdated = useCallback((updated: Task) => {
    setData((prev) => (prev ? { ...prev, task: updated } : prev))
    if (updated.title) document.title = `${updated.title} — SlayZone`
  }, [])

  const handleClose = useCallback(() => {
    void trpcClient.app.window.close.mutate()
  }, [trpcClient])

  const project = data?.project ?? null
  // Its own window has no board: ask the hub how many projects there are.
  const projectCount = useQuery(trpc.projects.list.queryOptions()).data?.length ?? 0

  if (error) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-background text-destructive p-4">
        {error}
      </div>
    )
  }

  if (!data) {
    return (
      <div className="h-screen w-screen bg-background">
        <TaskShell />
      </div>
    )
  }

  const initialDataForPage: TaskDetailData = { ...data, panelVisibility: panelVis }

  return (
    <div className="h-screen w-screen bg-background text-foreground flex flex-col overflow-hidden">
      <div className="h-10 shrink-0 [-webkit-app-region:drag] flex items-center justify-between pl-22 pr-3 gap-2">
        <div className="flex items-center gap-1 [-webkit-app-region:no-drag]">
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={() => setFollowPrimary((v) => !v)}
                className={cn(
                  'shrink-0 flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition-colors',
                  followPrimary
                    ? 'bg-primary/15 text-foreground'
                    : 'bg-muted/50 hover:bg-muted text-muted-foreground hover:text-foreground'
                )}
              >
                <Pin className={cn('size-3.5', followPrimary && 'fill-current')} />
                Follow current tab
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              {followPrimary
                ? 'This window swaps to whatever task is active in the main window.'
                : 'Click to make this window track the main window’s active tab.'}
            </TooltipContent>
          </Tooltip>
        </div>
        <div className="flex items-center gap-1 [-webkit-app-region:no-drag]">
          <BoostPill />
          <div className="w-4" />
          <UsagePopover data={usageData} onRefresh={refreshUsage} />
        </div>
      </div>
      {/* This window's browser tabs no panel shows (a task it followed away from). */}
      <KeptBrowserRelays />
      <ComputerListFresh />
      <div className="flex-1 min-h-0 flex">
        {/* Like the main window's: no frame or corners, it runs to the window's edges;
            the task page draws its own 16px frame (header, panel strip). */}
        <div id="main-area" className="flex-1 min-w-0 min-h-0 bg-surface-0 flex overflow-hidden">
          <div className="flex-1 min-w-0 min-h-0 overflow-hidden relative">
            <div className="h-full">
              <Suspense fallback={<TaskShell />}>
                <TaskDetailPage
                  key={taskId}
                  taskId={taskId}
                  task={data.task}
                  project={project}
                  showProjectName={projectCount > 1}
                  isActive={true}
                  hasShortcutFocus={true}
                  onBack={handleClose}
                  onTaskUpdated={handleTaskUpdated}
                  onArchiveTask={async (id) => {
                    await trpcClient.task.archive.mutate({ id })
                    handleClose()
                  }}
                  onDeleteTask={async (id) => {
                    // Throws (already reported) when the task still exists: keep the window.
                    settleDeleteTaskResult(await trpcClient.task.delete.mutate({ id }))
                    handleClose()
                  }}
                  onNavigateToTask={(id) => {
                    void trpcClient.app.taskWindows.open.mutate({ taskId: id })
                  }}
                  onCloseTab={handleClose}
                  initialData={initialDataForPage}
                  isSidePanelResizing={false}
                  isSecondaryWindow
                  onPanelVisibilityChange={setPanelVis}
                />
              </Suspense>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
