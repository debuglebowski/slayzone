import { useState } from 'react'
import { Ban } from 'lucide-react'
import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle } from '@slayzone/ui'
import type { Task } from '@slayzone/task-contracts'
import { parseSnoozeText } from './snooze-text'
import { formatSnoozeAt } from './snooze-time'
import { useBoardTasksAndProjects } from './useBoardTasks'
import {
  TaskWatchPicker,
  WATCH_LABEL as LABEL,
  watchesAlreadyMet,
  type TaskWatch,
  type WatchBoard
} from './TaskWatchPicker'

/** What a task is blocked on: tasks (each until a state), a note, and — blocked by hand
 *  only — when to look at it again. */
export interface BlockedInput {
  watches: TaskWatch[]
  comment: string | null
  /** ISO; only without tasks (with them, they say when). */
  until: string | null
}

export interface BlockedDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The task being blocked: its title beside the heading; never one to wait on. */
  taskId: string
  title: string
  /** It is blocked now (by hand or by a task): the dialog offers Unblock. */
  blocked: boolean
  /** What it is blocked on now, to change it. */
  initial: BlockedInput
  /** Writes the block; rejects with the hub's reason, shown in the dialog. */
  onBlock: (input: BlockedInput) => Promise<void>
  onUnblock: () => void
}

/**
 * The Blocked dialog, in Snooze's look (`SnoozeDialog`): what the task is blocked on —
 * other tasks, each until a state (done, a column, where its agent stands), and/or a
 * note. Blocked on tasks, it comes back on its own once they get there (the hub clears
 * each "blocked by" link, `blocker-wake.ts`); blocked by hand (a note alone, or nothing),
 * it may say when to look again. ⌘⏎ / Enter on an empty search marks it blocked.
 */
export function BlockedDialog({
  open,
  onOpenChange,
  taskId,
  title,
  blocked,
  initial,
  onBlock,
  onUnblock
}: BlockedDialogProps): React.JSX.Element {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        style={{ maxWidth: 680 }}
        className="gap-0 overflow-hidden rounded-xl p-0 shadow-2xl"
        data-testid="blocked-dialog"
      >
        <div className="mx-9 flex items-center gap-3 border-b border-border pt-6 pb-4">
          <Ban className="size-4 shrink-0 text-destructive" />
          <DialogTitle className="shrink-0 text-[15px] font-normal">Blocked</DialogTitle>
          <DialogDescription className="min-w-0 flex-1 truncate text-right text-xs">
            {title}
          </DialogDescription>
        </div>
        {/* Mounted per opening: each starts from the task's block. */}
        {open && (
          <BlockedDialogBody
            taskId={taskId}
            blocked={blocked}
            initial={initial}
            onBlock={onBlock}
            onUnblock={() => {
              onUnblock()
              onOpenChange(false)
            }}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function BlockedDialogBody({
  taskId,
  blocked,
  initial,
  onBlock,
  onUnblock,
  onDone
}: Pick<BlockedDialogProps, 'taskId' | 'blocked' | 'initial' | 'onBlock'> & {
  onUnblock: () => void
  onDone: () => void
}): React.JSX.Element {
  const loaded = useBoardTasksAndProjects({ enabled: true })
  const [watches, setWatches] = useState<TaskWatch[]>(initial.watches)
  const [comment, setComment] = useState(initial.comment ?? '')
  const [untilText, setUntilText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const now = new Date()

  const board: WatchBoard = {
    tasks: loaded?.tasks ?? [],
    columnsOf: (task: Task | undefined) =>
      task ? loaded?.projects.find((p) => p.id === task.project_id)?.columns_config : undefined
  }

  // When to look again (by hand only): typed, or the current one kept.
  const byHand = watches.length === 0
  const typedUntil = untilText.trim() ? parseSnoozeText(untilText, now) : null
  const until =
    typedUntil ??
    (!untilText.trim() && initial.until && new Date(initial.until) > now
      ? new Date(initial.until)
      : null)
  const untilBad = byHand && !!untilText.trim() && (!typedUntil || typedUntil <= now)

  // Every task picked already there: it would not be blocked at all.
  const alreadyMet = watchesAlreadyMet(watches, board)
  const metAtOnce = watches.length > 0 && alreadyMet.length === watches.length
  const hint = untilBad
    ? 'no time in “look again”'
    : metAtOnce
      ? `${alreadyMet.join(', ')} already`
      : error
  const canBlock = !untilBad && !metAtOnce && !busy

  const submit = (): void => {
    if (!canBlock) return
    setBusy(true)
    setError(null)
    onBlock({
      watches,
      comment: comment.trim() || null,
      until: byHand && until ? until.toISOString() : null
    }).then(onDone, (err: unknown) => {
      setBusy(false)
      setError(err instanceof Error ? err.message : String(err))
    })
  }

  // ⌘⏎ anywhere in the dialog, before any field reads the Enter.
  const submitOnModEnter = (e: React.KeyboardEvent): void => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
      e.preventDefault()
      e.stopPropagation()
      submit()
    }
  }

  return (
    <div data-testid="blocked" onKeyDownCapture={submitOnModEnter}>
      <TaskWatchPicker
        board={board}
        watches={watches}
        onChange={(next) => {
          setWatches(next)
          setError(null)
        }}
        excludeTaskIds={[taskId]}
        label="on"
        placeholder="Blocked on a task… (optional)"
        fullPlaceholder="That is as many as it can be blocked on"
        ariaLabel="Task it is blocked on"
        removeLabel={(t) => `Not blocked on ${t}`}
        onSubmit={submit}
        testIdPrefix="blocked"
      />

      <div className="flex flex-col gap-2 px-9 pb-4">
        <div className="flex items-start gap-3">
          <span className={cn(LABEL, 'w-24 shrink-0 pt-0.5')}>note</span>
          <textarea
            data-testid="blocked-comment"
            aria-label="Note"
            placeholder="what it waits on (optional)"
            rows={2}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            onKeyDown={(e) => {
              // Enter marks it blocked; ⇧Enter is a new line.
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                submit()
              }
            }}
            className="min-w-0 flex-1 resize-none bg-transparent font-mono text-sm text-foreground outline-none placeholder:text-muted-foreground/60"
          />
        </div>
        {byHand && (
          <div className="flex items-center gap-3">
            <span className={cn(LABEL, 'w-24 shrink-0')}>look again</span>
            <input
              data-testid="blocked-until"
              aria-label="Look again"
              placeholder={until ? formatSnoozeAt(until, now) : 'optional: fri, 3 days…'}
              value={untilText}
              onChange={(e) => setUntilText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  submit()
                }
              }}
              className="min-w-0 flex-1 bg-transparent font-mono text-sm text-foreground outline-none placeholder:text-muted-foreground/60"
            />
            {typedUntil && !untilBad && (
              <span className={cn(LABEL, 'shrink-0')}>{formatSnoozeAt(typedUntil, now)}</span>
            )}
          </div>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-border px-9 py-3">
        {blocked ? (
          <Button variant="ghost" size="sm" data-testid="blocked-unblock" onClick={onUnblock}>
            Unblock
          </Button>
        ) : (
          <span />
        )}
        {hint && (
          <span
            data-testid="blocked-hint"
            className="min-w-0 flex-1 truncate text-right font-mono text-xs text-muted-foreground"
          >
            {hint}
          </span>
        )}
        <Button size="sm" data-testid="blocked-submit" onClick={submit} disabled={!canBlock}>
          Mark blocked
          <kbd className="ml-1 font-sans text-[10px] opacity-70">⌘⏎</kbd>
        </Button>
      </div>
    </div>
  )
}
