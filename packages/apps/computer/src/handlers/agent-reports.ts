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
 * Asks are no longer derived from hooks (AskUserQuestion, permission prompts, plan
 * approval, MCP elicitation): the agent's own session shows them, and the agent's
 * state says it waits on the user.
 *
 * Tool inputs and messages stay on the computer as hooks; only these reports cross to
 * the hub, which validates each against `ReportInput` (`@slayzone/task-contracts`).
 */
import { replyLine } from '@slayzone/task-contracts'
import type { ResolvedAgentHook } from '@slayzone/terminal-contracts'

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

/** What this computer remembers between one agent's hooks. */
export interface HookReportsMemory {
  todos: TodoMemory
  replies: Map<string, LastReply>
  now: () => number
}

export function createHookReportsMemory(opts: { now?: () => number } = {}): HookReportsMemory {
  return { todos: new Map(), replies: new Map(), now: opts.now ?? Date.now }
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
  const text = typeof message === 'string' ? replyLine(message) : null
  if (!text) return []
  const at = memory.now()
  const last = memory.replies.get(hook.taskId)
  if (last && last.text === text && last.event !== hook.hookEvent && at - last.at < SAME_TURN_MS)
    return []
  memory.replies.delete(hook.taskId)
  memory.replies.set(hook.taskId, { text, event: hook.hookEvent, at })
  while (memory.replies.size > MAX_REPLY_TASKS)
    memory.replies.delete(memory.replies.keys().next().value!)
  return [{ type: 'reply', text }]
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
