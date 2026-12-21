import { useRef, useState, type ReactNode } from 'react'
import { CircleCheck, CornerUpLeft } from 'lucide-react'
import type { SlayModeConfirmAction } from '@slayzone/tabs-state'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
  Checkbox,
  cn
} from '@slayzone/ui'

/** An action Slay Mode asks about, on the task it was asked for. */
export interface SlayModeConfirmRequest {
  action: SlayModeConfirmAction
  taskId: string
  title: string
  /** While confirming a queue selection, the displayed task can be unrelated. */
  queueIds?: readonly string[]
  /** Asked from Refine mode: about the task Refine shows, not the queue's. */
  refine?: boolean
  /** Back to Todo: the column it moves to (one task), or the one all move to; absent:
   *  "Todo". */
  target?: string
}

const LOOK: Record<
  SlayModeConfirmAction,
  {
    title: (task: string, target: string) => string
    /** `count` tasks (2 or more). */
    many: (count: number, target: string) => string
    text: (target: string) => string
    label: (target: string) => string
    icon: ReactNode
    tone: string
  }
> = {
  backToTodo: {
    title: (task, target) => `Move “${task}” back to ${target}?`,
    many: (count, target) => `Move ${count} tasks back to ${target}?`,
    text: () => 'Off your list until it is started again.',
    label: (target) => `Back to ${target}`,
    icon: <CornerUpLeft className="size-6" />,
    tone: 'bg-warning/10 text-warning'
  },
  done: {
    title: (task) => `Mark “${task}” done?`,
    many: (count) => `Mark ${count} tasks done?`,
    text: () => 'Moves the task to done.',
    label: () => 'Done',
    icon: <CircleCheck className="size-6" />,
    tone: 'bg-success/10 text-success'
  }
}

function Kbd({ children }: { children: ReactNode }): React.JSX.Element {
  return (
    <kbd className="ml-1 inline-flex h-4 items-center rounded border border-current/25 px-1 font-sans text-[10px] leading-none opacity-70">
      {children}
    </kbd>
  )
}

/**
 * Asks before Back to Todo or Done runs on the task Slay Mode shows, naming the task: a
 * key pressed as Slay Mode moves on would otherwise land on the next task unseen. ⏎
 * runs it (the action's button has focus), Esc cancels. "Don't show again" stops asking
 * for that action (Settings › Slay Mode › Confirm asks again).
 */
export function SlayModeConfirmDialog({
  request,
  onConfirm,
  onCancel
}: {
  /** What to ask; null: closed. */
  request: SlayModeConfirmRequest | null
  /** Run it; `dontShowAgain`: stop asking for this action. */
  onConfirm: (dontShowAgain: boolean) => void
  onCancel: () => void
}): React.JSX.Element {
  // The last question stays on screen while the dialog closes.
  const [shown, setShown] = useState(request)
  if (request && request !== shown) setShown(request)
  return (
    <AlertDialog
      open={!!request}
      onOpenChange={(open) => {
        if (!open) onCancel()
      }}
    >
      {shown && (
        <ConfirmBody
          key={shown.taskId + shown.action}
          request={shown}
          onConfirm={onConfirm}
          onCancel={onCancel}
        />
      )}
    </AlertDialog>
  )
}

function ConfirmBody({
  request,
  onConfirm,
  onCancel
}: {
  request: SlayModeConfirmRequest
  onConfirm: (dontShowAgain: boolean) => void
  onCancel: () => void
}): React.JSX.Element {
  const [dontShow, setDontShow] = useState(false)
  const ok = useRef<HTMLButtonElement>(null)
  const look = LOOK[request.action]
  const count = request.queueIds?.length ?? 0
  const target = request.target ?? 'Todo'
  const title =
    count > 1 ? look.many(count, target) : look.title(request.title || 'Untitled task', target)
  return (
    <AlertDialogContent
      instant
      data-testid="slay-mode-confirm"
      data-action={request.action}
      className="max-w-[calc(100%-2rem)] gap-11 p-5 sm:max-w-[640px]"
      // ⏎ runs the action: its button, not Cancel, takes the focus.
      onOpenAutoFocus={(e) => {
        e.preventDefault()
        ok.current?.focus()
      }}
    >
      <div className="flex items-start gap-6">
        <div
          className={cn('flex size-12 shrink-0 items-center justify-center rounded-2xl', look.tone)}
        >
          {look.icon}
        </div>
        {/* pt: the title's first line centres on the icon. */}
        <div className="flex min-w-0 flex-1 flex-col gap-3.5 pt-2.5">
          {/* A long title wraps (unbroken strings too) and stops at 3 lines; hover shows it whole. */}
          <AlertDialogTitle
            data-testid="slay-mode-confirm-title"
            title={title}
            className="line-clamp-3 text-xl leading-snug [overflow-wrap:anywhere]"
          >
            {title}
          </AlertDialogTitle>
          <AlertDialogDescription className="text-[15px]">
            {count > 1
              ? request.action === 'done'
                ? 'Moves the selected tasks to done.'
                : 'Off your list until each is started again.'
              : look.text(target)}
          </AlertDialogDescription>
        </div>
      </div>
      <div className="flex items-center justify-between gap-8">
        <label className="flex cursor-pointer items-center gap-2 text-sm whitespace-nowrap text-muted-foreground select-none">
          <Checkbox
            checked={dontShow}
            onCheckedChange={(v) => setDontShow(v === true)}
            data-testid="slay-mode-confirm-dont-show"
          />
          Don't show again
        </label>
        <div className="flex gap-4">
          <Button
            variant="outline"
            size="lg"
            onClick={onCancel}
            data-testid="slay-mode-confirm-cancel"
          >
            Cancel
            <Kbd>Esc</Kbd>
          </Button>
          <Button
            ref={ok}
            size="lg"
            onClick={() => onConfirm(dontShow)}
            data-testid="slay-mode-confirm-ok"
          >
            {look.label(target)}
            <Kbd>⏎</Kbd>
          </Button>
        </div>
      </div>
    </AlertDialogContent>
  )
}
