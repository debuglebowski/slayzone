import { useState } from 'react'
import { format, setHours, setMinutes } from 'date-fns'
import { AlarmClock, ArrowLeft, Calendar as CalendarIcon, CornerDownLeft, X } from 'lucide-react'
import {
  Button,
  Calendar,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  useNow
} from '@slayzone/ui'
import { parseSnoozeText } from './snooze-text'
import {
  formatSnoozeTime,
  formatSnoozeWhen,
  getSnoozePresets,
  SNOOZE_WAKE_HOUR
} from './snooze-time'

export interface SnoozeDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Snooze until `until` (ISO). */
  onSnooze: (until: string) => void
  /** The current snooze: the dialog says until when and offers Unsnooze. */
  snoozedUntil?: string | null
  onUnsnooze?: () => void
  /** What is snoozed, under the title: a task's title, "3 tasks". */
  description?: string
}

interface SnoozeOption {
  id: string
  label: string
  icon: typeof AlarmClock
  /** The wake moment, or null for "Pick date & time…" (opens the calendar). */
  at: Date | null
}

/**
 * The one snooze dialog, opened from every snooze entry point (task menus, the header
 * button, ⌘K, Triage): type a time ("tue 3pm", "in 2 days", "fri 15.30") or pick a
 * preset, ↑/↓ and Enter, or pick a date and time on a calendar.
 */
export function SnoozeDialog({
  open,
  onOpenChange,
  onSnooze,
  snoozedUntil,
  onUnsnooze,
  description
}: SnoozeDialogProps): React.JSX.Element {
  const [text, setText] = useState('')
  const [selected, setSelected] = useState(0)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const nowMs = useNow(30_000, { enabled: open })

  const now = new Date(nowMs)
  const until = snoozedUntil ? new Date(snoozedUntil) : null
  const isSnoozed = !!until && until.getTime() > nowMs

  const query = text.trim().toLowerCase()
  const typed = parseSnoozeText(text, now)
  const typedIsPast = !!typed && typed.getTime() <= nowMs
  const presets = getSnoozePresets(now).filter(
    (p) => !query || `${p.label} ${p.keywords ?? ''}`.toLowerCase().includes(query)
  )
  const options: SnoozeOption[] = [
    // The typed time first, unless a listed preset already lands on it.
    ...(typed && !typedIsPast && !presets.some((p) => p.getDate().getTime() === typed.getTime())
      ? [{ id: 'typed', label: formatSnoozeWhen(typed), icon: CornerDownLeft, at: typed }]
      : []),
    ...presets.map((p) => ({ id: p.id, label: p.label, icon: p.icon, at: p.getDate() })),
    { id: 'calendar', label: 'Pick date & time…', icon: CalendarIcon, at: null }
  ]
  const active = Math.min(selected, options.length - 1)

  const close = (next: boolean): void => {
    if (!next) {
      setText('')
      setSelected(0)
      setCalendarOpen(false)
    }
    onOpenChange(next)
  }

  const pick = (option: SnoozeOption): void => {
    if (!option.at) {
      setCalendarOpen(true)
      return
    }
    onSnooze(option.at.toISOString())
    close(false)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const step = e.key === 'ArrowDown' ? 1 : -1
      setSelected((active + step + options.length) % options.length)
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      pick(options[active])
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent style={{ maxWidth: 420 }} className="gap-0 overflow-hidden p-0">
        <DialogHeader className="px-5 pt-5 pb-3">
          <DialogTitle>Snooze until…</DialogTitle>
          <DialogDescription className="truncate text-xs">
            {description ?? 'Type a time, or pick one.'}
          </DialogDescription>
        </DialogHeader>

        {isSnoozed && until && (
          <div className="mx-5 mb-3 flex items-center gap-2 rounded-md bg-muted/40 px-3 py-2 text-sm">
            <AlarmClock className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="flex-1 truncate">Snoozed until {formatSnoozeWhen(until)}</span>
            {onUnsnooze && (
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-xs"
                data-testid="snooze-unsnooze"
                onClick={() => {
                  onUnsnooze()
                  close(false)
                }}
              >
                <X className="size-3" />
                Unsnooze
              </Button>
            )}
          </div>
        )}

        {calendarOpen ? (
          <CalendarPicker
            onBack={() => setCalendarOpen(false)}
            onPick={(at) => {
              onSnooze(at.toISOString())
              close(false)
            }}
          />
        ) : (
          <>
            <div className="px-5 pb-2">
              <Input
                autoFocus
                data-testid="snooze-input"
                aria-label="When"
                placeholder="tue 3pm, in 2 days, dec 24…"
                value={text}
                onChange={(e) => {
                  setText(e.target.value)
                  setSelected(0)
                }}
                onKeyDown={onKeyDown}
              />
              <div
                className="mt-1.5 h-4 px-1 text-xs text-muted-foreground"
                data-testid="snooze-hint"
              >
                {typedIsPast
                  ? 'That time has already passed'
                  : query && !typed && presets.length === 0
                    ? `No time in “${text.trim()}”`
                    : null}
              </div>
            </div>
            <div role="listbox" aria-label="Snooze times" className="px-3 pb-3">
              {options.map((option, i) => {
                const Icon = option.icon
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="option"
                    aria-selected={i === active}
                    data-testid={`snooze-option-${option.id}`}
                    onMouseMove={() => setSelected(i)}
                    onClick={() => pick(option)}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm',
                      i === active && 'bg-accent text-accent-foreground'
                    )}
                  >
                    <Icon className="size-3.5 shrink-0" />
                    <span className="flex-1 truncate">{option.label}</span>
                    {option.at && option.id !== 'typed' && (
                      <span className="text-xs text-muted-foreground">
                        {formatSnoozeWhen(option.at)}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** A date on a calendar and a time: the dialog's "Pick date & time…". */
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
      <div className="space-y-4 px-5 pb-4">
        <div className="flex justify-center">
          <Calendar
            mode="single"
            selected={date}
            onSelect={setDate}
            disabled={{ before: new Date(now) }}
          />
        </div>
        <div className="space-y-1.5">
          <Label className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            Time
          </Label>
          <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </div>
        {at && (
          <div className="rounded-md border border-border/40 bg-muted/30 px-3 py-2 text-center text-sm font-medium">
            {isPast
              ? 'That time has already passed'
              : `${format(at, 'EEEE, MMMM d')} · ${formatSnoozeTime(at)}`}
          </div>
        )}
      </div>
      <div className="flex justify-between gap-2 border-t border-border px-5 py-3">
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
