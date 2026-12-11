import { z } from 'zod'

/**
 * Agent reports (`task_reports`, migration v232): short lines stored on a task.
 * SlayZone keeps every report and derives the headline and the todos from them; it
 * never ranks, routes or decides.
 *
 * Written now:
 * - `note`: an optional progress line an agent posts during a long turn
 *   (`slay report note`), or one the user adds. Never required.
 * - `reply`: the first line of the agent's last message when its turn ends, written by
 *   the agent's own hook (Claude's `Stop`, Codex's notify) as author `hook`.
 * - `todo`: the agent's own work list, mirrored from its TodoWrite hook (author
 *   `hook`); `item` is the todo's id, the last state wins.
 *
 * The newest `note` or `reply` is the task's headline (its status line).
 *
 * Stored by v0.46 and older, kept and read as-is (Activity, the Timeline), never
 * written now: `done` / `blocked` (still a headline when newest, with their label),
 * and the asks — `ask`, `answer`, `forward`, `handoff` (an `answer` / `forward` /
 * `handoff` names its ask in `ref`). Any other stored type is shown as-is.
 */
export const REPORT_TYPES = ['note', 'reply', 'todo'] as const
export type KnownReportType = (typeof REPORT_TYPES)[number]

export type ReportAuthorType = 'agent' | 'user' | 'hook'

/**
 * What each author may write: an agent or the user a `note`; an agent's hook its
 * turn-end `reply` and its `todo`s. Anything else is refused ({@link checkReportInput}).
 */
const WRITABLE: Record<ReportAuthorType, readonly KnownReportType[]> = {
  agent: ['note'],
  user: ['note'],
  hook: ['reply', 'todo']
}

/**
 * The reports that set a task's headline (its newest one): `note` and `reply`, and the
 * `done` / `blocked` rows older releases stored.
 */
export const STATUS_REPORT_TYPES = ['note', 'reply', 'done', 'blocked'] as const
export type StatusReportType = (typeof STATUS_REPORT_TYPES)[number]
export const isStatusReportType = (type: string): type is StatusReportType =>
  (STATUS_REPORT_TYPES as readonly string[]).includes(type)
const STATUS_LABEL: Record<StatusReportType, string> = {
  note: '',
  reply: '',
  done: 'Done',
  blocked: 'Blocked'
}
/** A status report as one line (a card, the sidebar): `Done: …` (a stored legacy row), a note or reply as is. */
export function statusLine(type: string, text: string): string {
  const label = isStatusReportType(type) ? STATUS_LABEL[type] : ''
  return label ? `${label}: ${text}` : text
}

/**
 * Report types `slay report` had before v0.47, and what to do instead. Written to
 * an older CLI (or app) that still sends one, so the refusal says where to go.
 */
const REMOVED_REPORT_TYPES: Record<string, string> = {
  done: 'set the task to review instead: slay tasks update --status review',
  blocked:
    'waiting on another task: slay tasks blockers --add <task> [--until <state>]; on CI or a time: slay tasks snooze --until <time>; otherwise ask in your own session',
  ask: 'ask in your own session (chat or terminal); an orchestrator answers with slay agent send',
  answer: 'answer the agent in its session: slay agent send --task <task> "<answer>"',
  forward: 'answer the agent in its session: slay agent send --task <task> "<answer>"',
  handoff: 'send the agent a message: slay agent send --task <task> "<text>"',
  todo: 'todos come from your own todo tool (TodoWrite); there is no slay report todo',
  wait: 'wait for the tasks you control with: slay agent wait --controlled'
}

/** For a report type that was removed, the one-line pointer to its replacement; else null. */
export function removedReportTypeHint(type: string): string | null {
  return REMOVED_REPORT_TYPES[type] ?? null
}

export const TODO_STATES = ['open', 'doing', 'done'] as const
export type TodoState = (typeof TODO_STATES)[number]

export interface ReportAuthor {
  type: ReportAuthorType
  /** The agent id (`SLAYZONE_AGENT_ID`) or the hub user id; null when unknown. */
  id: string | null
}

export interface TaskReport {
  id: string
  taskId: string
  type: string
  text: string | null
  /** A legacy row's ask (an `answer` / `forward` / `handoff` names one); null otherwise. */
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

/**
 * What a writer sends (`slay report note`, REST, the app's `reports.add`, a computer's
 * hooks). Who may write which type: {@link checkReportInput}.
 */
export const reportInput = z.object({
  type: reportType,
  text: z.string().trim().max(4000).optional(),
  item: z.string().trim().min(1).max(200).optional(),
  state: z.enum(TODO_STATES).optional(),
  payload: z.record(z.string(), z.unknown()).optional()
})
export type ReportInput = z.infer<typeof reportInput>

/**
 * The rules {@link reportInput}'s shape cannot say, for a report by `author`: the type is
 * one this author may write (a removed type names its replacement), with its fields.
 * Returns an error message, or null.
 */
export function checkReportInput(input: ReportInput, author: ReportAuthorType): string | null {
  if (!(WRITABLE[author] as readonly string[]).includes(input.type)) {
    const hint = removedReportTypeHint(input.type)
    if (hint) return `slay report ${input.type} was removed: ${hint}`
    return author === 'hook'
      ? `a hook cannot write a ${input.type} report`
      : `only a note can be reported (slay report note "<text>"), not ${input.type}`
  }
  switch (input.type) {
    case 'todo':
      return input.text || input.item ? null : 'a todo needs text or an item id'
    default:
      return input.text ? null : `a ${input.type} report needs text`
  }
}

/** The stored payload for an input: the type-specific fields, nothing else. */
export function reportPayload(input: ReportInput): Record<string, unknown> | null {
  const p: Record<string, unknown> = { ...(input.payload ?? {}) }
  if (input.state) p.state = input.state
  return Object.keys(p).length ? p : null
}

export interface DerivedTodo {
  item: string
  text: string
  state: TodoState
  updatedAt: string
}

export interface DerivedReports {
  /** The newest status report (`note` or `reply`, or a legacy `done` / `blocked`). */
  headline: TaskReport | null
  /** One per todo id, in the order each was first reported. */
  todos: DerivedTodo[]
}

/**
 * What a board card shows of one task's reports (`reports.digest`, the view's Tasks
 * panel): the headline and the todos done of total.
 */
export interface TaskReportDigest {
  taskId: string
  /** The newest status report's text (the task's headline). */
  note: string | null
  noteAt: string | null
  /**
   * Its type (null with no headline): note or reply, or a legacy done / blocked.
   * Absent from a hub older than v0.47: read it as a note.
   */
  noteType?: StatusReportType | null
  todosDone: number
  todosTotal: number
}

/** Derive the headline and todos a task's reports imply. `reports` in any order. */
export function deriveReports(reports: readonly TaskReport[]): DerivedReports {
  const sorted = [...reports].sort((a, b) =>
    a.createdAt === b.createdAt ? a.id.localeCompare(b.id) : a.createdAt.localeCompare(b.createdAt)
  )
  let headline: TaskReport | null = null
  const todos = new Map<string, DerivedTodo>()
  for (const r of sorted) {
    if (isStatusReportType(r.type)) headline = r
    else if (r.type === 'todo') {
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
  return { headline, todos: [...todos.values()] }
}

/**
 * The `reply` text for an agent's last message at its turn end: its first non-empty
 * line, markdown markers stripped (leading `#`, `>`, list bullets, backticks, bold /
 * italic markers), whitespace collapsed, clipped to {@link REPLY_MAX} characters. Null
 * when nothing is left.
 */
export const REPLY_MAX = 300
export function replyLine(message: string): string | null {
  for (const raw of message.split(/\r?\n/)) {
    // A code fence (```ts) or a horizontal rule (---, ***, ___) says nothing.
    if (/^\s*(```|~~~)/.test(raw) || /^\s*([-*_])(\s*\1){2,}\s*$/.test(raw)) continue
    const line = raw
      .replace(/^\s*(?:(?:#{1,6}|>|[-*+]|\d+[.)])\s+)+/, '')
      .replace(/`+/g, '')
      .replace(/(\*\*|\*|~~)(?=\S)(.*?\S)\1/g, '$2')
      // `_` / `__` only around words: snake_case stays.
      .replace(/(^|\W)(__|_)(?=\S)(.*?\S)\2(?!\w)/g, '$1$3')
      .replace(/\s+/g, ' ')
      .trim()
    if (!line) continue
    return line.length > REPLY_MAX ? `${line.slice(0, REPLY_MAX - 1).trimEnd()}…` : line
  }
  return null
}
