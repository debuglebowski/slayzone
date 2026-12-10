import { AlarmClockOff } from 'lucide-react'
import { cn, Tooltip, TooltipContent, TooltipTrigger, useNow } from '@slayzone/ui'
import { hasSnooze, type SnoozeFields } from '@slayzone/task-contracts'
import { describeSnooze, type SnoozeTaskLookup } from './snooze-describe'
import { useBoardTasksAndProjects } from './useBoardTasks'

/**
 * A task's snooze in words (`describeSnooze`), kept current: the time left ticks, and a
 * snooze waiting on other tasks names them from the board. Null when not snoozed.
 */
export function useSnoozeDescription(
  task: SnoozeFields
): { short: string; until: string; long: string } | null {
  const snoozed = hasSnooze(task)
  const now = useNow(60_000, { enabled: snoozed })
  // The board only for a wait on other tasks: their titles and columns.
  const board = useBoardTasksAndProjects({ enabled: !!task.snooze_wake_on })
  if (!snoozed) return null
  const lookup: SnoozeTaskLookup = (id) => {
    const watched = board?.tasks.find((t) => t.id === id)
    if (!watched) return undefined
    return {
      title: watched.title,
      columns: board?.projects.find((p) => p.id === watched.project_id)?.columns_config
    }
  }
  return describeSnooze(task, lookup, new Date(now))
}

/**
 * The snoozed mark on a card or list row: an alarm and the short form (time left, how
 * many got there, "waiting"); the sentence on hover. Nothing when not snoozed.
 */
export function SnoozeMark({
  task,
  size = 'card'
}: {
  task: SnoozeFields
  /** `card`: a kanban card's (smaller); `row`: a list row's. */
  size?: 'card' | 'row'
}): React.JSX.Element | null {
  const description = useSnoozeDescription(task)
  if (!description) return null
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          data-testid="snooze-mark"
          aria-label={description.long}
          className="flex shrink-0 items-center gap-0.5 text-orange-500"
        >
          <AlarmClockOff className={size === 'card' ? 'h-2.5 w-2.5' : 'h-3 w-3'} />
          <span className={cn('font-medium', size === 'card' ? 'text-[9px]' : 'text-[10px]')}>
            {description.short}
          </span>
        </span>
      </TooltipTrigger>
      <TooltipContent>{description.long}</TooltipContent>
    </Tooltip>
  )
}
