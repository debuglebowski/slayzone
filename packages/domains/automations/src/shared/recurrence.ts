import { z } from 'zod'

export const recurrenceUnits = ['day', 'week', 'month'] as const
const interval = { every: z.number().int().min(1).max(52), unit: z.enum(recurrenceUnits) }

const recurrence = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('calendar'),
    ...interval,
    weekday: z.number().int().min(0).max(6),
    time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
    skipOpen: z.boolean().optional()
  }),
  z.object({ mode: z.literal('completion'), ...interval })
])

export type Recurrence = z.infer<typeof recurrence>
export type CalendarRecurrence = Extract<Recurrence, { mode: 'calendar' }>
export type RecurrenceUnit = Recurrence['unit']

export function recurrenceParams(value: unknown): Recurrence | null {
  const result = recurrence.safeParse(value)
  return result.success ? result.data : null
}

export function addInterval(
  from: Date,
  amount: number,
  unit: RecurrenceUnit,
  monthDay = from.getDate()
): Date {
  const date = new Date(from)
  if (unit === 'month') {
    date.setDate(1)
    date.setMonth(date.getMonth() + amount)
    const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()
    date.setDate(Math.min(monthDay, lastDay))
  } else {
    date.setDate(date.getDate() + amount * (unit === 'week' ? 7 : 1))
  }
  return date
}

/** Use the hub's local calendar, like cron. Coalesce missed slots while preserving cadence. */
export function calendarSlot(
  rule: CalendarRecurrence,
  anchor: Date,
  prior: Date | null,
  now: Date
): { due: Date | null; next: Date } {
  const [hour, minute] = rule.time.split(':').map(Number)
  const atClockTime = (date: Date): Date => {
    date.setHours(hour, minute, 0, 0)
    return date
  }
  const increment = (from: Date): Date =>
    atClockTime(addInterval(from, rule.every, rule.unit, anchor.getDate()))

  let next: Date
  if (prior) next = increment(prior)
  else if (rule.unit === 'week') {
    next = atClockTime(new Date(anchor))
    const offset = (rule.weekday - anchor.getDay() + 7) % 7
    const days = offset === 0 && next <= anchor ? 7 : offset
    next.setDate(next.getDate() + days + (rule.every - 1) * 7)
    atClockTime(next)
  } else next = increment(anchor)

  let due: Date | null = null
  while (next <= now) {
    due = next
    next = increment(next)
  }
  return { due, next }
}

export function automationDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return [date.getFullYear(), month, day].join('-')
}
