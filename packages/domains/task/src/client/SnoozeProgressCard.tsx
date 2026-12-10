import { useState } from 'react'
import { AlarmClock, Gauge, X } from 'lucide-react'
import { useMutation } from '@tanstack/react-query'
import { useTRPC } from './trpc'
import type { Task } from '@slayzone/task-contracts'
import type { Project } from '@slayzone/projects-contracts'
import { isCompletedStatus } from '@slayzone/projects-contracts'
import { MountWhenOpened } from '@slayzone/ui'
import { Button } from '@slayzone/ui'
import { cn } from '@slayzone/ui'
import { useTrack } from '@slayzone/telemetry/client'
import { TaskProgressPopover } from './TaskProgressPopover'
import { SnoozeDialog } from './SnoozeDialog'
import { useSnoozeDescription } from './SnoozeMark'
import { formatSnoozeWhen } from './snooze-time'

interface SnoozeProgressCardProps {
  task: Task
  onUpdate: (task: Task) => void
  columnsConfig: Project['columns_config'] | undefined
}

export function SnoozeProgressCard({
  task,
  onUpdate,
  columnsConfig
}: SnoozeProgressCardProps): React.JSX.Element {
  const { trackTask } = useTrack()
  const trpc = useTRPC()
  const updateTask = useMutation(trpc.task.update.mutationOptions())
  const [snoozeOpen, setSnoozeOpen] = useState(false)

  const handleSnooze = async (until: string): Promise<void> => {
    trackTask(task.id, 'task_snoozed')
    const updated = await updateTask.mutateAsync({ id: task.id, snoozedUntil: until })
    onUpdate(updated)
  }

  const handleUnsnooze = async (): Promise<void> => {
    trackTask(task.id, 'task_unsnoozed')
    const updated = await updateTask.mutateAsync({ id: task.id, snoozedUntil: null })
    onUpdate(updated)
  }

  const handleProgressChange = async (progress: number): Promise<void> => {
    trackTask(task.id, 'task_progress_changed', { value: String(progress) })
    const updated = await updateTask.mutateAsync({ id: task.id, progress })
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
              onClick={() => setSnoozeOpen(true)}
              className="min-w-0 flex-1 truncate text-left"
            >
              {/* A time alone: when; a wait: on what ("Alpha is done"). */}
              {task.snooze_wake_on
                ? snooze.until.slice('until '.length)
                : formatSnoozeWhen(new Date(task.snoozed_until as string))}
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
            onClick={() => setSnoozeOpen(true)}
          >
            <AlarmClock className="mr-2 size-4" />
            Not snoozed
          </Button>
        )}
        <MountWhenOpened open={snoozeOpen}>
          <SnoozeDialog
            open={snoozeOpen}
            onOpenChange={setSnoozeOpen}
            description={task.title}
            snoozedUntil={task.snoozed_until}
            snoozeWakeOn={task.snooze_wake_on}
            snoozeTaskIds={[task.id]}
            onSnooze={handleSnooze}
            onUnsnooze={handleUnsnooze}
            onWaitSnoozed={([updated]) => {
              trackTask(task.id, 'task_snoozed')
              if (updated) onUpdate(updated)
            }}
          />
        </MountWhenOpened>
      </div>
      <div>
        <label className="mb-1 block text-sm text-muted-foreground">Progress</label>
        {isCompletedStatus(task.status, columnsConfig) ? (
          <div className="flex items-center gap-2 rounded-md border border-input bg-background px-3 py-2 text-sm text-muted-foreground">
            <span className="flex-1 truncate">Complete</span>
          </div>
        ) : (
          <div className="flex items-stretch">
            <TaskProgressPopover
              value={task.progress ?? 0}
              onCommit={handleProgressChange}
              align="start"
            >
              <Button
                variant="outline"
                className={cn(
                  'flex-1 justify-start min-w-0',
                  (task.progress ?? 0) > 0 && 'rounded-r-none border-r-0',
                  (task.progress ?? 0) === 0 && 'text-muted-foreground'
                )}
              >
                <Gauge className="mr-2 size-4 shrink-0" />
                <span className="flex-1 text-left truncate">
                  {(task.progress ?? 0) === 0 ? 'Not started' : `${task.progress}%`}
                </span>
              </Button>
            </TaskProgressPopover>
            {(task.progress ?? 0) > 0 && (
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
