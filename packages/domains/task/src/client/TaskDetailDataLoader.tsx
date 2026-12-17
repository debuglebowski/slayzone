import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useQuery } from '@slayzone/transport/client/pane-queries'
import { useHubId } from '@slayzone/transport/client'
import { traceTaskDetails, type TaskOpenTiming } from '@slayzone/terminal/chat-open-timing'
import { isFullTaskRow, mainAgentSessionId } from '@slayzone/task-contracts'
import { TaskDetailPage, type TaskDetailPageProps } from './TaskDetailPage'
import { taskDetailCache, type TaskDetailData } from './taskDetailCache'
import { taskFullRowQuery } from './taskPageLoad'
import { TaskShell } from './TaskShell'
import { clearTerminalFirst } from './terminal-first'
import { useTRPC, useTRPCClient } from './trpc'

export type TaskDetailDataLoaderProps = Omit<TaskDetailPageProps, 'initialData'>

/**
 * Opens the task on its own hub. The loading header commits while data is
 * pending, so its replacement does not wait for a React Suspense retry.
 * Mount the panels once the full row arrives so the agent and editors use the
 * saved task configuration.
 */
export const TaskDetailDataLoader = React.memo(function TaskDetailDataLoader(
  props: TaskDetailDataLoaderProps
): React.JSX.Element {
  const hubId = useHubId() ?? undefined
  const data = taskDetailCache.useDataWhenReady('taskDetail', props.taskId, hubId)
  if (data === undefined) return <LoadingTaskPage {...props} />
  if (data?.task && !isFullTaskRow(data.task)) return <WithFullRow {...props} data={data} />
  return <LoadedTaskPage {...props} initialData={data} />
})

function LoadedTaskPage(props: TaskDetailPageProps): React.JSX.Element {
  const { taskId, isActive, initialData, task } = props
  const row = initialData?.task ?? task
  const sessionId = row && mainAgentSessionId(row)
  const timing = useRef<TaskOpenTiming | null>(null)
  useEffect(() => clearTerminalFirst(taskId), [taskId])
  useLayoutEffect(() => {
    performance.mark(`sz:taskDetail:${taskId}:mount`)
  }, [taskId])
  useLayoutEffect(() => {
    const start = performance.getEntriesByName(`sz:taskOpen:${taskId}:start`, 'mark').at(-1) as
      | PerformanceMark
      | undefined
    if (start) performance.clearMarks(start.name)
    if (!sessionId || isActive === false) {
      timing.current = null
      return
    }
    // A strict-mode remount reuses the already consumed mark.
    if (!start) {
      if (timing.current?.taskId === taskId) return traceTaskDetails(sessionId, timing.current)
      return
    }

    const now = performance.now()
    const preview = performance
      .getEntriesByName(`sz:taskShell:${taskId}:mount`, 'mark')
      .find((entry) => entry.startTime >= start.startTime)
    performance.measure(`sz:taskOpen:${start.detail}:visible`, {
      start: start.startTime,
      end: preview?.startTime ?? now
    })
    performance.measure(`sz:taskOpen:${start.detail}:details`, {
      start: start.startTime,
      end: now
    })
    timing.current = {
      taskId,
      source: start.detail,
      start: start.startTime,
      visible: preview?.startTime ?? now,
      details: now
    }
    return traceTaskDetails(sessionId, timing.current)
  }, [taskId, sessionId, isActive])
  return <TaskDetailPage {...props} />
}

function WithFullRow({
  data,
  ...props
}: TaskDetailDataLoaderProps & { data: TaskDetailData }): React.JSX.Element {
  const trpc = useTRPC()
  const client = useTRPCClient()
  const { data: full, error } = useQuery(taskFullRowQuery(trpc, client, props.taskId))
  const initialData = useMemo(
    () => (full ? { ...data, task: { ...data.task, ...full } } : null),
    [data, full]
  )
  if (full === undefined) {
    if (error) throw error
    return (
      <LoadingTaskPage
        {...props}
        task={props.task ?? data.task}
        project={props.project ?? data.project}
      />
    )
  }
  return <LoadedTaskPage {...props} task={full ? props.task : null} initialData={initialData} />
}

function LoadingTaskPage(props: TaskDetailDataLoaderProps): React.JSX.Element {
  return (
    <TaskShell
      task={props.task}
      project={props.project}
      showProjectName={props.showProjectName}
      compact={props.compact}
      zenMode={props.zenMode}
      onClose={props.onCloseTab ? () => props.onCloseTab(props.taskId) : undefined}
    />
  )
}
