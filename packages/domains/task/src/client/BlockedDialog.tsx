import { useRef, useState } from 'react'
import { AlarmClock, Ban, ListChecks, MessageSquareText, X } from 'lucide-react'
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  SegmentedControl,
  useAppearance
} from '@slayzone/ui'
import type { BlockerMatch } from '@slayzone/task-contracts'
import { parseSnoozeText } from '@slayzone/task-contracts/snooze-text'
import { formatSnoozeAt, getSnoozePresets } from '@slayzone/task-contracts/snooze-time'
import { useBoardTasksAndProjects } from './useBoardTasks'
import { TaskWatchPicker, watchesAlreadyMet, type TaskWatch, watchBoardOf } from './TaskWatchPicker'

/** What a task is blocked on — tasks (each until a state) or a reason (by hand; may be
 *  empty) — and when it comes back at the latest. */
export interface BlockedInput {
  /** Blocked on tasks; empty: blocked by hand, for `comment`. */
  watches: TaskWatch[]
  /** On several tasks: unblocked once all got there, or the first one does. */
  match: BlockerMatch
  /** The reason (blocked by hand only); null: none given. */
  comment: string | null
  /** ISO: back at the latest then, whatever blocks it. */
  until: string | null
}

/** Blocked on tasks, or by hand for a reason: one or the other. */
export type BlockedMode = 'task' | 'reason'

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
  /**
   * Bumped when `initial` was read again while the dialog is open (it opened from a copy
   * read earlier, and the hub's says otherwise): the dialog starts over from it.
   */
  initialVersion?: number
  /** The hub can unblock on the first task there (feature 'blocker-match'): offer it. */
  offerMatch?: boolean
  /** Writes the block; rejects with the hub's reason, shown in the dialog. */
  onBlock: (input: BlockedInput) => Promise<void>
  onUnblock: () => void
}

/**
 * The Blocked dialog, in Snooze's look (`SnoozeDialog`): what the task is blocked on, in
 * one of two tabs — Task: other tasks, each until a state (done, a column, where its
 * agent stands), at least one; it comes back on its own once they get there (the hub
 * clears each "blocked by" link, `blocker-wake.ts`). Reason: blocked by hand, the reason
 * optional. Either way "at the latest" (its own section: typed, or a preset) brings it
 * back then, whatever blocks it. ⌘1 / ⌘2 pick the tab; Tab / ⇧Tab jump between the tab's
 * field and "at the latest"; ⌘⏎, Enter on an empty search or in the reason, marks it
 * blocked.
 */
export function BlockedDialog({
  open,
  onOpenChange,
  taskId,
  title,
  blocked,
  initial,
  initialVersion = 0,
  offerMatch = false,
  onBlock,
  onUnblock
}: BlockedDialogProps): React.JSX.Element {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        instant
        showCloseButton={false}
        style={{ maxWidth: 680 }}
        className="gap-0 overflow-hidden rounded-xl p-0 shadow-2xl"
        data-testid="blocked-dialog"
      >
        <div className="flex items-center gap-3 border-b border-border bg-surface-1 px-9 py-4">
          <span className="flex size-[34px] shrink-0 items-center justify-center rounded-[9px] bg-destructive/15">
            <Ban className="size-4 text-destructive" />
          </span>
          <DialogTitle className="text-[15px] font-medium">Block task</DialogTitle>
          <DialogDescription className="sr-only">{title}</DialogDescription>
          <Kbd className="ml-auto">esc</Kbd>
        </div>
        {/* Mounted per opening: each starts from the task's block. */}
        {open && (
          <BlockedDialogBody
            key={initialVersion}
            taskId={taskId}
            blocked={blocked}
            initial={initial}
            offerMatch={offerMatch}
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

/** A section of the dialog: a card raised off it. */
const RAISED = 'rounded-[14px] border border-border bg-surface-2 shadow-lg'
/** A field inside a raised card: sunk back to the dialog's own surface. */
const SUNK = 'rounded-[9px] border border-border bg-modal'

function Kbd({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        'shrink-0 rounded border border-border px-1 font-sans text-[10px] text-muted-foreground/60',
        className
      )}
    >
      {children}
    </kbd>
  )
}

/** The two tabs, as cards, with the key that picks each. */
const MODES: ReadonlyArray<{
  mode: BlockedMode
  title: string
  detail: string
  Icon: typeof Ban
  key: '1' | '2'
}> = [
  {
    mode: 'task',
    title: 'Task',
    detail: 'Back once other tasks get there',
    Icon: ListChecks,
    key: '1'
  },
  {
    mode: 'reason',
    title: 'Reason',
    detail: 'Back when you unblock it',
    Icon: MessageSquareText,
    key: '2'
  }
]

/** The presets "at the latest" offers, of the snooze's (`getSnoozePresets`). */
const UNTIL_PRESETS = new Set(['3h', 'next-morning', 'weekend', 'next-week', 'month'])

/** The digit of ⌘1 / ⌘2, by physical key; null: neither. */
function modeKey(e: React.KeyboardEvent): '1' | '2' | null {
  if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return null
  const digit = /^Digit([12])$/.exec(e.code)?.[1] ?? (/^[12]$/.test(e.key) ? e.key : null)
  return digit as '1' | '2' | null
}

function BlockedDialogBody({
  taskId,
  blocked,
  initial,
  offerMatch,
  onBlock,
  onUnblock,
  onDone
}: Pick<BlockedDialogProps, 'taskId' | 'blocked' | 'initial' | 'onBlock'> & {
  offerMatch: boolean
  onUnblock: () => void
  onDone: () => void
}): React.JSX.Element {
  const loaded = useBoardTasksAndProjects({ enabled: true })
  const now = new Date()
  const { dateLocale } = useAppearance()
  // Blocked by hand now (no tasks): open on its reason; else on tasks.
  const [mode, setMode] = useState<BlockedMode>(
    blocked && initial.watches.length === 0 ? 'reason' : 'task'
  )
  const [watches, setWatches] = useState<TaskWatch[]>(initial.watches)
  const [match, setMatch] = useState<BlockerMatch>(initial.match)
  const [comment, setComment] = useState(initial.comment ?? '')
  // At the latest: picked (a preset, or the current one kept), unless a time is typed.
  const [untilAt, setUntilAt] = useState<Date | null>(() =>
    initial.until && new Date(initial.until) > now ? new Date(initial.until) : null
  )
  const [untilText, setUntilText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)
  const reasonRef = useRef<HTMLTextAreaElement>(null)
  const untilRef = useRef<HTMLInputElement>(null)

  const board = watchBoardOf(loaded)

  const typed = untilText.trim() !== ''
  const typedUntil = typed ? parseSnoozeText(untilText, now, { locale: dateLocale }) : null
  const untilBad = typed && (!typedUntil || typedUntil <= now)
  const until = typed ? (untilBad ? null : typedUntil) : untilAt
  const presets = getSnoozePresets(now).filter((p) => UNTIL_PRESETS.has(p.id))

  // On tasks: at least one, not every one there already (it would not be blocked at all).
  const onTasks = mode === 'task'
  const alreadyMet = onTasks ? watchesAlreadyMet(watches, board) : []
  const noTask = onTasks && watches.length === 0
  // The first one there unblocks it: one there already ends the block before it starts.
  const firstThere = offerMatch && match === 'any' && watches.length > 1
  const metAtOnce =
    onTasks &&
    watches.length > 0 &&
    (firstThere ? alreadyMet.length > 0 : alreadyMet.length === watches.length)
  const hint = untilBad
    ? typedUntil
      ? 'that time has passed'
      : `no time in “${untilText.trim()}”`
    : metAtOnce
      ? `${(firstThere ? alreadyMet.slice(0, 1) : alreadyMet).join(', ')} already`
      : error
  const canBlock = !untilBad && !noTask && !metAtOnce && !busy

  const submit = (): void => {
    if (!canBlock) return
    setBusy(true)
    setError(null)
    onBlock({
      watches: onTasks ? watches : [],
      match: firstThere ? 'any' : offerMatch ? 'all' : initial.match,
      comment: onTasks ? null : comment.trim() || null,
      until: until ? until.toISOString() : null
    }).then(onDone, (err: unknown) => {
      setBusy(false)
      setError(err instanceof Error ? err.message : String(err))
    })
  }

  // The tab's field takes the focus as it mounts (`autoFocus`).
  const switchTo = (next: BlockedMode): void => {
    setMode(next)
    setError(null)
  }
  const setUntil = (at: Date | null): void => {
    setUntilAt(at)
    setUntilText('')
  }

  // Before any field reads the key: ⌘⏎ marks it blocked; ⌘1 / ⌘2 pick the tab; Tab /
  // ⇧Tab jump between the tab's field and "at the latest".
  const onKeyDownCapture = (e: React.KeyboardEvent): void => {
    if (e.nativeEvent.isComposing) return
    const digit = modeKey(e)
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      e.stopPropagation()
      submit()
    } else if (digit) {
      e.preventDefault()
      e.stopPropagation()
      switchTo(digit === '1' ? 'task' : 'reason')
    } else if (e.key === 'Tab' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault()
      e.stopPropagation()
      const field = onTasks ? searchRef.current : reasonRef.current
      if (document.activeElement === untilRef.current) field?.focus()
      else untilRef.current?.focus()
    }
  }

  return (
    <div data-testid="blocked" onKeyDownCapture={onKeyDownCapture}>
      <div
        role="radiogroup"
        aria-label="Blocked on"
        className="grid grid-cols-2 gap-3 px-9 pt-5 pb-2"
      >
        {MODES.map(({ mode: m, title, detail, Icon, key }) => {
          const on = mode === m
          return (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={on}
              tabIndex={-1}
              data-testid={`blocked-mode-${m}`}
              onClick={() => switchTo(m)}
              className={cn(
                'flex items-start gap-3 rounded-[14px] border p-4 text-left shadow-lg transition-colors outline-none',
                on
                  ? 'border-primary bg-surface-3 text-foreground'
                  : 'border-border bg-surface-2 text-muted-foreground hover:text-foreground'
              )}
            >
              <Icon className={cn('mt-0.5 size-4 shrink-0', on && 'text-primary')} />
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-sm font-medium">{title}</span>
                <span className="text-xs text-muted-foreground">{detail}</span>
              </span>
              <kbd className="shrink-0 font-sans text-[10px] opacity-70">⌘{key}</kbd>
            </button>
          )
        })}
      </div>

      <div className={cn(RAISED, 'mx-9 mt-2 p-2')}>
        {onTasks ? (
          <TaskWatchPicker
            board={board}
            watches={watches}
            onChange={(next) => {
              setWatches(next)
              setError(null)
            }}
            excludeTaskIds={[taskId]}
            label="on"
            placeholder="Blocked on a task…"
            fullPlaceholder="That is as many as it can be blocked on"
            ariaLabel="Task it is blocked on"
            removeLabel={(t) => `Not blocked on ${t}`}
            onSubmit={submit}
            testIdPrefix="blocked"
            inputRef={searchRef}
            look="raised"
          />
        ) : (
          <textarea
            ref={reasonRef}
            autoFocus
            data-testid="blocked-comment"
            aria-label="Reason"
            placeholder="Blocked because… (optional)"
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
            className={cn(
              SUNK,
              'block w-full resize-none px-3 py-2.5 text-[15px] text-foreground outline-none placeholder:text-muted-foreground/60'
            )}
          />
        )}
      </div>
      {onTasks && offerMatch && watches.length > 1 && (
        <SegmentedControl
          label="Unblocked when"
          value={match}
          onChange={setMatch}
          options={[
            ['all', 'all get there'],
            ['any', 'any gets there']
          ]}
          testIdPrefix="blocked-match"
          className="mx-9 mt-3"
        />
      )}

      <section
        aria-label="At the latest"
        className={cn(RAISED, 'mx-9 mt-3 mb-5 flex flex-col gap-3 p-3.5')}
      >
        <div className="flex items-center gap-3">
          <AlarmClock className="size-4 shrink-0 text-muted-foreground" />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="text-sm font-medium">At the latest</span>
            <span className="text-xs text-muted-foreground">
              Back in Needs you then, whatever still blocks it
            </span>
          </div>
          <span
            data-testid="blocked-until-at"
            className={cn(
              'shrink-0 font-mono text-sm',
              until ? 'text-foreground' : 'text-muted-foreground'
            )}
          >
            {until ? formatSnoozeAt(until, now) : 'not set'}
          </span>
          {(until || typed) && (
            <button
              type="button"
              tabIndex={-1}
              aria-label="No time"
              data-testid="blocked-until-clear"
              onClick={() => setUntil(null)}
              className="shrink-0 text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
        <input
          ref={untilRef}
          data-testid="blocked-until"
          aria-label="At the latest"
          placeholder="Type a time: fri 9am, in 3 days…"
          value={untilText}
          onChange={(e) => setUntilText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit()
            }
          }}
          className={cn(
            SUNK,
            'h-[46px] w-full px-3 font-mono text-sm text-foreground outline-none placeholder:text-muted-foreground/60 focus:border-ring'
          )}
        />
        <div className="flex flex-wrap gap-2">
          {presets.map((p) => {
            const at = p.getDate()
            const on = !typed && untilAt?.getTime() === at.getTime()
            return (
              <button
                key={p.id}
                type="button"
                tabIndex={-1}
                data-testid={`blocked-until-preset-${p.id}`}
                onClick={() => setUntil(at)}
                className={cn(
                  'rounded-full border px-3 py-1 text-xs transition-colors',
                  on
                    ? 'border-primary bg-surface-3 text-foreground'
                    : 'border-border text-muted-foreground hover:bg-surface-3 hover:text-foreground'
                )}
              >
                {p.label}
              </button>
            )
          })}
        </div>
      </section>

      <div className="flex items-center gap-2.5 px-9 pb-6">
        <span className="flex shrink-0 items-center gap-3 text-[11px] text-muted-foreground/60">
          <span className="flex items-center gap-1.5">
            <Kbd>⌘1</Kbd>
            <Kbd>⌘2</Kbd>
            tab
          </span>
          <span className="flex items-center gap-1.5">
            <Kbd>tab</Kbd>
            time
          </span>
        </span>
        <span className="min-w-0 flex-1 truncate text-right font-mono text-xs text-muted-foreground">
          {hint && <span data-testid="blocked-hint">{hint}</span>}
        </span>
        {blocked && (
          <Button variant="ghost" size="sm" data-testid="blocked-unblock" onClick={onUnblock}>
            Unblock
          </Button>
        )}
        <Button size="sm" data-testid="blocked-submit" onClick={submit} disabled={!canBlock}>
          Mark blocked
          <kbd className="ml-1 font-sans text-[10px] opacity-70">⌘⏎</kbd>
        </Button>
      </div>
    </div>
  )
}
