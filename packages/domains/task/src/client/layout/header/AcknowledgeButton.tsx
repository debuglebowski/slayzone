import { CheckCheck } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@slayzone/ui'

/**
 * The title row's Acknowledge button: amber text on an amber tint, shown while the
 * task's stopped agent still needs you. A click acknowledges it: the task moves from
 * Needs you to Idle until its agent's next turn, and its unread dot goes.
 */
export function AcknowledgeButton({
  onAcknowledge,
  keyHint
}: {
  onAcknowledge: () => void
  /** The key that presses it, shown on it (SuperSlay's A). */
  keyHint?: string
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          data-testid="acknowledge"
          onClick={onAcknowledge}
          className="flex h-7 shrink-0 items-center gap-1 rounded-md pl-2 pr-3 text-xs bg-warning/10 text-warning transition-colors hover:bg-warning/15 data-[state=open]:bg-warning/15 window-no-drag"
        >
          <CheckCheck className="size-3.5" />
          Acknowledge
          {keyHint && (
            <kbd className="ml-1 inline-flex h-4 items-center rounded border border-current/25 px-1 font-sans text-[10px] leading-none opacity-70">
              {keyHint}
            </kbd>
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        Move this task from Needs you to Idle and clear its unread mark
      </TooltipContent>
    </Tooltip>
  )
}
