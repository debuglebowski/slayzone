import { useState } from 'react'
import { Check } from 'lucide-react'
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
 * The title row's Mark read button: amber text on an amber tint, shown while the task is
 * unread and the user marks tasks read by hand (the default). A click clears the
 * task's unread flag; its right-click menu's "Mark read automatically" asks first —
 * Settings › Layout › Task header switches it back — and only a confirm turns it on
 * (`onEnableAuto`).
 */
export function MarkReadButton({
  onMarkRead,
  onEnableAuto
}: {
  onMarkRead: () => void
  onEnableAuto: () => void
}): React.JSX.Element {
  const [confirmOpen, setConfirmOpen] = useState(false)
  return (
    <>
      <ContextMenu>
        <Tooltip>
          <ContextMenuTrigger asChild>
            <TooltipTrigger asChild>
              <button
                type="button"
                data-testid="mark-read"
                onClick={onMarkRead}
                className="flex h-7 shrink-0 items-center gap-1 rounded-md pl-2 pr-3 text-xs bg-warning/10 text-warning transition-colors hover:bg-warning/15 data-[state=open]:bg-warning/15 window-no-drag"
              >
                <Check className="size-3.5" />
                Mark read
              </button>
            </TooltipTrigger>
          </ContextMenuTrigger>
          <TooltipContent side="bottom">
            Clear this task's unread mark
            <span className="block text-muted-foreground">Right-click for more</span>
          </TooltipContent>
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
              An unread task will be marked read as soon as you open it, and the Mark read button
              goes away. You can change this back in Settings › Layout › Task header.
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
