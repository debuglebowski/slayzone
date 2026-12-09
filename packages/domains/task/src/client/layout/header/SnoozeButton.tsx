import { AlarmClock } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger, useNow } from '@slayzone/ui'
import { formatSnoozeWhen } from '../../snooze-time'

/**
 * The title row's Snooze button, beside Mark read (shown with it): the other way to
 * deal with an unread task — put it away until later. Opens the snooze dialog
 * (`onOpen`), which also offers Unsnooze while the task is snoozed. Snoozing leaves the
 * unread mark alone, so the task wakes up unread.
 */
export function SnoozeButton({
  snoozedUntil,
  onOpen,
  keyHint
}: {
  snoozedUntil: string | null
  onOpen: () => void
  /** The key that presses it, shown on it (SuperSlay's H). */
  keyHint?: string
}): React.JSX.Element {
  const until = snoozedUntil ? new Date(snoozedUntil) : null
  // A minute's clock: a snooze that lapses turns back into Snooze.
  const now = useNow(60_000)
  const isSnoozed = !!until && until.getTime() > now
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
          {isSnoozed ? 'Snoozed' : 'Snooze'}
          {keyHint && (
            <kbd className="ml-1 inline-flex h-4 items-center rounded border border-current/25 px-1 font-sans text-[10px] leading-none opacity-70">
              {keyHint}
            </kbd>
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {isSnoozed && until
          ? `Snoozed until ${formatSnoozeWhen(until)}`
          : 'Hide this task until later'}
      </TooltipContent>
    </Tooltip>
  )
}
