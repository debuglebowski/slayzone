import { z } from 'zod'

/**
 * Agent reports (docs/plans/spaces-and-views.md, phase 1): what `slay report` stores
 * on a task. SlayZone stays dumb: it keeps every report and derives the lists (open
 * asks, todos, the headline) from them. It never ranks, routes or decides.
 *
 * - `note`: a status line while working.
 * - `done`: finished, ready for the user to review. `waiting`: paused on something that
 *   clears up by itself (CI, a build, another task). `blocked`: stuck until someone
 *   steps in (access, a broken environment). With `note` these are the status reports:
 *   the newest is the task's headline.
 * - `ask`: a short question with optional context, options and artifact references.
 *   It stays open until the first `answer` naming it (`ref`). Later answers are refused.
 * - `todo`: the agent's own work list; `item` is the todo's id, the last state wins.
 * - `answer` / `forward`: name an ask in `ref`. Anyone may answer; an orchestrator
 *   forwards to pass the ask on to the user.
 * - `handoff`: the user hands an ask to an agent (`payload.to`: its task) to answer.
 * - Any other type is kept and shown as-is.
 */
export const REPORT_TYPES = [
  'note',
  'done',
  'waiting',
  'blocked',
  'ask',
  'todo',
  'answer',
  'forward',
  'handoff'
] as const
export type KnownReportType = (typeof REPORT_TYPES)[number]
/** The reports that set a task's headline (its newest one). */
export const STATUS_REPORT_TYPES = ['note', 'done', 'waiting', 'blocked'] as const
export type StatusReportType = (typeof STATUS_REPORT_TYPES)[number]
export const isStatusReportType = (type: string): type is StatusReportType =>
  (STATUS_REPORT_TYPES as readonly string[]).includes(type)
const STATUS_LABEL: Record<StatusReportType, string> = {
  note: '',
  done: 'Done',
  waiting: 'Waiting',
  blocked: 'Blocked'
}
/** A status report as one line (a card, the sidebar): `Done: …`, a note as is. */
export function statusLine(type: string, text: string): string {
  const label = isStatusReportType(type) ? STATUS_LABEL[type] : ''
  return label ? `${label}: ${text}` : text
}
/**
 * The report types that close an agent's turn: a status (`note`, and the `done` /
 * `waiting` / `blocked` statuses) or a question for the user (`ask`). An agent that ends
 * a turn in a task without one is told once, by its Stop hook, to report
 * (`@slayzone/terminal-contracts` agent-stop-gate.ts).
 */
export const TURN_CLOSING_REPORT_TYPES = [...STATUS_REPORT_TYPES, 'ask'] as const
export type TurnClosingReportType = (typeof TURN_CLOSING_REPORT_TYPES)[number]
export const TODO_STATES = ['open', 'doing', 'done'] as const
export type TodoState = (typeof TODO_STATES)[number]

export type ReportAuthorType = 'agent' | 'user' | 'hook'
export interface ReportAuthor {
  type: ReportAuthorType
  /** The agent id (`SLAYZONE_AGENT_ID`) or the hub user id; null when unknown. */
  id: string | null
}

export interface AskOption {
  title: string
  description?: string
}

export interface TaskReport {
  id: string
  taskId: string
  type: string
  text: string | null
  /** The ask an `answer` / `forward` names. */
  ref: string | null
  /** A todo's own id. */
  item: string | null
  payload: Record<string, unknown> | null
  author: ReportAuthor
  createdAt: string
}

const reportType = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .regex(/^[a-z][a-z0-9_-]*$/, 'type: lowercase letters, digits, - and _')
const optionInput = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(1000).optional()
})

/** What a writer sends (`slay report`, REST, the app). Type-specific rules: {@link checkReportInput}. */
export const reportInput = z.object({
  type: reportType,
  text: z.string().trim().max(4000).optional(),
  context: z.string().trim().max(8000).optional(),
  options: z.array(optionInput).max(12).optional(),
  artifacts: z.array(z.string().trim().min(1).max(500)).max(20).optional(),
  item: z.string().trim().min(1).max(200).optional(),
  state: z.enum(TODO_STATES).optional(),
  ref: z.string().trim().min(1).max(64).optional(),
  payload: z.record(z.string(), z.unknown()).optional()
})
export type ReportInput = z.infer<typeof reportInput>

/** The rules {@link reportInput}'s shape cannot say. Returns an error message, or null. */
export function checkReportInput(input: ReportInput): string | null {
  switch (input.type) {
    case 'note':
    case 'done':
    case 'waiting':
    case 'blocked':
      return input.text ? null : `a ${input.type} report needs text`
    case 'ask':
      return input.text ? null : 'an ask needs a question (text)'
    case 'todo':
      if (!input.text && !input.item) return 'a todo needs text or an item id'
      return null
    case 'answer':
      if (!input.ref) return 'an answer needs the ask it answers (ref)'
      return input.text ? null : 'an answer needs text'
    case 'forward':
      return input.ref ? null : 'a forward needs the ask it forwards (ref)'
    case 'handoff':
      if (!input.ref) return 'a handoff needs the ask it hands over (ref)'
      return typeof input.payload?.to === 'string' && input.payload.to
        ? null
        : 'a handoff needs the task it goes to (payload.to)'
    default:
      return input.text || input.payload ? null : 'a report needs text or a payload'
  }
}

/** The stored payload for an input: the type-specific fields, nothing else. */
export function reportPayload(input: ReportInput): Record<string, unknown> | null {
  const p: Record<string, unknown> = { ...(input.payload ?? {}) }
  if (input.context) p.context = input.context
  if (input.options?.length) p.options = input.options
  if (input.artifacts?.length) p.artifacts = input.artifacts
  if (input.state) p.state = input.state
  return Object.keys(p).length ? p : null
}

export interface DerivedAsk {
  id: string
  taskId: string
  question: string
  context: string | null
  options: AskOption[]
  artifacts: string[]
  author: ReportAuthor
  createdAt: string
  answer: { text: string; author: ReportAuthor; createdAt: string } | null
  /** When an orchestrator passed it on to the user (the latest forward). */
  forwardedAt: string | null
  /** `hook`: the agent asked with its own tool (answer it in the agent). */
  source: string | null
  /** The task whose agent the user handed it to (the latest handoff), if any. */
  handedTo: string | null
}

export interface DerivedTodo {
  item: string
  text: string
  state: TodoState
  updatedAt: string
}

export interface DerivedReports {
  /** The newest status report (note, done, waiting or blocked). */
  headline: TaskReport | null
  /** Every ask, oldest first. Open ones have `answer: null`. */
  asks: DerivedAsk[]
  /** One per todo id, in the order each was first reported. */
  todos: DerivedTodo[]
}

/**
 * What a board card shows of one task's reports (`reports.digest`, the view's Tasks
 * panel): the newest note, the open asks and the todos done of total.
 */
export interface TaskReportDigest {
  taskId: string
  /** The newest status report's text (the task's headline). */
  note: string | null
  noteAt: string | null
  /**
   * Its type: note, done, waiting or blocked (null with no headline). Absent from a
   * hub older than v0.47: read it as a note.
   */
  noteType?: StatusReportType | null
  /** Asks with no answer yet. */
  openAsks: number
  todosDone: number
  todosTotal: number
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)

function optionsOf(v: unknown): AskOption[] {
  if (!Array.isArray(v)) return []
  return v.flatMap((o) => {
    const title = str((o as { title?: unknown })?.title)
    if (!title) return []
    const description = str((o as { description?: unknown })?.description)
    return [description ? { title, description } : { title }]
  })
}

/** Derive the lists a task's reports imply. `reports` in any order. */
export function deriveReports(reports: readonly TaskReport[]): DerivedReports {
  const sorted = [...reports].sort((a, b) =>
    a.createdAt === b.createdAt ? a.id.localeCompare(b.id) : a.createdAt.localeCompare(b.createdAt)
  )
  let headline: TaskReport | null = null
  const asks = new Map<string, DerivedAsk>()
  const todos = new Map<string, DerivedTodo>()
  // Asks first: a reply in the same millisecond as its ask must still find it.
  for (const r of sorted.filter((x) => x.type === 'ask')) {
    if (r.type === 'ask') {
      asks.set(r.id, {
        id: r.id,
        taskId: r.taskId,
        question: r.text ?? '',
        context: str(r.payload?.context),
        options: optionsOf(r.payload?.options),
        artifacts: Array.isArray(r.payload?.artifacts)
          ? (r.payload!.artifacts as unknown[]).filter((a): a is string => typeof a === 'string')
          : [],
        author: r.author,
        createdAt: r.createdAt,
        answer: null,
        forwardedAt: null,
        source: str(r.payload?.source),
        handedTo: null
      })
    }
  }
  for (const r of sorted) {
    if (isStatusReportType(r.type)) headline = r
    else if (r.type === 'answer' && r.ref) {
      const ask = asks.get(r.ref)
      if (ask && !ask.answer)
        ask.answer = {
          text: r.text ?? '',
          author: r.author,
          createdAt: r.createdAt
        }
    } else if (r.type === 'forward' && r.ref) {
      const ask = asks.get(r.ref)
      if (ask) {
        ask.forwardedAt = r.createdAt
        // Passed on to the user: no agent has it any more.
        ask.handedTo = null
      }
    } else if (r.type === 'handoff' && r.ref) {
      const ask = asks.get(r.ref)
      if (ask) ask.handedTo = str(r.payload?.to)
    } else if (r.type === 'todo') {
      const item = r.item ?? r.text ?? r.id
      const prev = todos.get(item)
      const state = (TODO_STATES as readonly string[]).includes(String(r.payload?.state))
        ? (r.payload!.state as TodoState)
        : (prev?.state ?? 'open')
      todos.set(item, {
        item,
        text: r.text ?? prev?.text ?? item,
        state,
        updatedAt: r.createdAt
      })
    }
  }
  return { headline, asks: [...asks.values()], todos: [...todos.values()] }
}

/** The text delivered into the asking agent's session when its ask is answered. */
/** The message an agent gets when the user hands it an ask (✦ Send to agent). */
export function handoffMessage(
  ask: { id: string; question: string; context: string | null },
  from: { taskId: string; title: string }
): string {
  return [
    `Can you answer this question from the task “${from.title}” (task:${from.taskId})?`,
    `“${ask.question}”${ask.context ? ` — ${ask.context}` : ''}`,
    `Answer it with: slay report answer "<answer>" --ask ${ask.id} --task ${from.taskId}`,
    'or pass it back to the user with: slay report forward --ask ' +
      `${ask.id} --task ${from.taskId}`
  ].join('\n')
}

export function answerMessage(ask: { id: string; question: string }, answer: string): string {
  return `Answer to your question “${ask.question}” (ask ${ask.id.slice(0, 8)}): ${answer}`
}
