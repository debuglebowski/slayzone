import { AlarmClock } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@slayzone/ui'
import type { SnoozeFields } from '@slayzone/task-contracts'
import { useSnoozeDescription } from '../../SnoozeMark'

/**
 * The title row's Snooze button, beside Mark read (shown with it): the other way to
 * deal with an unread task — put it away until later. Opens the snooze dialog
 * (`onOpen`), which also offers Unsnooze while the task is snoozed. Snoozing leaves the
 * unread mark alone, so the task wakes up unread.
 */
export function SnoozeButton({
  snooze,
  onOpen,
  keyHint
}: {
  /** The task's snooze: a time, a wait on other tasks, or none. */
  snooze: SnoozeFields
  onOpen: () => void
  /** The key that presses it, shown on it (SuperSlay's H). */
  keyHint?: string
}): React.JSX.Element {
  // Kept current: a snooze that lapses turns back into Snooze.
  const description = useSnoozeDescription(snooze)
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          data-testid="snooze"
          onClick={onOpen}
          className="flex h-7 shrink-0 items-center gap-1 rounded-md pl-2 pr-3 text-xs bg-muted-foreground/10 text-muted-foreground transition-colors hover:bg-muted-foreground/15 hover:text-foreground window-no-drag"
        >
          <AlarmClock className="size-3.5" />
          {description ? 'Snoozed' : 'Snooze'}
          {keyHint && (
            <kbd className="ml-1 inline-flex h-4 items-center rounded border border-current/25 px-1 font-sans text-[10px] leading-none opacity-70">
              {keyHint}
            </kbd>
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {description?.long ?? 'Hide this task until later'}
      </TooltipContent>
    </Tooltip>
  )
}
