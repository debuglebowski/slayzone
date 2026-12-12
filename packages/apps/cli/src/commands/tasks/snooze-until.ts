import { formatDateTime } from '@slayzone/date-format'
import { parseSnoozeText } from '@slayzone/task-contracts/snooze-text'
import { SNOOZE_WAKE_HOUR } from '@slayzone/task-contracts/snooze-time'
import { systemDateLocale } from '../../system-locale'

/**
 * `--until <when>` of `slay tasks snooze`, `tasks triage snooze` and `tasks blocked`.
 * The exact forms first, as before: `+3d` / `+12h` from now, a date (`YYYY-MM-DD`: the
 * wake hour, 08:00 local, like the app's snooze presets), an ISO time. Anything else is
 * read like the Snooze dialog reads typed text (`parseSnoozeText`, English and Swedish:
 * "fri 9", "tomorrow morning", "eod", "imorgon kl 14", "in 2h"). A time not after `now`
 * is refused, as is text naming no time. `locale` (the system region by default) decides
 * whether "3/1" is day first and how the error writes a time.
 */
export type SnoozeUntil = { ok: true; until: string } | { ok: false; error: string }

/** What the error names: the forms `--until` reads. */
export const SNOOZE_UNTIL_EXAMPLES =
  '"fri 9", "tomorrow morning", "eod", "in 2h", "imorgon kl 14", +3d / +12h, YYYY-MM-DD, or an ISO time'

/** `--until`'s help text. */
export const SNOOZE_UNTIL_HELP = `A time, typed as in the Snooze dialog (EN/SV): ${SNOOZE_UNTIL_EXAMPLES}`

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T/

function exactForm(text: string, now: Date): Date | null {
  const rel = text.match(/^\+(\d+)\s*([dh])$/i)
  if (rel) {
    const n = Number(rel[1]) * (rel[2].toLowerCase() === 'd' ? 86_400_000 : 3_600_000)
    return new Date(now.getTime() + n)
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const [y, m, d] = text.split('-').map(Number)
    return new Date(y, m - 1, d, SNOOZE_WAKE_HOUR, 0, 0)
  }
  if (ISO_TIME.test(text)) {
    const ms = Date.parse(text)
    return Number.isNaN(ms) ? null : new Date(ms)
  }
  return null
}

export function parseSnoozeUntil(
  input: string,
  now = new Date(),
  locale: string | undefined = systemDateLocale()
): SnoozeUntil {
  const text = input.trim()
  const at = exactForm(text, now) ?? parseSnoozeText(text, now, { locale })
  if (!at)
    return { ok: false, error: `No time in --until "${input}". Try ${SNOOZE_UNTIL_EXAMPLES}.` }
  if (at.getTime() <= now.getTime())
    return {
      ok: false,
      error: `--until "${input}" has passed (${formatDateTime(at, { locale })}). Give a later time.`
    }
  return { ok: true, until: at.toISOString() }
}

/** `--until` read, or its error printed and the process ended (exit 1). */
export function readSnoozeUntilOrExit(input: string): string {
  const r = parseSnoozeUntil(input)
  if (r.ok) return r.until
  console.error(r.error)
  process.exit(1)
}
