import { useState } from 'react'
import { Check, CheckCheck } from 'lucide-react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from '@slayzone/ui'

/**
 * The title row's Acknowledge button: amber text on an amber tint, shown while the
 * task's stopped agent still needs you (or the task is unread and tasks are marked
 * read by hand). A click acknowledges it: the task moves from Needs you to Idle until
 * its agent's next turn, and its unread dot goes. While tasks are marked read by hand
 * (`onEnableAuto` given), its right-click menu's "Mark read automatically" asks first —
 * Settings › Layout › Task header switches it back — and only a confirm turns it on.
 */
export function AcknowledgeButton({
  onAcknowledge,
  onEnableAuto,
  keyHint
}: {
  onAcknowledge: () => void
  /** The key that presses it, shown on it (SuperSlay's A). */
  keyHint?: string
  /** Absent: tasks are read on open already — no right-click menu. */
  onEnableAuto?: () => void
}): React.JSX.Element {
  const [confirmOpen, setConfirmOpen] = useState(false)
  const button = (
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
  )
  const tip = (
    <TooltipContent side="bottom">
      Move this task from Needs you to Idle and clear its unread mark
      {onEnableAuto && <span className="block text-muted-foreground">Right-click for more</span>}
    </TooltipContent>
  )
  if (!onEnableAuto)
    return (
      <Tooltip>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        {tip}
      </Tooltip>
    )
  return (
    <>
      <ContextMenu>
        <Tooltip>
          <ContextMenuTrigger asChild>
            <TooltipTrigger asChild>{button}</TooltipTrigger>
          </ContextMenuTrigger>
          {tip}
        </Tooltip>
        <ContextMenuContent className="w-max">
          <ContextMenuItem data-testid="mark-read-auto" onSelect={() => setConfirmOpen(true)}>
            <Check className="size-4" />
            Mark read automatically
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent data-testid="mark-read-auto-confirm">
          <AlertDialogHeader>
            <AlertDialogTitle>Mark tasks read automatically?</AlertDialogTitle>
            <AlertDialogDescription>
              An unread task will be marked read as soon as you open it. It stays in Needs you until
              you acknowledge it. You can change this back in Settings › Layout › Task header.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction data-testid="mark-read-auto-confirm-ok" onClick={onEnableAuto}>
              Mark read automatically
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
