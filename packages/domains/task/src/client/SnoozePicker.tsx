import { useState } from 'react'
import {
  format,
  setHours,
  setMinutes,
  addHours,
  addDays,
  nextMonday,
  isAfter,
  startOfDay
} from 'date-fns'
import type { LucideIcon } from 'lucide-react'
import { AlarmClock, Clock, Clock3, Sun, Sunrise, Calendar as CalendarIcon } from 'lucide-react'
import {
  Calendar,
  Button,
  Label,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription
} from '@slayzone/ui'

export interface SnoozePreset {
  /** Stable id (palette values, keys): the label carries a clock time, so it changes. */
  id: string
  label: string
  /** Extra words the palette matches on ("tomorrow" for "Next 08:00 · Thu"). */
  keywords?: string
  icon: LucideIcon
  getDate: () => Date
}

/** A wake time in the user's locale: "09:00" (sv), "09:00 AM" (en-US). */
export function formatSnoozeTime(date: Date): string {
  return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}

/** A wake moment for a preset's side hint: "Thu, Dec 10 · 09:00". */
export function formatSnoozeWhen(date: Date): string {
  return `${format(date, 'EEE, MMM d')} · ${formatSnoozeTime(date)}`
}

/** The hour a day-anchored snooze ("Next 08:00", "Next week") wakes at. */
export const SNOOZE_WAKE_HOUR = 8

/** `day` at the wake hour, on the minute (no stray seconds). */
export function snoozeWakeOn(day: Date): Date {
  return setHours(startOfDay(day), SNOOZE_WAKE_HOUR)
}

/**
 * The next wake hour after `now`: this morning when it is still ahead (snoozed after
 * midnight), else tomorrow's. "Tomorrow" at 00:42 would skip a whole day.
 */
export function nextSnoozeMorning(now: Date): Date {
  const today = snoozeWakeOn(now)
  return isAfter(today, now) ? today : snoozeWakeOn(addDays(now, 1))
}

/** "Next 08:00 · Thu": the time and the day, so it never reads as a day too late. */
export function nextSnoozeMorningLabel(at: Date): string {
  return `Next ${formatSnoozeTime(at)} · ${format(at, 'EEE')}`
}

export function getSnoozePresets(now: Date = new Date()): SnoozePreset[] {
  const nextMorning = nextSnoozeMorning(now)
  return [
    {
      id: '1h',
      label: 'In 1 hour',
      icon: Clock,
      getDate: () => addHours(now, 1)
    },
    {
      id: '3h',
      label: 'In 3 hours',
      icon: Clock3,
      getDate: () => addHours(now, 3)
    },
    {
      id: 'later-today',
      label: 'Later today',
      icon: Sun,
      getDate: () => {
        const fourPm = setMinutes(setHours(now, 16), 0)
        return isAfter(fourPm, addHours(now, 1)) ? fourPm : addHours(now, 3)
      }
    },
    {
      id: 'next-morning',
      label: nextSnoozeMorningLabel(nextMorning),
      keywords: 'tomorrow morning',
      icon: Sunrise,
      getDate: () => nextMorning
    },
    {
      id: 'next-week',
      label: 'Next week',
      icon: CalendarIcon,
      getDate: () => snoozeWakeOn(nextMonday(now))
    }
  ]
}

// --- Custom snooze dialog (shared by sidebar popover + context menu) ---

interface CustomSnoozeDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSnooze: (until: string) => void
}

export function CustomSnoozeDialog({
  open,
  onOpenChange,
  onSnooze
}: CustomSnoozeDialogProps): React.JSX.Element {
  const [date, setDate] = useState<Date | undefined>()
  const [time, setTime] = useState(`${String(SNOOZE_WAKE_HOUR).padStart(2, '0')}:00`)

  const resolvedDate = date
    ? setMinutes(setHours(date, Number(time.split(':')[0])), Number(time.split(':')[1]))
    : null

  const handleConfirm = (): void => {
    if (!resolvedDate) return
    onSnooze(resolvedDate.toISOString())
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent style={{ maxWidth: 400 }} className="p-0 gap-0 overflow-hidden">
        <DialogHeader className="px-5 pt-5 pb-3">
          <DialogTitle>Snooze until</DialogTitle>
          <DialogDescription className="text-xs">
            Pick a date and time, or choose a preset.
          </DialogDescription>
        </DialogHeader>

        {/* Calendar + time */}
        <div className="px-5 py-4 space-y-4">
          <div className="flex justify-center">
            <Calendar
              mode="single"
              selected={date}
              onSelect={setDate}
              disabled={{ before: new Date() }}
            />
          </div>

          <div className="space-y-1.5">
            <Label className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              Time
            </Label>
            <input
              type="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            />
          </div>

          {/* Preview */}
          {resolvedDate && (
            <div className="rounded-md border border-border/40 bg-muted/30 px-3 py-2 text-center text-sm font-medium">
              {format(resolvedDate, 'EEEE, MMMM d · h:mm a')}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex justify-end gap-2 border-t border-border px-5 py-3">
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button size="sm" onClick={handleConfirm} disabled={!date}>
            Snooze
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// --- Sidebar snooze picker (presets + custom button) ---

interface SnoozePickerProps {
  onSnooze: (until: string) => void
  onClose?: () => void
}

export function SnoozePicker({ onSnooze, onClose }: SnoozePickerProps): React.JSX.Element {
  const [customOpen, setCustomOpen] = useState(false)
  const presets = getSnoozePresets()

  const handlePreset = (preset: SnoozePreset): void => {
    onSnooze(preset.getDate().toISOString())
    onClose?.()
  }

  const handleCustomSnooze = (until: string): void => {
    onSnooze(until)
    onClose?.()
  }

  return (
    <>
      <div className="py-1">
        {presets.map((preset) => {
          const Icon = preset.icon
          return (
            <button
              key={preset.id}
              onClick={() => handlePreset(preset)}
              className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-accent hover:text-accent-foreground"
            >
              <Icon className="size-3.5" />
              <span className="flex-1 text-left">{preset.label}</span>
              <span className="text-xs text-muted-foreground">
                {formatSnoozeWhen(preset.getDate())}
              </span>
            </button>
          )
        })}
        <button
          onClick={() => setCustomOpen(true)}
          className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-accent hover:text-accent-foreground"
        >
          <AlarmClock className="size-3.5" />
          Custom...
        </button>
      </div>
      <CustomSnoozeDialog
        open={customOpen}
        onOpenChange={setCustomOpen}
        onSnooze={handleCustomSnooze}
      />
    </>
  )
}
