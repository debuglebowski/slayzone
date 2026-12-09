import { Command } from 'commander'
import { apiGet, apiPost } from '../../api'
import type { TaskJson } from '../task-json'
import { printTasks, resolveId } from './_shared'

/**
 * `slay tasks triage …`: work the Triage view from a terminal. The hub decides where
 * each action puts a task (POST /api/tasks/:id/triage: the project's default column,
 * its canceled column), so the CLI never reads a project's columns.
 *
 *   list [--project]            triage tasks of every project, newest first (snoozed left out)
 *   accept [id]                 to the project's default column
 *   decline [id] [--reason]     to canceled, the reason kept in the task's history
 *   duplicate [id] --of <id>    canceled, linked to the task it duplicates
 *   snooze [id] --until <when>  hidden from triage until a date (YYYY-MM-DD, ISO, or +Nd / +Nh)
 */

interface TriagedTask {
  id: string
  title: string
  status: string
  snoozed_until: string | null
}

/** `+3d` / `+12h` from now, a date (`YYYY-MM-DD`: 08:00 local, like the app's snooze presets), or any ISO time. */
export function parseSnoozeUntil(input: string, now = new Date()): string | null {
  const rel = input.trim().match(/^\+(\d+)\s*([dh])$/i)
  if (rel) {
    const n = Number(rel[1]) * (rel[2].toLowerCase() === 'd' ? 86_400_000 : 3_600_000)
    return new Date(now.getTime() + n).toISOString()
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(input.trim())) {
    const [y, m, d] = input.trim().split('-').map(Number)
    return new Date(y, m - 1, d, 8, 0, 0).toISOString()
  }
  const ms = Date.parse(input)
  return Number.isNaN(ms) ? null : new Date(ms).toISOString()
}

async function act(
  idArg: string | undefined,
  body: Record<string, unknown>,
  verb: string
): Promise<void> {
  const id = await resolveId(idArg)
  const { data } = await apiPost<{ ok: true; data: TriagedTask }>(
    `/api/tasks/${encodeURIComponent(id)}/triage`,
    body
  )
  const where = body.action === 'snooze' ? `until ${data.snoozed_until}` : `[${data.status}]`
  console.log(`${verb}: ${data.id.slice(0, 8)}  ${data.title}  ${where}`)
}

export function triageSubcommand(): Command {
  const cmd = new Command('triage')
    .description('Work triage: list, accept, decline, mark duplicate, snooze')
    .showHelpAfterError(true)

  cmd
    .command('list')
    .description('List triage tasks of every project, newest first (snoozed ones left out)')
    .option('--project <name|id>', 'Only this project (partial name, case-insensitive, or ID)')
    .option('--limit <n>', 'Max number of results', '100')
    .option('--json', 'Output as JSON')
    .action(async (opts: { project?: string; limit?: string; json?: boolean }) => {
      const params = new URLSearchParams({ triage: '1' })
      if (opts.project) params.set('project', opts.project)
      if (opts.limit) params.set('limit', opts.limit)
      const { data } = await apiGet<{ ok: true; data: TaskJson[] }>(`/api/tasks?${params}`)
      if (opts.json) {
        console.log(JSON.stringify(data, null, 2))
        return
      }
      if (data.length === 0) {
        console.log('Triage is empty.')
        return
      }
      printTasks(data, new Set(data.filter((t) => t.is_blocked).map((t) => t.id)))
    })

  cmd
    .command('accept [id]')
    .description("Accept: move to the project's default column (id defaults to $SLAYZONE_TASK_ID)")
    .action((id: string | undefined) => act(id, { action: 'accept' }, 'Accepted'))

  cmd
    .command('decline [id]')
    .description('Decline: move to canceled (id defaults to $SLAYZONE_TASK_ID)')
    .option('--reason <text>', "Why (kept in the task's history)")
    .action((id: string | undefined, opts: { reason?: string }) =>
      act(id, { action: 'decline', ...(opts.reason ? { reason: opts.reason } : {}) }, 'Declined')
    )

  cmd
    .command('duplicate [id]')
    .description('Mark a duplicate of another task: canceled and linked to it')
    .requiredOption('--of <id>', 'The task it duplicates (id prefix supported)')
    .action((id: string | undefined, opts: { of: string }) =>
      act(id, { action: 'duplicate', duplicateOf: opts.of }, 'Duplicate')
    )

  cmd
    .command('snooze [id]')
    .description('Hide from triage until a time')
    .requiredOption('--until <when>', 'YYYY-MM-DD (08:00), an ISO time, or +Nd / +Nh')
    .action((id: string | undefined, opts: { until: string }) => {
      const until = parseSnoozeUntil(opts.until)
      if (!until) {
        console.error(`Cannot read --until "${opts.until}": use YYYY-MM-DD, an ISO time, or +Nd.`)
        process.exit(1)
      }
      return act(id, { action: 'snooze', until }, 'Snoozed')
    })

  return cmd
}
