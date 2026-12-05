import { Command } from 'commander'
import { apiGet, apiPost } from '../api'
import { resolveId } from './tasks/_shared'
import { cliAuthor } from './tasks/cli-author'

/**
 * `slay report` — tell SlayZone what you are doing. Every report is stored on the task;
 * SlayZone derives the lists (headline, open asks, todos) and shows them, nothing more.
 *
 *   slay report note "Root cause found"
 *   slay report done "Fixed the upload scope; ready to review"
 *   slay report waiting "CI running on #193"
 *   slay report blocked "No access to the staging hub"
 *   slay report ask "Re-record or pin 26.1?" --context "…" --option "Re-record|Accept the new rendering" --artifact diff.png
 *   slay report todo "Snapshot tests" --id snap --state doing
 *   slay report answer "Re-record" --ask <id>        (first answer wins)
 *   slay report forward --ask <id>                   (an orchestrator passes it on to the user)
 *   slay report list [--type ask] [--open] [--json]
 *   slay report wait --controlled [--since <iso>] [--timeout <s>] [--json]   (orchestrators)
 *   slay report --json '{"type":"todo","item":"snap","state":"done"}'
 *
 * Any other type is stored as-is. `ask` is non-blocking: it prints the ask id; the
 * answer arrives in your session as a message. `--wait <seconds>` blocks instead and
 * prints the answer (exit 2 on timeout).
 */

interface ReportOpts {
  task?: string
  context?: string
  option?: string[]
  artifact?: string[]
  id?: string
  state?: string
  ask?: string
  wait?: string
  type?: string
  open?: boolean
  json?: string | boolean
  controlled?: boolean
  since?: string
  timeout?: string
}

interface Report {
  id: string
  type: string
  text: string | null
  ref: string | null
  createdAt: string
  author: { type: string; id: string | null }
}
interface Ask {
  id: string
  question: string
  answer: { text: string; author: { type: string; id: string | null } } | null
}
interface ReportsData {
  reports: Report[]
  headline: Report | null
  asks: Ask[]
  todos: { item: string; text: string; state: string }[]
}

const collect = (value: string, prev: string[] = []): string[] => [...prev, value]
const enc = encodeURIComponent

function optionOf(raw: string): { title: string; description?: string } {
  const i = raw.indexOf('|')
  if (i < 0) return { title: raw.trim() }
  const title = raw.slice(0, i).trim()
  const description = raw.slice(i + 1).trim()
  return description ? { title, description } : { title }
}

function bodyOf(type: string, text: string, opts: ReportOpts): Record<string, unknown> {
  const body: Record<string, unknown> = { type }
  if (text) body.text = text
  if (opts.context) body.context = opts.context
  if (opts.option?.length) body.options = opts.option.map(optionOf)
  if (opts.artifact?.length) body.artifacts = opts.artifact
  if (opts.id) body.item = opts.id
  if (opts.state) body.state = opts.state
  if (opts.ask) body.ref = opts.ask
  return body
}

async function list(taskId: string, opts: ReportOpts): Promise<void> {
  const q = new URLSearchParams()
  if (opts.type) q.set('type', opts.type)
  if (opts.open) q.set('open', '1')
  const { data } = await apiGet<{ ok: true; data: ReportsData }>(
    `/api/tasks/${enc(taskId)}/reports${q.size ? `?${q}` : ''}`
  )
  if (opts.json) {
    console.log(JSON.stringify(data, null, 2))
    return
  }
  if (opts.open) {
    const open = data.asks.filter((a) => !a.answer)
    if (!open.length) console.log('No open asks.')
    for (const a of open) console.log(`${a.id}  ${a.question}`)
    return
  }
  if (!data.reports.length) console.log('No reports.')
  for (const r of data.reports)
    console.log(
      `${r.createdAt.slice(0, 16).replace('T', ' ')}  ${r.type.padEnd(7)} ${r.text ?? ''}${r.ref ? `  (ask ${r.ref.slice(0, 8)})` : ''}  [${r.author.type}${r.author.id ? `:${r.author.id}` : ''}]`
    )
}

async function waitForAnswer(taskId: string, askId: string, seconds: number): Promise<never> {
  const deadline = Date.now() + seconds * 1000
  for (;;) {
    const { data } = await apiGet<{ ok: true; data: ReportsData }>(
      `/api/tasks/${enc(taskId)}/reports?type=ask`
    )
    const ask = data.asks.find((a) => a.id === askId)
    if (ask?.answer) {
      console.log(ask.answer.text)
      process.exit(0)
    }
    if (Date.now() >= deadline) {
      console.error(`No answer within ${seconds}s. The ask stays open: ${askId}`)
      process.exit(2)
    }
    await new Promise((r) => setTimeout(r, Math.min(2000, Math.max(0, deadline - Date.now()))))
  }
}

/**
 * An orchestrator's wait: block until a task it controls reports something (or the
 * timeout runs out: exit 2), print those reports, then the time to pass as `--since`
 * next. Without `--since`: only what is reported from now on.
 */
async function waitControlled(taskId: string, opts: ReportOpts): Promise<void> {
  const timeout = opts.timeout === undefined ? 600 : Number(opts.timeout)
  if (!Number.isFinite(timeout) || timeout < 0) {
    console.error('--timeout takes a number of seconds')
    process.exit(1)
  }
  let since = opts.since ?? new Date().toISOString()
  const deadline = Date.now() + timeout * 1000
  for (;;) {
    const wait = Math.min(600, Math.max(0, Math.ceil((deadline - Date.now()) / 1000)))
    const q = new URLSearchParams({ since, wait: String(wait) })
    const { data } = await apiGet<{
      ok: true
      data: { reports: (Report & { taskId: string; taskTitle: string })[]; now: string }
    }>(`/api/tasks/${enc(taskId)}/controlled/reports?${q}`)
    if (data.reports.length > 0) {
      if (opts.json)
        console.log(JSON.stringify({ reports: data.reports, since: data.now }, null, 2))
      else {
        for (const r of data.reports)
          console.log(
            `${r.createdAt.slice(11, 16)}  ${r.taskTitle} (${r.taskId.slice(0, 8)})  ${r.type}  ${r.text ?? ''}${r.type === 'ask' ? `  [ask ${r.id}]` : ''}`
          )
        console.log(`--since ${data.now}`)
      }
      process.exit(0)
    }
    since = data.now
    if (Date.now() >= deadline) {
      console.error(`Nothing reported within ${timeout}s. --since ${since}`)
      process.exit(2)
    }
  }
}

export async function reportAction(
  type: string | undefined,
  words: string[],
  opts: ReportOpts
): Promise<void> {
  const taskId = await resolveId(opts.task)
  if (type === 'list') return list(taskId, opts)
  if (type === 'wait') {
    if (!opts.controlled) {
      console.error('Usage: slay report wait --controlled [--since <iso>] [--timeout <s>]')
      process.exit(1)
    }
    return waitControlled(taskId, opts)
  }
  let body: Record<string, unknown>
  if (typeof opts.json === 'string') {
    try {
      body = JSON.parse(opts.json) as Record<string, unknown>
    } catch {
      console.error('--json must be a JSON object')
      process.exit(1)
    }
    if (type && !body.type) body.type = type
  } else {
    if (!type) {
      console.error(
        'Usage: slay report <note|done|waiting|blocked|ask|todo|answer|forward|list|…> [text]'
      )
      process.exit(1)
    }
    body = bodyOf(type, words.join(' ').trim(), opts)
  }
  body.author = cliAuthor()
  const { data } = await apiPost<{
    ok: true
    data: { report: Report; delivered: boolean; deliveryError: string | null }
  }>(`/api/tasks/${enc(taskId)}/reports`, body)
  const r = data.report
  if (r.type === 'ask') {
    if (opts.wait !== undefined) {
      const seconds = Number(opts.wait)
      if (!Number.isFinite(seconds) || seconds <= 0) {
        console.error('--wait takes a number of seconds')
        process.exit(1)
      }
      return waitForAnswer(taskId, r.id, seconds)
    }
    console.log(r.id)
    return
  }
  if (r.type === 'answer')
    console.log(
      data.delivered
        ? `Answered; delivered to the agent.`
        : `Answered${data.deliveryError ? ` (not delivered: ${data.deliveryError})` : ''}.`
    )
  else console.log(`Reported ${r.type} ${r.id.slice(0, 8)}`)
}

export function reportCommand(): Command {
  return new Command('report')
    .description(
      'Report to SlayZone: note, done, waiting, blocked, ask, todo, answer, forward (or list)'
    )
    .argument(
      '[type]',
      'note | done | waiting | blocked | ask | todo | answer | forward | list | wait | any other type'
    )
    .argument('[text...]', 'the status line, question, todo or answer')
    .option('--task <id>', 'task id (default: $SLAYZONE_TASK_ID)')
    .option('--context <text>', 'ask: background for the question')
    .option('--option <title|description>', 'ask: an option (repeatable)', collect)
    .option('--artifact <ref>', "ask: one of the task's artifacts to show (repeatable)", collect)
    .option('--id <item>', "todo: the todo's own id (the last state per id wins)")
    .option('--state <state>', 'todo: open | doing | done')
    .option('--ask <id>', 'answer / forward: the ask (id or prefix)')
    .option('--wait <seconds>', 'ask: block until answered and print the answer')
    .option('--type <type>', 'list: only this type')
    .option('--open', 'list: only open asks')
    .option('--controlled', 'wait: for the tasks this task controls (orchestrators)')
    .option('--since <iso>', 'wait: only reports after this time (default: now)')
    .option('--timeout <seconds>', 'wait: give up after this long (default 600; exit 2)')
    .option('--json [report]', 'write: the whole report as JSON; list: print JSON')
    .action(reportAction)
}
