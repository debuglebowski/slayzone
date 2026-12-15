import { useLayoutEffect } from 'react'
import { CircleDashed, X } from 'lucide-react'
import type { Project } from '@slayzone/projects-contracts'
import type { Task } from '@slayzone/task-contracts'
import { useScopedHubConnection } from '@slayzone/transport/client'
import { cn, getColumnStatusStyle, Skeleton } from '@slayzone/ui'

export interface TaskShellProps {
  task?: Pick<Task, 'id' | 'title' | 'status' | 'is_temporary'> | null
  project?: Pick<Project, 'name' | 'columns_config'> | null
  showProjectName?: boolean
  compact?: boolean
  zenMode?: boolean
  onClose?: () => void
}

/** The task's header while its detailed data or code is loading. */
export function TaskShell({
  task,
  project,
  showProjectName,
  compact,
  zenMode,
  onClose
}: TaskShellProps): React.JSX.Element {
  const connecting = useScopedHubConnection()?.status === 'connecting'
  const showHeader = !zenMode || compact
  const taskId = showHeader ? task?.id : undefined
  useLayoutEffect(() => {
    performance.mark('sz:suspense:taskShell:mount')
    if (taskId) performance.mark(`sz:taskShell:${taskId}:mount`)
    return () => {
      performance.mark('sz:suspense:taskShell:unmount')
    }
  }, [taskId])

  const status = task && getColumnStatusStyle(task.status, project?.columns_config)
  const StatusIcon = task?.is_temporary ? CircleDashed : status ? status.icon : null

  return (
    <div className="flex flex-col h-full" data-task-page-loading="" aria-busy="true">
      {showHeader &&
        (task ? (
          <header
            className={cn(
              'flex shrink-0 items-center gap-3 min-w-0',
              compact ? 'h-10 border-b border-border bg-surface-1 px-2' : 'h-7 mx-4 mt-4'
            )}
          >
            {StatusIcon && (
              <StatusIcon
                aria-hidden
                className={cn('size-4 shrink-0', status && status.iconClass)}
              />
            )}
            <span className={cn('truncate font-semibold', compact ? 'text-xs' : 'text-[17px]')}>
              {task.title}
            </span>
            {showProjectName && project && (
              <span className="truncate text-xs text-muted-foreground">{project.name}</span>
            )}
            {onClose && (
              <button
                type="button"
                className="ml-auto shrink-0 rounded p-1 hover:bg-accent"
                aria-label="Close task"
                onClick={onClose}
              >
                <X className="size-4" />
              </button>
            )}
          </header>
        ) : (
          <div className="flex items-center gap-2 px-3 py-2 border-b">
            <Skeleton className="h-5 w-40" />
            <div className="flex-1" />
            <Skeleton className="h-6 w-6 rounded" />
            <Skeleton className="h-6 w-6 rounded" />
          </div>
        ))}
      <div className="flex-1 flex">
        <div className="flex-1 bg-surface-0 grid place-items-center">
          {connecting && (
            <span role="status" className="text-sm text-muted-foreground">
              Connecting to hub…
            </span>
          )}
        </div>
      </div>
    </div>
  )
}
