/**
 * Schedules the agent set in its own process (Claude Code `CronCreate`): a
 * prompt the CLI runs on a cron expression, once or recurring. They live only
 * in the CLI process's memory — the CLI reports none as a task, so the chat
 * reads them from the tool calls themselves:
 *   - `CronCreate` call + result → a schedule (the result's `structured`
 *     carries the job id, its readable schedule, first run, max age);
 *   - `CronDelete` result → gone;
 *   - `CronList` result → the CLI's whole list (reconciles);
 *   - `scheduled-prompt` (the driver read the firing from the session file) →
 *     a one-shot is done, a recurring one ran;
 *   - the process ending (or another process starting) → all gone.
 *
 * One pure fold ({@link applyScheduleEvent}) shared by the chat timeline (what
 * the composer and the turn rows show) and the transport (idle-close and
 * folder moves wait for them: stopping the process deletes them).
 *
 * Record shapes measured on Claude Code 2.1.347.
 *
 * @module shared/agent-schedules
 */
import type { AgentEvent } from '@slayzone/terminal-contracts'

/** One schedule the agent set, as the chat knows it. */
export interface AgentSchedule {
  /** The CLI's job id (`CronDelete` takes it). */
  id: string
  /** The `CronCreate` call that set it ('' when only a `CronList` showed it). */
  toolUseId: string
  /** The 5-field cron expression, in the CLI's local time. */
  cron: string
  /** The CLI's readable form ("Every hour at :07"); the expression when it gave none. */
  schedule: string
  prompt: string
  recurring: boolean
  /** When the chat learned of it (ms). */
  createdAt: number
  /** The CLI's first run (ms), null when it gave none. */
  firstRunAt: number | null
  /** A recurring one is dropped by the CLI after this (ms); null: never / unknown. */
  expiresAt: number | null
  /** When it last ran (ms), null: not yet. */
  lastRunAt: number | null
}

/** A schedule tool call waiting for its result. */
type ScheduleCall =
  | { tool: 'CronCreate'; cron: string; prompt: string; recurring: boolean }
  | { tool: 'CronDelete'; id: string | null }
  | { tool: 'CronList' }

type CreateCall = Extract<ScheduleCall, { tool: 'CronCreate' }>

/** The schedules of one process, and the `CronCreate` calls still unanswered. */
export interface ScheduleBook {
  /** By job id, in the order the chat learned of them. */
  readonly schedules: ReadonlyMap<string, AgentSchedule>
  /** By tool_use_id. */
  readonly calls: ReadonlyMap<string, ScheduleCall>
}

export const EMPTY_SCHEDULE_BOOK: ScheduleBook = Object.freeze({
  schedules: new Map<string, AgentSchedule>(),
  calls: new Map<string, ScheduleCall>()
})

const record = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

function resultText(raw: unknown): string {
  if (typeof raw === 'string') return raw
  if (!Array.isArray(raw)) return ''
  return raw
    .map((b) => (record(b)?.type === 'text' ? String(record(b)?.text ?? '') : ''))
    .join('\n')
}

/** "Scheduled recurring job 1d3201b2 (Every hour at :07). Next run: …" (no `structured`). */
const CREATED_TEXT = /^Scheduled (recurring job|one-shot task) (\S+) \((.+?)\)\. Next run:/

/** The schedule a `CronCreate` result made, or null when it made none. */
function created(
  call: CreateCall,
  toolUseId: string,
  event: Extract<AgentEvent, { kind: 'tool-result' }>,
  at: number
): AgentSchedule | null {
  if (event.isError) return null
  const s = record(event.structured)
  const text = CREATED_TEXT.exec(resultText(event.rawContent).trim())
  const id = str(s?.id) ?? text?.[2] ?? null
  if (!id) return null
  const recurring =
    typeof s?.recurring === 'boolean'
      ? s.recurring
      : text
        ? text[1] === 'recurring job'
        : call.recurring
  const maxAge = num(s?.maxAgeMs)
  return {
    id,
    toolUseId,
    cron: call.cron,
    schedule: str(s?.humanSchedule) ?? text?.[3] ?? call.cron,
    prompt: call.prompt,
    recurring,
    createdAt: at,
    firstRunAt: num(s?.nextFireAt),
    expiresAt: recurring && maxAge !== null ? at + maxAge : null,
    lastRunAt: null
  }
}

/** The jobs a `CronList` result lists, or null when it is not a list. */
function listed(
  event: Extract<AgentEvent, { kind: 'tool-result' }>
): Array<Pick<AgentSchedule, 'id' | 'cron' | 'schedule' | 'prompt' | 'recurring'>> | null {
  if (event.isError) return null
  const jobs = record(event.structured)?.jobs
  if (!Array.isArray(jobs)) return null
  return jobs.flatMap((j) => {
    const job = record(j)
    const id = str(job?.id)
    const cron = str(job?.cron)
    if (!job || !id || !cron) return []
    return [
      {
        id,
        cron,
        schedule: str(job.humanSchedule) ?? cron,
        prompt: typeof job.prompt === 'string' ? job.prompt : '',
        recurring: job.recurring !== false
      }
    ]
  })
}

/** The job a `CronDelete` result cancelled, or null. */
function deletedId(
  event: Extract<AgentEvent, { kind: 'tool-result' }>,
  inputId: string | null
): string | null {
  if (event.isError) return null
  return (
    str(record(event.structured)?.id) ??
    /^Cancelled job (\S+?)\.?$/.exec(resultText(event.rawContent).trim())?.[1] ??
    inputId
  )
}

/** The schedule a fired prompt belongs to: its prompt, a one-shot first. */
export function scheduleForPrompt(book: ScheduleBook, prompt: string): AgentSchedule | null {
  const want = prompt.trim()
  let found: AgentSchedule | null = null
  for (const s of book.schedules.values()) {
    if (s.prompt.trim() !== want) continue
    if (!s.recurring) return s
    found ??= s
  }
  return found
}

function withSchedules(book: ScheduleBook, schedules: Map<string, AgentSchedule>): ScheduleBook {
  return { schedules, calls: book.calls }
}

/**
 * Fold one saved event in. Returns `book` itself when nothing changed (so a
 * reducer keeps its state). `at`: when the event was saved.
 */
export function applyScheduleEvent(
  book: ScheduleBook,
  event: AgentEvent,
  at: number
): ScheduleBook {
  switch (event.kind) {
    case 'tool-call': {
      if (event.parentToolUseId != null) return book
      if (event.name !== 'CronCreate' && event.name !== 'CronDelete' && event.name !== 'CronList')
        return book
      const input = record(event.input) ?? {}
      const calls = new Map(book.calls)
      calls.set(
        event.id,
        event.name === 'CronCreate'
          ? {
              tool: 'CronCreate',
              cron: str(input.cron) ?? '',
              prompt: typeof input.prompt === 'string' ? input.prompt : '',
              recurring: input.recurring !== false
            }
          : event.name === 'CronDelete'
            ? { tool: 'CronDelete', id: str(input.id) }
            : { tool: 'CronList' }
      )
      return { schedules: book.schedules, calls }
    }
    case 'tool-result': {
      const call = book.calls.get(event.toolUseId)
      if (!call) return book
      const calls = new Map(book.calls)
      calls.delete(event.toolUseId)
      const next: ScheduleBook = { schedules: book.schedules, calls }
      if (call.tool === 'CronDelete') {
        const id = deletedId(event, call.id)
        if (!id || !book.schedules.has(id)) return next
        const schedules = new Map(book.schedules)
        schedules.delete(id)
        return withSchedules(next, schedules)
      }
      if (call.tool === 'CronList') {
        const jobs = listed(event)
        if (!jobs) return next
        const schedules = new Map<string, AgentSchedule>()
        for (const job of jobs) {
          const known = book.schedules.get(job.id)
          schedules.set(
            job.id,
            known
              ? { ...known, ...job, prompt: job.prompt || known.prompt }
              : {
                  ...job,
                  toolUseId: '',
                  createdAt: at,
                  firstRunAt: null,
                  expiresAt: null,
                  lastRunAt: null
                }
          )
        }
        return withSchedules(next, schedules)
      }
      const schedule = created(call, event.toolUseId, event, at)
      if (!schedule) return next
      const schedules = new Map(book.schedules)
      schedules.set(schedule.id, schedule)
      return withSchedules(next, schedules)
    }
    case 'scheduled-prompt': {
      const schedule = scheduleForPrompt(book, event.prompt)
      if (!schedule) return book
      const schedules = new Map(book.schedules)
      if (schedule.recurring) schedules.set(schedule.id, { ...schedule, lastRunAt: at })
      else schedules.delete(schedule.id)
      return withSchedules(book, schedules)
    }
    case 'process-exit':
      return clearSchedules(book)
    default:
      return book
  }
}

/** The process is gone or replaced: its schedules died with it. */
export function clearSchedules(book: ScheduleBook): ScheduleBook {
  return book.schedules.size === 0 && book.calls.size === 0 ? book : EMPTY_SCHEDULE_BOOK
}

/** Still set at `now`: a recurring one past its max age is the CLI's to drop. */
export function isScheduleLive(s: AgentSchedule, now: number): boolean {
  return s.expiresAt === null || now < s.expiresAt
}

/** The schedules still set at `now`, in the order the chat learned of them. */
export function liveSchedules(book: ScheduleBook, now: number): AgentSchedule[] {
  return [...book.schedules.values()].filter((s) => isScheduleLive(s, now))
}

/**
 * When it runs next (ms), as far as the chat can tell: the CLI's first run until
 * then; after it, the cron expression's next match in this machine's local time
 * (the CLI's own clock — a remote computer's zone may differ; the CLI may also
 * run a recurring job a little late). A one-shot past its run waits for the
 * agent to be free: its run time is kept. Null: the expression is not one this
 * reads.
 */
export function nextScheduleRun(s: AgentSchedule, now: number): number | null {
  if (!s.recurring) return s.firstRunAt ?? nextCronMatch(s.cron, s.createdAt)
  if (s.firstRunAt !== null && s.lastRunAt === null && s.firstRunAt > now) return s.firstRunAt
  return nextCronMatch(s.cron, now)
}

// ---- Cron expressions -------------------------------------------------------

interface CronField {
  any: boolean
  values: Set<number>
}

const FIELD_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7]
]

function parseField(expr: string, [min, max]: readonly [number, number]): CronField | null {
  const values = new Set<number>()
  for (const part of expr.split(',')) {
    const m = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part)
    if (!m) return null
    const step = m[4] !== undefined ? Number(m[4]) : 1
    if (step < 1) return null
    let lo: number
    let hi: number
    if (m[1] === '*') {
      lo = min
      hi = max
    } else {
      lo = Number(m[2])
      hi = m[3] !== undefined ? Number(m[3]) : m[4] !== undefined ? max : lo
    }
    if (lo < min || hi > max || lo > hi) return null
    for (let v = lo; v <= hi; v += step) values.add(v)
  }
  return { any: expr === '*', values }
}

/**
 * The first minute strictly after `after` (ms) that the 5-field expression
 * matches, in local time; null when it is not one or matches nothing within
 * ~5 years. Day of month and day of week: either matches when both are
 * restricted (cron's rule); 7 is Sunday too.
 */
export function nextCronMatch(expression: string, after: number): number | null {
  const parts = expression.trim().split(/\s+/)
  if (parts.length !== 5) return null
  const fields = parts.map((p, i) => parseField(p, FIELD_RANGES[i]!))
  if (fields.some((f) => f === null)) return null
  const [minute, hour, dom, month, dow] = fields as CronField[]
  if (dow!.values.has(7)) dow!.values.add(0)
  const minutes = [...minute!.values].sort((a, b) => a - b)
  const hours = [...hour!.values].sort((a, b) => a - b)
  const start = new Date(after)
  start.setSeconds(0, 0)
  start.setMinutes(start.getMinutes() + 1)
  const day = new Date(start.getFullYear(), start.getMonth(), start.getDate())
  for (let i = 0; i < 366 * 5; i++) {
    const dayMatches = (() => {
      if (!month!.values.has(day.getMonth() + 1)) return false
      const domOk = dom!.values.has(day.getDate())
      const dowOk = dow!.values.has(day.getDay())
      if (dom!.any || dow!.any) return dom!.any ? dowOk : domOk
      return domOk || dowOk
    })()
    if (dayMatches) {
      for (const h of hours) {
        for (const m of minutes) {
          const t = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m).getTime()
          if (t >= start.getTime()) return t
        }
      }
    }
    day.setDate(day.getDate() + 1)
  }
  return null
}

/** By `schedules` (never changed once a fold returned it). */
const scheduleListCache = new WeakMap<
  ReadonlyMap<string, AgentSchedule>,
  readonly AgentSchedule[]
>()

/**
 * The schedules set, in the order the chat learned of them (the same list for
 * the same map, so a render reading it stays memoized). A recurring one past its
 * max age is still in it: {@link isScheduleLive} tells.
 */
export function selectSchedules(state: { schedules: ScheduleBook }): readonly AgentSchedule[] {
  const map = state.schedules.schedules
  const cached = scheduleListCache.get(map)
  if (cached) return cached
  const list = [...map.values()]
  scheduleListCache.set(map, list)
  return list
}
