/**
 * Agent reports derived from hooks, on the computer (docs/plans/spaces-and-views.md,
 * phase 1). Written without the agent running `slay report`:
 *
 * - Claude `TodoWrite` (PreToolUse) → one `todo` per item whose state changed since the
 *   last list this computer saw for the task (the tool sends the whole list each time).
 * - The end of a main agent's turn → one `reply`: the first line of its last message
 *   (Claude's and Codex's `Stop` hook `last_assistant_message`, Codex's notify
 *   `agent-turn-complete` `last-assistant-message`), as `replyLine` (task-contracts)
 *   makes it: markdown stripped, clipped to `REPLY_MAX` characters. A subagent's stop (`SubagentStop`, or a hook naming an
 *   `agent_id`) is not the task's reply. With a `note`, the newest reply is the task's
 *   status line.
 *
 * A chat agent (`claude-chat`, `codex-chat`) runs no SlayZone hooks: its runtime owns
 * the session and reads the CLI's stream itself. The same two reports come from that
 * stream instead (`reportsFromChatEvent`): a TodoWrite tool call, and at a main turn's
 * end (`result`) its last message — Claude's result text, else (Codex, whose result has
 * none) the turn's last main-agent message.
 *
 * Asks are no longer derived from hooks (AskUserQuestion, permission prompts, plan
 * approval, MCP elicitation): the agent's own session shows them, and the agent's
 * state says it waits on the user.
 *
 * Tool inputs and messages stay on the computer as hooks; only these reports cross to
 * the hub, which validates each against `ReportInput` (`@slayzone/task-contracts`).
 */
import { replyLine } from '@slayzone/task-contracts'
import type { AgentEvent, ResolvedAgentHook } from '@slayzone/terminal-contracts'

/** A `ReportInput` (task-contracts), as far as this side builds one. */
export interface HookReport {
  type: 'todo' | 'reply'
  text?: string
  item?: string
  state?: 'open' | 'doing' | 'done'
  payload?: Record<string, unknown>
}

type TodoState = NonNullable<HookReport['state']>
const TODO_STATE: Record<string, TodoState> = {
  pending: 'open',
  in_progress: 'doing',
  completed: 'done'
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** What this computer last saw of each task's todo list: item → state. */
export type TodoMemory = Map<string, Map<string, TodoState>>

/** Each task's last reply: one turn told by two hooks (Codex) replies once. */
interface LastReply {
  text: string
  event: string
  at: number
}

/** What this computer remembers between one agent's hooks (or chat events). */
export interface HookReportsMemory {
  todos: TodoMemory
  replies: Map<string, LastReply>
  /** Each chat tab's last main-agent message in its running turn. */
  turnText: Map<string, string>
  now: () => number
}

export function createHookReportsMemory(opts: { now?: () => number } = {}): HookReportsMemory {
  return { todos: new Map(), replies: new Map(), turnText: new Map(), now: opts.now ?? Date.now }
}

function todosFrom(input: unknown, taskId: string, memory: TodoMemory): HookReport[] {
  const todos = (input as { todos?: unknown })?.todos
  if (!Array.isArray(todos)) return []
  const seen = memory.get(taskId) ?? new Map<string, TodoState>()
  const out: HookReport[] = []
  for (const t of todos) {
    const text = str((t as { content?: unknown })?.content)
    const state = TODO_STATE[String((t as { status?: unknown })?.status)]
    if (!text || !state) continue
    const item = clip(text, 200)
    if (seen.get(item) === state) continue
    seen.set(item, state)
    out.push({ type: 'todo', text: clip(text, 4000), item, state, payload: { source: 'hook' } })
  }
  memory.set(taskId, seen)
  return out
}

// ── Reply: the agent's last message at turn end ─────────────────────────────

/** Two turn-end hooks with the same message this close together are one turn. */
const SAME_TURN_MS = 60_000
/** Tasks whose last reply is remembered at most. */
const MAX_REPLY_TASKS = 500

/** Hooks that end a main agent's turn, per agent. */
const TURN_END: Partial<Record<ResolvedAgentHook['agentId'], ReadonlySet<string>>> = {
  'claude-code': new Set(['Stop']),
  codex: new Set(['Stop', 'agent-turn-complete'])
}

function replyFrom(
  hook: ResolvedAgentHook,
  raw: Record<string, unknown>,
  memory: HookReportsMemory
): HookReport[] {
  if (!TURN_END[hook.agentId]?.has(hook.hookEvent) || !hook.taskId) return []
  // A subagent's hooks name it; only the main agent's turn is the task's reply.
  if (str(raw.agent_id)) return []
  const message = raw.last_assistant_message ?? raw['last-assistant-message']
  return typeof message === 'string' ? reply(hook.taskId, message, hook.hookEvent, memory) : []
}

/** The task's reply for a turn-end `message`, once per turn (`event`: what ended it). */
function reply(
  taskId: string,
  message: string,
  event: string,
  memory: HookReportsMemory
): HookReport[] {
  const text = replyLine(message)
  if (!text) return []
  const at = memory.now()
  const last = memory.replies.get(taskId)
  if (last && last.text === text && last.event !== event && at - last.at < SAME_TURN_MS) return []
  remember(memory.replies, taskId, { text, event, at })
  return [{ type: 'reply', text }]
}

/** Set `key` as the newest entry, keeping at most `MAX_REPLY_TASKS`. */
function remember<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key)
  map.set(key, value)
  while (map.size > MAX_REPLY_TASKS) map.delete(map.keys().next().value!)
}

/** The reports a hook implies (none for most hooks). */
export function reportsFromHook(hook: ResolvedAgentHook, memory: HookReportsMemory): HookReport[] {
  if (!hook.taskId) return []
  const raw = hook.raw as Record<string, unknown> | undefined
  if (!raw || typeof raw !== 'object') return []
  if (
    hook.agentId === 'claude-code' &&
    hook.hookEvent === 'PreToolUse' &&
    raw.tool_name === 'TodoWrite'
  )
    return todosFrom(raw.tool_input, hook.taskId, memory.todos)
  return replyFrom(hook, raw, memory)
}

// ── Chat agents: the same reports, from the runtime's saved stream events ───────

/** Where a chat event comes from. */
export interface ChatEventOrigin {
  taskId: string
  tabId: string
}

/**
 * The reports a chat agent's SAVED event implies (none for most). `at`: the task and
 * tab the event belongs to. Only the main agent's turn makes the task's reply: a
 * subagent's message or result names its parent tool call.
 */
export function reportsFromChatEvent(
  event: AgentEvent,
  at: ChatEventOrigin,
  memory: HookReportsMemory
): HookReport[] {
  switch (event.kind) {
    case 'tool-call':
      return event.name === 'TodoWrite' ? todosFrom(event.input, at.taskId, memory.todos) : []
    case 'user-message':
      // A message taken into the running turn is part of it; any other starts a turn
      // (or is replayed history, which no reply comes from).
      if (!event.joinsTurn) memory.turnText.delete(at.tabId)
      return []
    case 'assistant-text':
      if (!event.parentToolUseId && event.text.trim())
        remember(memory.turnText, at.tabId, event.text)
      return []
    case 'result': {
      if (event.parentToolUseId) return []
      const last = memory.turnText.get(at.tabId)
      memory.turnText.delete(at.tabId)
      // A failed or stopped turn has no answer to report.
      if (event.isError || event.subtype === 'interrupted') return []
      const message = event.text?.trim() ? event.text : last
      return message ? reply(at.taskId, message, event.kind, memory) : []
    }
    default:
      return []
  }
}
