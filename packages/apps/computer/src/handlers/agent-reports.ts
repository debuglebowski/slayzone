/**
 * Agent reports derived from hooks, on the computer (docs/plans/spaces-and-views.md,
 * phase 1). An agent's own questions, prompts and todo tools become reports without
 * the agent running `slay report`:
 *
 * - Claude `TodoWrite` (PreToolUse) → one `todo` per item whose state changed since the
 *   last list this computer saw for the task (the tool sends the whole list each time).
 * - Claude `AskUserQuestion` (PreToolUse) → one `ask` per question, keyed by the tool
 *   call (`payload.hookKey`); its PostToolUse → the `answer` the user gave in the agent.
 * - Claude's permission prompt (`PermissionRequest`) → an ask "Allow <tool>?", with the
 *   description the call gives itself where the tool has one (Bash, Task) — never the
 *   call's arguments. MCP elicitation (`Elicitation`) → an ask with the server's message.
 *   Both are answered in the agent's own session; the ask closes by itself when the
 *   agent moves on: the tool ran ("Allowed"), the elicitation got its result
 *   ("Accepted", "Declined", "Canceled"), or the same agent went on to anything else —
 *   a next tool call, a new prompt, the end of its turn or session ("Moved on"). An
 *   agent that exits closes what it left open on the hub (`closeHookAsksOfTab`).
 *
 * Tool inputs stay on the computer as hooks; only these reports cross to the hub, which
 * validates each against `ReportInput` (`@slayzone/task-contracts`). Each hook ask
 * names its tab (`payload.tabId`), so the hub knows whose agent left it open.
 */
import type { ResolvedAgentHook } from '@slayzone/terminal-contracts'

/** A `ReportInput` (task-contracts), as far as this side builds one. */
export interface HookReport {
  type: 'todo' | 'ask' | 'answer'
  text?: string
  context?: string
  options?: { title: string; description?: string }[]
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

/** A native prompt (permission, elicitation) the agent still shows. */
interface OpenPrompt {
  hookKey: string
  kind: 'permission' | 'elicitation'
  /** The tool a permission is for. */
  tool?: string
  elicitationId?: string
}

/** Open native prompts per agent: `<task>\0<session>\0<main | subagent id>`. */
export type PromptMemory = Map<string, OpenPrompt[]>
/** Agents with open prompts kept at most (one killed without a last hook leaves its own). */
const MAX_PROMPT_AGENTS = 500

/** What this computer remembers between one agent's hooks. */
export interface HookReportsMemory {
  todos: TodoMemory
  prompts: PromptMemory
  /** Numbers hook keys of prompts whose hook carries no id of its own. */
  seq: number
}

export function createHookReportsMemory(): HookReportsMemory {
  return { todos: new Map(), prompts: new Map(), seq: 0 }
}

interface ToolHookRaw {
  tool_name?: unknown
  tool_use_id?: unknown
  tool_input?: unknown
  tool_response?: unknown
  agent_id?: unknown
  notification_type?: unknown
  mcp_server_name?: unknown
  message?: unknown
  elicitation_id?: unknown
  action?: unknown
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

function questionsOf(input: unknown): Record<string, unknown>[] {
  const qs = (input as { questions?: unknown })?.questions
  return Array.isArray(qs)
    ? qs.filter((q): q is Record<string, unknown> => !!q && typeof q === 'object')
    : []
}

/** What every hook ask carries: who asked it, the key its answer names, its tab. */
const askPayload = (
  hook: ResolvedAgentHook,
  hookKey: string,
  extra: Record<string, unknown> = {}
): Record<string, unknown> => ({
  source: 'hook',
  hookKey,
  ...(hook.tabId ? { tabId: hook.tabId } : {}),
  ...extra
})

function asksFrom(hook: ResolvedAgentHook, input: unknown, key: string): HookReport[] {
  return questionsOf(input).flatMap((q, i) => {
    const question = str(q.question)
    if (!question) return []
    const options = Array.isArray(q.options)
      ? q.options.flatMap((o) => {
          const title = str((o as { label?: unknown })?.label)
          if (!title) return []
          const description = str((o as { description?: unknown })?.description)
          return [
            description
              ? { title: clip(title, 200), description: clip(description, 1000) }
              : { title: clip(title, 200) }
          ]
        })
      : []
    const header = str(q.header)
    return [
      {
        type: 'ask' as const,
        text: clip(question, 4000),
        ...(header ? { context: clip(header, 8000) } : {}),
        ...(options.length ? { options: options.slice(0, 12) } : {}),
        payload: askPayload(hook, `${key}#${i}`)
      }
    ]
  })
}

/** The answers AskUserQuestion returned, by question text (its tool_response shapes vary). */
function answersOf(response: unknown): Record<string, string> {
  const r = response as { answers?: unknown } | null
  const answers = r && typeof r === 'object' ? r.answers : null
  const out: Record<string, string> = {}
  if (answers && typeof answers === 'object' && !Array.isArray(answers))
    for (const [q, a] of Object.entries(answers as Record<string, unknown>)) {
      const text = Array.isArray(a) ? a.map(String).join(', ') : str(a)
      if (text) out[q] = text
    }
  return out
}

function answersFrom(input: unknown, response: unknown, key: string): HookReport[] {
  const byQuestion = answersOf(response)
  return questionsOf(input).flatMap((q, i) => {
    const question = str(q.question)
    const text = question ? byQuestion[question] : undefined
    return text
      ? [
          {
            type: 'answer' as const,
            text: clip(text, 4000),
            payload: { source: 'hook', hookKey: `${key}#${i}` }
          }
        ]
      : []
  })
}

// ── Native prompts: permission requests and MCP elicitation ─────────────────

/**
 * Tools whose input carries a short description the agent wrote for the user (Bash's
 * "Run the unit tests", Task's "Explore the codebase"). That description is all of the
 * input a permission ask shows; commands, paths and contents never leave the computer.
 */
const DESCRIBED_TOOLS: ReadonlySet<string> = new Set(['Bash', 'Task', 'Agent'])

/** Tools whose prompt is already an ask of its own (one per question). */
const OWN_ASKS: ReadonlySet<string> = new Set(['AskUserQuestion'])

/** The question a permission prompt asks. */
function permissionQuestion(tool: string): string {
  if (tool === 'ExitPlanMode') return 'Approve the plan?'
  // `mcp__github__create_issue` → `create_issue (github)`.
  const mcp = /^mcp__(.+?)__(.+)$/.exec(tool)
  return `Allow ${mcp ? `${mcp[2]} (${mcp[1]})` : tool}?`
}

const ELICITATION_RESULT: Record<string, string> = {
  accept: 'Accepted',
  decline: 'Declined',
  cancel: 'Canceled'
}

/** Hook events that prove an agent left whatever prompt it showed. */
const MOVES_ON: ReadonlySet<string> = new Set([
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'UserPromptSubmit',
  'Stop',
  'SubagentStop'
])
/** Hook events that end every prompt of the session, whichever agent showed it. */
const SESSION_OVER: ReadonlySet<string> = new Set(['SessionEnd', 'SessionStart'])

const answerFor = (prompt: OpenPrompt, text: string): HookReport => ({
  type: 'answer',
  text,
  payload: { source: 'hook', hookKey: prompt.hookKey }
})

function nativePrompts(
  hook: ResolvedAgentHook,
  raw: ToolHookRaw,
  memory: HookReportsMemory
): HookReport[] {
  const session = hook.sessionId ?? 'session'
  const agent = str(raw.agent_id) ?? 'main'
  const prefix = `${hook.taskId}\0${session}\0`
  const key = `${prefix}${agent}`
  const event = hook.hookEvent
  const tool = str(raw.tool_name)
  const out: HookReport[] = []

  // Close what this hook proves the agent moved on from.
  const close = (k: string, text: (p: OpenPrompt) => string): void => {
    for (const p of memory.prompts.get(k) ?? []) out.push(answerFor(p, text(p)))
    memory.prompts.delete(k)
  }
  if (SESSION_OVER.has(event)) {
    for (const k of [...memory.prompts.keys()]) if (k.startsWith(prefix)) close(k, () => 'Moved on')
  } else if (event === 'ElicitationResult') {
    const id = str(raw.elicitation_id)
    const open = memory.prompts.get(key) ?? []
    const done = open.filter((p) => p.kind === 'elicitation' && (!id || p.elicitationId === id))
    for (const p of done)
      out.push(answerFor(p, ELICITATION_RESULT[String(raw.action)] ?? 'Answered'))
    const rest = open.filter((p) => !done.includes(p))
    if (rest.length) memory.prompts.set(key, rest)
    else memory.prompts.delete(key)
  } else if (
    MOVES_ON.has(event) ||
    (event === 'Notification' && raw.notification_type === 'idle_prompt')
  ) {
    close(key, (p) =>
      event === 'PostToolUse' && p.kind === 'permission' && p.tool === tool ? 'Allowed' : 'Moved on'
    )
  }

  // A new prompt.
  if (event === 'PermissionRequest' && tool && !OWN_ASKS.has(tool)) {
    const open = memory.prompts.get(key) ?? []
    // One dialog may fire the hook more than once: one ask per dialog.
    if (open.some((p) => p.kind === 'permission' && p.tool === tool)) return out
    const id = str(raw.tool_use_id) ?? `p${++memory.seq}`
    const prompt: OpenPrompt = { hookKey: `${session}:permission:${id}`, kind: 'permission', tool }
    const input = raw.tool_input as { description?: unknown } | undefined
    const description = DESCRIBED_TOOLS.has(tool) ? str(input?.description) : null
    out.push({
      type: 'ask',
      text: clip(permissionQuestion(tool), 4000),
      ...(description ? { context: clip(description, 300) } : {}),
      payload: askPayload(hook, prompt.hookKey, { prompt: 'permission', tool })
    })
    memory.prompts.set(key, [...open, prompt])
  } else if (event === 'Elicitation') {
    const server = str(raw.mcp_server_name)
    const message = str(raw.message)
    const elicitationId = str(raw.elicitation_id) ?? undefined
    const prompt: OpenPrompt = {
      hookKey: `${session}:elicitation:${elicitationId ?? `e${++memory.seq}`}`,
      kind: 'elicitation',
      elicitationId
    }
    out.push({
      type: 'ask',
      text: clip(message ?? `${server ?? 'An MCP server'} asks for input`, 4000),
      ...(server ? { context: `From the MCP server ${clip(server, 200)}` } : {}),
      payload: askPayload(hook, prompt.hookKey, {
        prompt: 'elicitation',
        ...(server ? { server } : {})
      })
    })
    memory.prompts.set(key, [...(memory.prompts.get(key) ?? []), prompt])
  }
  for (const k of memory.prompts.keys()) {
    if (memory.prompts.size <= MAX_PROMPT_AGENTS) break
    memory.prompts.delete(k)
  }
  return out
}

/** The reports a hook implies (none for most hooks). */
export function reportsFromHook(hook: ResolvedAgentHook, memory: HookReportsMemory): HookReport[] {
  if (!hook.taskId || hook.agentId !== 'claude-code') return []
  const raw = hook.raw as ToolHookRaw | undefined
  if (!raw || typeof raw !== 'object') return []
  const tool = raw.tool_name
  const key = `${hook.sessionId ?? 'session'}:${str(raw.tool_use_id) ?? 'call'}`
  const out = nativePrompts(hook, raw, memory)
  if (tool === 'TodoWrite' && hook.hookEvent === 'PreToolUse')
    out.push(...todosFrom(raw.tool_input, hook.taskId, memory.todos))
  else if (tool === 'AskUserQuestion' && hook.hookEvent === 'PreToolUse')
    out.push(...asksFrom(hook, raw.tool_input, key))
  else if (tool === 'AskUserQuestion' && hook.hookEvent === 'PostToolUse')
    out.push(...answersFrom(raw.tool_input, raw.tool_response, key))
  return out
}
