import { useState } from 'react'
import { setHours, setMinutes } from 'date-fns'
import { AlarmClock, ArrowLeft, Hourglass } from 'lucide-react'
import {
  Button,
  Calendar,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  useNow
} from '@slayzone/ui'
import { useHubHasFeature } from '@slayzone/transport/client'
import { isTaskSnoozed, type SnoozeWakeOn, type Task } from '@slayzone/task-contracts'
import { parseSnoozeText } from './snooze-text'
import { formatSnoozeAt, getSnoozePresets, SNOOZE_WAKE_HOUR } from './snooze-time'
import { useSnoozeDescription } from './SnoozeMark'
import { SnoozeWaitPicker } from './SnoozeWaitPicker'
import { useSnoozeWait } from './useSnoozeWait'

export interface SnoozeDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Snooze until `until` (ISO). */
  onSnooze: (until: string) => void
  /** The current snooze: the dialog says until when and offers Unsnooze. */
  snoozedUntil?: string | null
  /** The current snooze's wait on other tasks, if any. */
  snoozeWakeOn?: SnoozeWakeOn | null
  /**
   * The tasks being snoozed: offers "until a task…" (snooze until other tasks reach a
   * state), which the dialog writes itself (`useSnoozeWait`), showing a refusal.
   */
  snoozeTaskIds?: readonly string[]
  /** After "until a task…" wrote: the tasks as they are now. */
  onWaitSnoozed?: (tasks: Task[]) => void
  onUnsnooze?: () => void
  /** What is snoozed, beside the title: a task's title, "3 tasks". */
  description?: string
}

type SnoozeOption =
  | { id: string; label: string; kind: 'at'; at: Date }
  | { id: 'unsnooze'; label: string; kind: 'unsnooze'; was: string }
  | { id: 'wait'; label: string; kind: 'wait' }
  | { id: 'calendar'; label: string; kind: 'calendar' }

/** One row: lowercase label left, the wake moment right in small caps; full-bleed highlight. */
const ROW = 'flex w-full items-center gap-4 px-9 py-3.5 text-left font-mono text-[15px]'
const ROW_HINT = 'shrink-0 text-xs uppercase tracking-wide'

/**
 * The one snooze dialog, opened from every snooze entry point (task menus, the header
 * button, ⌘K, Triage), after Superhuman's "Remind me": type a time ("tue 3pm", "in 2
 * days", "fri 15.30") or pick a preset, ↑/↓ and Enter, pick a date on a calendar, or
 * — given the tasks — wait until other tasks reach a state ("until a task…").
 */
export function SnoozeDialog(props: SnoozeDialogProps): React.JSX.Element {
  // Only given the tasks does it ask the hub (whether it can wait) and write the wait
  // itself: without them it needs nothing around it (Triage's list, tests).
  return props.snoozeTaskIds?.length ? (
    <SnoozeDialogWithWait {...props} />
  ) : (
    <SnoozeDialogView {...props} wait={null} />
  )
}

type Wait = ReturnType<typeof useSnoozeWait>

function SnoozeDialogWithWait(props: SnoozeDialogProps): React.JSX.Element {
  const wait = useSnoozeWait(props.snoozeTaskIds ?? [])
  // A hub without it would drop the wait and leave the task unsnoozed.
  const hubWaits = useHubHasFeature('snooze-wake-on') === true
  return <SnoozeDialogView {...props} wait={hubWaits ? wait : null} />
}

/** The current wait in words ("until Alpha is done"), its tasks' titles from the board. */
function CurrentWait({
  snoozedUntil,
  snoozeWakeOn
}: {
  snoozedUntil: string | null
  snoozeWakeOn: SnoozeWakeOn
}): React.ReactNode {
  return (
    useSnoozeDescription({ snoozed_until: snoozedUntil, snooze_wake_on: snoozeWakeOn })?.until ?? ''
  )
}

function SnoozeDialogView({
  open,
  onOpenChange,
  onSnooze,
  snoozedUntil,
  snoozeWakeOn,
  snoozeTaskIds,
  onWaitSnoozed,
  onUnsnooze,
  description,
  wait
}: SnoozeDialogProps & {
  /** "until a task…": absent when not offered. */
  wait: Wait | null
}): React.JSX.Element {
  const [text, setText] = useState('')
  const [selected, setSelected] = useState(0)
  const [view, setView] = useState<'list' | 'calendar' | 'wait'>('list')
  const [waitError, setWaitError] = useState<string | null>(null)
  const nowMs = useNow(30_000, { enabled: open })

  const now = new Date(nowMs)
  const until = snoozedUntil ? new Date(snoozedUntil) : null
  const isSnoozed = isTaskSnoozed(
    { snoozed_until: snoozedUntil ?? null, snooze_wake_on: snoozeWakeOn ?? null },
    nowMs
  )

  const query = text.trim().toLowerCase()
  const typed = parseSnoozeText(text, now)
  const typedIsPast = !!typed && typed.getTime() <= nowMs
  const matches = (label: string): boolean => !query || label.toLowerCase().includes(query)
  const presets = getSnoozePresets(now).filter((p) => matches(`${p.label} ${p.keywords ?? ''}`))
  const options: SnoozeOption[] = [
    // The typed time first, unless a listed preset already lands on it.
    ...(typed && !typedIsPast && !presets.some((p) => p.getDate().getTime() === typed.getTime())
      ? [{ id: 'typed', label: query, kind: 'at' as const, at: typed }]
      : []),
    ...presets.map((p) => ({ id: p.id, label: p.label, kind: 'at' as const, at: p.getDate() })),
    ...(isSnoozed && onUnsnooze && matches('unsnooze wake')
      ? [
          {
            id: 'unsnooze' as const,
            label: 'unsnooze',
            kind: 'unsnooze' as const,
            was: snoozeWakeOn || !until ? 'waiting' : `was ${formatSnoozeAt(until, now)}`
          }
        ]
      : []),
    ...(wait && matches('until a task wait status agent done')
      ? [{ id: 'wait' as const, label: 'until a task…', kind: 'wait' as const }]
      : []),
    ...(matches('pick date time calendar')
      ? [{ id: 'calendar' as const, label: 'pick date & time…', kind: 'calendar' as const }]
      : [])
  ]
  const active = Math.min(selected, options.length - 1)

  const close = (next: boolean): void => {
    if (!next) {
      setText('')
      setSelected(0)
      setView('list')
      setWaitError(null)
    }
    onOpenChange(next)
  }

  const pick = (option: SnoozeOption | undefined): void => {
    if (!option) return
    if (option.kind === 'calendar' || option.kind === 'wait') {
      setView(option.kind)
      return
    }
    if (option.kind === 'unsnooze') onUnsnooze?.()
    else onSnooze(option.at.toISOString())
    close(false)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (options.length > 0 && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault()
      const step = e.key === 'ArrowDown' ? 1 : -1
      setSelected((active + step + options.length) % options.length)
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      pick(options[active])
    }
  }

  const hint = typedIsPast
    ? 'that time has passed'
    : query && options.length === 0
      ? `no time in “${text.trim()}”`
      : null

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        showCloseButton={false}
        style={{ maxWidth: 680 }}
        className="gap-0 overflow-hidden rounded-xl p-0 shadow-2xl"
      >
        <div className="mx-9 flex items-center gap-3 border-b border-border pt-6 pb-4">
          <AlarmClock className="size-4 shrink-0 text-muted-foreground" />
          <DialogTitle className="shrink-0 text-[15px] font-normal">Snooze</DialogTitle>
          <DialogDescription className="min-w-0 flex-1 truncate text-right text-xs">
            {description ??
              (!isSnoozed ? (
                ''
              ) : snoozeWakeOn ? (
                <CurrentWait snoozedUntil={snoozedUntil ?? null} snoozeWakeOn={snoozeWakeOn} />
              ) : (
                until && `until ${formatSnoozeAt(until, now)}`
              ))}
          </DialogDescription>
        </div>

        {view === 'wait' && wait ? (
          <SnoozeWaitPicker
            excludeTaskIds={snoozeTaskIds ?? []}
            initial={snoozeWakeOn}
            initialUntil={snoozeWakeOn ? snoozedUntil : null}
            error={waitError}
            busy={wait.busy}
            onBack={() => {
              setView('list')
              setWaitError(null)
            }}
            onSnooze={(wakeOn, until) => {
              setWaitError(null)
              wait.snooze(wakeOn, until).then(
                (tasks) => {
                  onWaitSnoozed?.(tasks)
                  close(false)
                },
                (err: unknown) => setWaitError(err instanceof Error ? err.message : String(err))
              )
            }}
          />
        ) : view === 'calendar' ? (
          <CalendarPicker
            onBack={() => setView('list')}
            onPick={(at) => {
              onSnooze(at.toISOString())
              close(false)
            }}
          />
        ) : (
          <>
            <div className="flex items-center gap-4 border-l-2 border-primary py-4 pr-9 pl-[34px]">
              <input
                autoFocus
                data-testid="snooze-input"
                aria-label="When"
                placeholder="Try: 8 am, 3 days, aug 7"
                value={text}
                onChange={(e) => {
                  setText(e.target.value)
                  setSelected(0)
                }}
                onKeyDown={onKeyDown}
                className="min-w-0 flex-1 bg-transparent font-mono text-xl text-foreground outline-none placeholder:text-muted-foreground/60"
              />
              {hint && (
                <span
                  data-testid="snooze-hint"
                  className="shrink-0 font-mono text-xs text-muted-foreground"
                >
                  {hint}
                </span>
              )}
            </div>
            <div role="listbox" aria-label="Snooze times" className="pb-2">
              {options.map((option, i) => (
                <button
                  key={option.id}
                  type="button"
                  role="option"
                  aria-selected={i === active}
                  data-testid={`snooze-option-${option.id}`}
                  onMouseMove={() => setSelected(i)}
                  onClick={() => pick(option)}
                  className={cn(
                    ROW,
                    i === active ? 'bg-accent text-foreground' : 'text-muted-foreground'
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">{option.label}</span>
                  {option.kind === 'at' && (
                    <span className={ROW_HINT}>{formatSnoozeAt(option.at, now)}</span>
                  )}
                  {option.kind === 'unsnooze' && <span className={ROW_HINT}>{option.was}</span>}
                  {option.kind === 'wait' && (
                    <Hourglass className="size-3.5 shrink-0" aria-hidden />
                  )}
                </button>
              ))}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** A date on a calendar and a time: the dialog's "pick date & time…". */
function CalendarPicker({
  onBack,
  onPick
}: {
  onBack: () => void
  onPick: (at: Date) => void
}): React.JSX.Element {
  const [date, setDate] = useState<Date | undefined>()
  const [time, setTime] = useState(`${String(SNOOZE_WAKE_HOUR).padStart(2, '0')}:00`)
  const [hours, minutes] = time.split(':').map(Number)
  const at = date ? setMinutes(setHours(date, hours), minutes) : null
  const now = useNow(30_000)
  const isPast = !!at && at.getTime() <= now

  return (
    <>
      <div className="flex items-start gap-6 px-9 py-5">
        <Calendar
          mode="single"
          selected={date}
          onSelect={setDate}
          disabled={{ before: new Date(now) }}
          className="p-0"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-2 pt-1">
          <span className="font-mono text-xs uppercase tracking-wide text-muted-foreground">
            time
          </span>
          <Input
            type="time"
            aria-label="Time"
            value={time}
            onChange={(e) => setTime(e.target.value)}
            className="font-mono"
          />
          <span className="pt-2 font-mono text-xs uppercase tracking-wide text-muted-foreground">
            {at ? (isPast ? 'that time has passed' : formatSnoozeAt(at, new Date(now))) : '\u00a0'}
          </span>
        </div>
      </div>
      <div className="flex justify-between gap-2 border-t border-border px-9 py-3">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft className="size-3.5" />
          Back
        </Button>
        <Button size="sm" onClick={() => at && onPick(at)} disabled={!at || isPast}>
          Snooze
        </Button>
      </div>
    </>
  )
}
