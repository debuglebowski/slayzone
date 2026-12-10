import { Command } from 'commander'
import { removedReportTypeHint } from '@slayzone/task-contracts'
import { apiGet, apiPost } from '../api'
import { resolveId } from './tasks/_shared'
import { cliAuthor } from './tasks/cli-author'

/**
 * `slay report` — an optional progress line on your task, and the task's reports.
 *
 *   slay report note "Root cause found"       (optional, during a long turn)
 *   slay report list [--type note] [--json]
 *
 * Never required. When your turn ends, SlayZone takes the first line of your last
 * message as the task's status line itself. The other types `slay report` had are gone;
 * using one prints what to do instead.
 */

interface ReportOpts {
  task?: string
  type?: string
  json?: boolean
}

interface Report {
  id: string
  type: string
  text: string | null
  createdAt: string
  author: { type: string; id: string | null }
}
interface ReportsData {
  reports: Report[]
  headline: Report | null
  todos: { item: string; text: string; state: string }[]
}

const enc = encodeURIComponent

async function list(taskId: string, opts: ReportOpts): Promise<void> {
  const q = new URLSearchParams()
  if (opts.type) q.set('type', opts.type)
  const { data } = await apiGet<{ ok: true; data: ReportsData }>(
    `/api/tasks/${enc(taskId)}/reports${q.size ? `?${q}` : ''}`
  )
  if (opts.json) {
    console.log(JSON.stringify(data, null, 2))
    return
  }
  if (!data.reports.length) console.log('No reports.')
  for (const r of data.reports)
    console.log(
      `${r.createdAt.slice(0, 16).replace('T', ' ')}  ${r.type.padEnd(7)} ${r.text ?? ''}  [${r.author.type}${r.author.id ? `:${r.author.id}` : ''}]`
    )
}

export async function reportAction(
  type: string | undefined,
  words: string[],
  opts: ReportOpts
): Promise<void> {
  if (type !== 'note' && type !== 'list') {
    const hint = type ? removedReportTypeHint(type) : null
    console.error(
      hint
        ? `slay report ${type} was removed: ${hint}`
        : 'Usage: slay report note "<text>" | slay report list'
    )
    process.exit(1)
  }
  const taskId = await resolveId(opts.task)
  if (type === 'list') return list(taskId, opts)
  const unknown = words.find((w) => w.startsWith('--'))
  if (unknown) {
    console.error(`slay report note: unknown option ${unknown}`)
    process.exit(1)
  }
  const text = words.join(' ').trim()
  if (!text) {
    console.error('Usage: slay report note "<text>"')
    process.exit(1)
  }
  const { data } = await apiPost<{ ok: true; data: { report: Report } }>(
    `/api/tasks/${enc(taskId)}/reports`,
    { type: 'note', text, author: cliAuthor() }
  )
  console.log(`Reported note ${data.report.id.slice(0, 8)}`)
}

export function reportCommand(): Command {
  return (
    new Command('report')
      .description('Post an optional progress note on your task (note), or list its reports (list)')
      .argument('[type]', 'note | list')
      .argument('[text...]', 'the note')
      .option('--task <id>', 'task id (default: $SLAYZONE_TASK_ID)')
      .option('--type <type>', 'list: only this type')
      .option('--json', 'list: print JSON')
      // A removed type's old options (`ask --option …`, `wait --controlled`) must reach the
      // action, which says what to use instead; `note` refuses them itself.
      .allowUnknownOption(true)
      .action(reportAction)
  )
}
