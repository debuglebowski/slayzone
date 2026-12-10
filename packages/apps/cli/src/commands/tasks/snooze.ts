import { apiDelete, apiPost } from '../../api'
import { parseSnoozeUntil } from './triage'
import { resolveId } from './_shared'

/**
 * `slay tasks snooze [id]` / `slay tasks unsnooze [id]`: snooze a task until a time,
 * until other tasks reach a state, or both (it wakes at whichever comes first), and
 * unsnooze it (POST / DELETE /api/tasks/:id/snooze — the hub resolves id prefixes and
 * states, so the CLI reads no project's columns).
 */

export interface SnoozeOpts {
  until?: string
  /** `<task>=<state>`, repeatable. */
  wait?: string[]
  /** Wake when any one gets there (default: all). */
  any?: boolean
}

interface SnoozedTask {
  id: string
  title: string
  snoozed_until: string | null
  snooze_wake_on: { match: 'all' | 'any'; watches: Array<{ taskId: string }> } | null
}

/** `<task>=<state>` → its parts; null when malformed. */
export function parseWait(input: string): { task: string; state: string } | null {
  const at = input.indexOf('=')
  if (at <= 0 || at === input.length - 1) return null
  return { task: input.slice(0, at).trim(), state: input.slice(at + 1).trim() }
}

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

export async function snoozeAction(idArg: string | undefined, opts: SnoozeOpts): Promise<void> {
  const wait = (opts.wait ?? []).map(
    (w) => parseWait(w) ?? fail(`Cannot read --wait "${w}": use <task>=<state>.`)
  )
  if (!opts.until && wait.length === 0) fail('Snooze until what? Give --until, --wait, or both.')
  const until = opts.until ? parseSnoozeUntil(opts.until) : undefined
  if (until === null)
    fail(`Cannot read --until "${opts.until}": use YYYY-MM-DD, an ISO time, or +Nd / +Nh.`)
  const id = await resolveId(idArg)
  const { data } = await apiPost<{ ok: true; data: SnoozedTask }>(
    `/api/tasks/${encodeURIComponent(id)}/snooze`,
    {
      ...(until ? { until } : {}),
      ...(wait.length ? { wait, match: opts.any ? 'any' : 'all' } : {})
    }
  )
  const parts: string[] = []
  const wakeOn = data.snooze_wake_on
  if (wakeOn) {
    const ids = wakeOn.watches.map((w) => w.taskId.slice(0, 8)).join(', ')
    parts.push(`until ${wakeOn.watches.length > 1 ? `${wakeOn.match} of ` : ''}${ids} get there`)
  }
  if (data.snoozed_until) parts.push(`${wakeOn ? 'or ' : 'until '}${data.snoozed_until}`)
  console.log(`Snoozed: ${data.id.slice(0, 8)}  ${data.title}  ${parts.join(', ')}`)
}

export async function unsnoozeAction(idArg: string | undefined): Promise<void> {
  const id = await resolveId(idArg)
  const { data } = await apiDelete<{ ok: true; data: SnoozedTask }>(
    `/api/tasks/${encodeURIComponent(id)}/snooze`
  )
  console.log(`Unsnoozed: ${data.id.slice(0, 8)}  ${data.title}`)
}
