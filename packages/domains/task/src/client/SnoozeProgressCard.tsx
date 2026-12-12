import { AlarmClock, Gauge, X } from 'lucide-react'
import { useMutation } from '@tanstack/react-query'
import { useTRPC, useTRPCClient } from './trpc'
import { snoozeTasks } from './taskActions'
import type { Task } from '@slayzone/task-contracts'
import type { Project } from '@slayzone/projects-contracts'
import { isCompletedStatus } from '@slayzone/projects-contracts'
import { Button, toast } from '@slayzone/ui'
import { cn } from '@slayzone/ui'
import { useTrack } from '@slayzone/telemetry/client'
import { TaskProgressPopover } from './TaskProgressPopover'
import { useSnoozeDescription } from './SnoozeMark'
import { formatSnoozeWhen } from '@slayzone/task-contracts/snooze-time'

interface SnoozeProgressCardProps {
  task: Task
  onUpdate: (task: Task) => void
  columnsConfig: Project['columns_config'] | undefined
  /** Opens the task page's snooze dialog. */
  onOpenSnooze: () => void
}

export function SnoozeProgressCard({
  task,
  onUpdate,
  columnsConfig,
  onOpenSnooze
}: SnoozeProgressCardProps): React.JSX.Element {
  const { trackTask } = useTrack()
  const trpc = useTRPC()
  const trpcClient = useTRPCClient()
  const updateTask = useMutation(trpc.task.update.mutationOptions())

  const handleUnsnooze = (): void => {
    snoozeTasks([task.id], null, { client: trpcClient })
      .then(([updated]) => {
        if (updated) onUpdate(updated)
      })
      .catch(() => toast.error("Couldn't unsnooze the task"))
  }

  const handleProgressChange = async (progress: number): Promise<void> => {
    trackTask(task.id, 'task_progress_changed', { value: String(progress) })
    const updated = await updateTask.mutateAsync({ id: task.id, taskProgress: progress })
    onUpdate(updated)
  }

  const snooze = useSnoozeDescription(task)

  return (
    <div className="grid grid-cols-2 gap-2">
      <div>
        <label className="mb-1 block text-sm text-muted-foreground">Snooze</label>
        {snooze ? (
          <div className="flex items-center gap-2 rounded-md border border-input bg-background px-3 py-2 text-sm">
            <AlarmClock className="size-3.5 text-muted-foreground shrink-0" />
            <button
              type="button"
              title={snooze.long}
              onClick={onOpenSnooze}
              className="min-w-0 flex-1 truncate text-left"
            >
              {formatSnoozeWhen(new Date(task.snoozed_until as string))}
            </button>
            <button
              type="button"
              aria-label="Unsnooze"
              onClick={handleUnsnooze}
              className="text-muted-foreground hover:text-foreground shrink-0"
            >
              <X className="size-3.5" />
            </button>
          </div>
        ) : (
          <Button
            variant="outline"
            className="w-full justify-start text-muted-foreground"
            onClick={onOpenSnooze}
          >
            <AlarmClock className="mr-2 size-4" />
            Not snoozed
          </Button>
        )}
      </div>
      <div>
        <label className="mb-1 block text-sm text-muted-foreground">Task progress</label>
        {isCompletedStatus(task.status, columnsConfig) ? (
          <div className="flex items-center gap-2 rounded-md border border-input bg-background px-3 py-2 text-sm text-muted-foreground">
            <span className="flex-1 truncate">Complete</span>
          </div>
        ) : (
          <div className="flex items-stretch">
            <TaskProgressPopover
              value={task.task_progress ?? 0}
              onCommit={handleProgressChange}
              align="start"
            >
              <Button
                variant="outline"
                className={cn(
                  'flex-1 justify-start min-w-0',
                  (task.task_progress ?? 0) > 0 && 'rounded-r-none border-r-0',
                  (task.task_progress ?? 0) === 0 && 'text-muted-foreground'
                )}
              >
                <Gauge className="mr-2 size-4 shrink-0" />
                <span className="flex-1 text-left truncate">
                  {(task.task_progress ?? 0) === 0 ? 'Not started' : `${task.task_progress}%`}
                </span>
              </Button>
            </TaskProgressPopover>
            {(task.task_progress ?? 0) > 0 && (
              <Button
                variant="outline"
                className="rounded-l-none px-2 text-muted-foreground hover:text-foreground shrink-0"
                onClick={() => handleProgressChange(0)}
                aria-label="Clear progress"
              >
                <X className="size-3.5" />
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
