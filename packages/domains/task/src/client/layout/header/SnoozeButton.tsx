import { AlarmClock, X } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from '@slayzone/ui'
import { formatSnoozeWhen, getSnoozePresets } from '../../SnoozePicker'

/**
 * The title row's Snooze button, beside Mark read (shown with it): the other way to
 * deal with an unread task — put it away until later. Its menu holds the ⋮ menu's
 * Snooze presets, Custom… (`onCustom`: the page's date dialog) and, while the task is
 * snoozed, Unsnooze. Snoozing leaves the unread mark alone, so the task wakes up unread.
 */
export function SnoozeButton({
  snoozedUntil,
  onSnooze,
  onUnsnooze,
  onCustom
}: {
  snoozedUntil: string | null
  onSnooze: (until: Date) => void
  onUnsnooze: () => void
  onCustom: () => void
}): React.JSX.Element {
  const until = snoozedUntil ? new Date(snoozedUntil) : null
  const isSnoozed = !!until && until.getTime() > Date.now()
  const presets = getSnoozePresets()
  return (
    <DropdownMenu>
      <Tooltip>
        <DropdownMenuTrigger asChild>
          <TooltipTrigger asChild>
            <button
              type="button"
              data-testid="snooze"
              className="flex h-7 shrink-0 items-center gap-1 rounded-md pl-2 pr-3 text-xs bg-muted-foreground/10 text-muted-foreground transition-colors hover:bg-muted-foreground/15 hover:text-foreground data-[state=open]:bg-muted-foreground/15 data-[state=open]:text-foreground window-no-drag"
            >
              <AlarmClock className="size-3.5" />
              {isSnoozed ? 'Snoozed' : 'Snooze'}
            </button>
          </TooltipTrigger>
        </DropdownMenuTrigger>
        <TooltipContent side="bottom">
          {isSnoozed && until
            ? `Snoozed until ${formatSnoozeWhen(until)}`
            : 'Hide this task until later'}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-max">
        {isSnoozed && (
          <>
            <DropdownMenuItem data-testid="snooze-clear" onSelect={onUnsnooze}>
              <X className="size-4" />
              Unsnooze
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        {presets.map((preset) => {
          const Icon = preset.icon
          const date = preset.getDate()
          return (
            <DropdownMenuItem key={preset.id} onSelect={() => onSnooze(date)}>
              <Icon className="size-4" />
              <span className="flex-1">{preset.label}</span>
              <span className="ml-4 text-xs text-muted-foreground">{formatSnoozeWhen(date)}</span>
            </DropdownMenuItem>
          )
        })}
        <DropdownMenuSeparator />
        <DropdownMenuItem data-testid="snooze-custom" onSelect={onCustom}>
          <AlarmClock className="size-4" />
          Custom...
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
