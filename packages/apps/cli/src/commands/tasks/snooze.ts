import { apiDelete, apiPost } from '../../api'
import { parseSnoozeUntil } from './triage'
import { resolveId } from './_shared'

/**
 * `slay tasks snooze [id]` / `slay tasks unsnooze [id]`: snooze a task until a time, and
 * unsnooze it (POST / DELETE /api/tasks/:id/snooze; the hub resolves id prefixes).
 * Waiting on other tasks is blocking: `slay tasks blockers`.
 */

export interface SnoozeOpts {
  until?: string
}

interface SnoozedTask {
  id: string
  title: string
  snoozed_until: string | null
}

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

export async function snoozeAction(idArg: string | undefined, opts: SnoozeOpts): Promise<void> {
  if (!opts.until)
    fail('Snooze until when? Give --until. To wait on other tasks, use `slay tasks blockers`.')
  const until = parseSnoozeUntil(opts.until)
  if (until === null)
    fail(`Cannot read --until "${opts.until}": use YYYY-MM-DD, an ISO time, or +Nd / +Nh.`)
  const id = await resolveId(idArg)
  const { data } = await apiPost<{ ok: true; data: SnoozedTask }>(
    `/api/tasks/${encodeURIComponent(id)}/snooze`,
    { until }
  )
  console.log(`Snoozed: ${data.id.slice(0, 8)}  ${data.title}  until ${data.snoozed_until}`)
}

export async function unsnoozeAction(idArg: string | undefined): Promise<void> {
  const id = await resolveId(idArg)
  const { data } = await apiDelete<{ ok: true; data: SnoozedTask }>(
    `/api/tasks/${encodeURIComponent(id)}/snooze`
  )
  console.log(`Unsnoozed: ${data.id.slice(0, 8)}  ${data.title}`)
}
