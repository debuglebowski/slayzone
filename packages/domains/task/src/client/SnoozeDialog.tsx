import { useState } from 'react'
import { setHours, setMinutes } from 'date-fns'
import { AlarmClock, ArrowLeft } from 'lucide-react'
import {
  Button,
  Calendar,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  useAppearance,
  useNow
} from '@slayzone/ui'
import { toLocalIsoDate } from '@slayzone/date-format'
import { isTaskSnoozed } from '@slayzone/task-contracts'
import { looselyIncludes, parseSnoozeText } from '@slayzone/task-contracts/snooze-text'
import {
  formatSnoozeAt,
  formatSnoozeWhen,
  getSnoozePresets,
  SNOOZE_WAKE_HOUR
} from '@slayzone/task-contracts/snooze-time'
import { rememberSnooze, useLastSnooze } from './snooze-last-used'

export interface SnoozeDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Snooze until `until` (ISO). */
  onSnooze: (until: string) => void
  /** The current snooze: the dialog says until when and offers Unsnooze. */
  snoozedUntil?: string | null
  onUnsnooze?: () => void
  /** What is snoozed, beside the title: a task's title, "3 tasks". */
  description?: string
}

type SnoozeOption =
  | { id: string; label: string; kind: 'at'; at: Date; isPreset: boolean; isLast: boolean }
  | { id: 'unsnooze'; label: string; kind: 'unsnooze'; was: string }
  | { id: 'calendar'; label: string; kind: 'calendar' }

/** What typing can say, shown when the text says no time. */
const TYPED_EXAMPLES = [
  'in 20 min',
  '14:30',
  'tomorrow morning',
  'fri 9',
  'dec 20',
  'next week',
  'eod',
  'imorgon kl 9'
]

/** What typing finds the rows that are no time by. */
const UNSNOOZE_WORDS = 'unsnooze wake'
const CALENDAR_WORDS = 'pick date time calendar'

/** One row: lowercase label left, the wake moment right in small caps; full-bleed highlight. */
const ROW = 'flex w-full items-center gap-4 px-9 py-3.5 text-left font-mono text-[15px]'
const ROW_HINT = 'shrink-0 text-xs uppercase tracking-wide'

/**
 * The one snooze dialog, opened from every snooze entry point (task menus, the header
 * button, ⌘K, Triage), after Superhuman's "Remind me": type a time in English or Swedish
 * ("tue 3pm", "in 2 days", "eod", "imorgon kl 9"; `parseSnoozeText`), its moment shown as
 * it is typed, or pick a preset, ↑/↓ and Enter, or pick a date on a calendar. With nothing
 * typed, the snooze used last is the first row (`snooze-last-used.ts`): Enter repeats it.
 * Waiting on other tasks is blocking, not snoozing (`BlockedDialog`).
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
  const [view, setView] = useState<'list' | 'calendar'>('list')
  const nowMs = useNow(30_000, { enabled: open })
  // The region decides "3/1" (day first in en-SE) and re-renders the list on a change.
  const { dateLocale } = useAppearance()

  const now = new Date(nowMs)
  const until = snoozedUntil ? new Date(snoozedUntil) : null
  const isSnoozed = isTaskSnoozed({ snoozed_until: snoozedUntil ?? null }, nowMs)

  const query = text.trim().toLowerCase()
  const typed = parseSnoozeText(text, now, { locale: dateLocale })
  const typedIsPast = !!typed && typed.getTime() <= nowMs
  const allPresets = getSnoozePresets(now).map((p) => ({
    ...p,
    words: `${p.label} ${p.keywords ?? ''}`
  }))
  const canUnsnooze = isSnoozed && !!onUnsnooze
  const rowWords = [
    ...allPresets.map((p) => p.words),
    ...(canUnsnooze ? [UNSNOOZE_WORDS] : []),
    CALENDAR_WORDS
  ]
  const includesQuery = (words: string): boolean => words.toLowerCase().includes(query)
  // Misspelt ("calender") only when nothing has the text as typed.
  const matches = rowWords.some(includesQuery)
    ? includesQuery
    : (words: string): boolean => looselyIncludes(words, query)
  const presets = allPresets.filter((p) => matches(p.words))
  // The snooze used last, read again from now: a preset (also when typed text lands on
  // one), else its text; left out once it has passed.
  const lastUsed = useLastSnooze()
  const lastText = lastUsed && 'text' in lastUsed ? lastUsed.text : null
  const lastTextAt = lastText ? parseSnoozeText(lastText, now, { locale: dateLocale }) : null
  const lastPreset = allPresets.find((p) =>
    lastUsed && 'preset' in lastUsed
      ? p.id === lastUsed.preset
      : p.getDate().getTime() === lastTextAt?.getTime()
  )
  const presetRows = presets.map((p) => ({
    id: p.id,
    label: p.label,
    kind: 'at' as const,
    at: p.getDate(),
    isPreset: true,
    isLast: !query && p.id === lastPreset?.id
  }))
  const showLastText =
    !query && lastText && lastTextAt && !lastPreset && lastTextAt.getTime() > nowMs
  const options: SnoozeOption[] = [
    // The typed time first, unless a listed preset already lands on it.
    ...(typed && !typedIsPast && !presets.some((p) => p.getDate().getTime() === typed.getTime())
      ? [
          {
            id: 'typed',
            label: query,
            kind: 'at' as const,
            at: typed,
            isPreset: false,
            isLast: false
          }
        ]
      : []),
    ...(showLastText
      ? [
          {
            id: 'last',
            label: lastText,
            kind: 'at' as const,
            at: lastTextAt,
            isPreset: false,
            isLast: true
          }
        ]
      : []),
    ...presetRows.filter((p) => p.isLast),
    ...presetRows.filter((p) => !p.isLast),
    ...(canUnsnooze && matches(UNSNOOZE_WORDS)
      ? [
          {
            id: 'unsnooze' as const,
            label: 'unsnooze',
            kind: 'unsnooze' as const,
            was: until ? `was ${formatSnoozeAt(until, now)}` : ''
          }
        ]
      : []),
    ...(matches(CALENDAR_WORDS)
      ? [{ id: 'calendar' as const, label: 'pick date & time…', kind: 'calendar' as const }]
      : [])
  ]
  const active = Math.min(selected, options.length - 1)

  const close = (next: boolean): void => {
    if (!next) {
      setText('')
      setSelected(0)
      setView('list')
    }
    onOpenChange(next)
  }

  const pick = (option: SnoozeOption | undefined): void => {
    if (!option) return
    if (option.kind === 'calendar') {
      setView('calendar')
      return
    }
    if (option.kind === 'unsnooze') onUnsnooze?.()
    else {
      rememberSnooze(option.isPreset ? { preset: option.id } : { text: option.label })
      onSnooze(option.at.toISOString())
    }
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

  // What the typed text means, as it is typed; else why it means nothing.
  const preview = typed && !typedIsPast ? formatSnoozeWhen(typed) : null
  const noTime = !!query && !typed && options.length === 0
  const hint = typedIsPast ? 'that time has passed' : noTime ? `no time in “${text.trim()}”` : null

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        instant
        showCloseButton={false}
        style={{ maxWidth: 680 }}
        className="gap-0 overflow-hidden rounded-xl p-0 shadow-2xl"
      >
        <div className="mx-9 flex items-center gap-3 border-b border-border pt-6 pb-4">
          <AlarmClock className="size-4 shrink-0 text-muted-foreground" />
          <DialogTitle className="shrink-0 text-[15px] font-normal">Snooze</DialogTitle>
          <DialogDescription className="min-w-0 flex-1 truncate text-right text-xs">
            {description ?? (isSnoozed && until ? `until ${formatSnoozeAt(until, now)}` : '')}
          </DialogDescription>
        </div>

        {view === 'calendar' ? (
          <CalendarPicker
            onBack={() => setView('list')}
            onPick={(at) => {
              rememberSnooze({ text: `${toLocalIsoDate(at)} ${at.toTimeString().slice(0, 5)}` })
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
              {preview && (
                <span
                  data-testid="snooze-preview"
                  className="shrink-0 font-mono text-xs text-foreground"
                >
                  {preview}
                </span>
              )}
              {hint && (
                <span
                  data-testid="snooze-hint"
                  className="shrink-0 font-mono text-xs text-muted-foreground"
                >
                  {hint}
                </span>
              )}
            </div>
            {noTime && (
              <p
                data-testid="snooze-examples"
                className="px-9 py-3.5 font-mono text-xs text-muted-foreground"
              >
                Try: {TYPED_EXAMPLES.join(' · ')}
              </p>
            )}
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
                  <span className="min-w-0 flex-1 truncate">
                    {option.kind === 'at' && option.isLast ? (
                      <>
                        last used
                        <span className="ml-3 text-xs text-muted-foreground/60">
                          {option.label}
                        </span>
                      </>
                    ) : (
                      option.label
                    )}
                  </span>
                  {option.kind === 'at' && (
                    <span className={ROW_HINT}>{formatSnoozeAt(option.at, now)}</span>
                  )}
                  {option.kind === 'unsnooze' && <span className={ROW_HINT}>{option.was}</span>}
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
