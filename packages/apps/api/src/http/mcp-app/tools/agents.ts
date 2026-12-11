import { z } from 'zod'
import type { ChatPromptView } from '@slayzone/task-terminals/prompt-answers'
import { count, defineTool, reply, resolveTask, ToolFailure, type AppToolContext } from '../kit'

/**
 * Agents: see them, read them, start them, talk to them, answer them, stop their turn,
 * pause them, change their settings. Every agent here is a task's main agent, named by
 * its task; each call is the route `slay agent …` / `slay chat …` uses. Ending
 * (killing) an agent is deliberately not offered: pause covers it.
 */

const taskRef = z
  .string()
  .min(1)
  .describe("The agent's task: words from its title, or its id (a prefix is enough)")

interface AgentRow {
  taskId: string
  taskTitle: string
  taskStatus: string
  projectName: string
  mode: string
  state: string
  waitingForYou: boolean
  backgroundJobs: number
  lastOutputAt: string | null
}

interface AgentStatus {
  kind: 'chat' | 'pty'
  mode: string
  state: string
  turnOpen: boolean
  pendingPrompts: number
}

type PromptView = ChatPromptView

const MAX_TRANSCRIPT = 6000

/** A chat agent's permission modes (terminal-contracts `chatModesForMode`). */
const permissionMode = z
  .string()
  .optional()
  .describe(
    'How much it may do without asking. Claude: plan, ask, auto-accept, auto, bypass. Codex: approval-required, auto-accept-edits, full-access'
  )

const stateWords = (s: AgentStatus): string => {
  if (s.pendingPrompts > 0) return 'waiting for your answer'
  if (s.state === 'not-spawned' || s.state === 'dead') return 'not running'
  if (s.state === 'hibernated') return 'paused'
  if (s.turnOpen || s.state === 'running') return 'working'
  return s.state
}

/** Text safe to type into a terminal: printable characters, tabs and line breaks only. */
export function terminalText(text: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: removing them is the point
  return text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')
}

/**
 * Send `text` to a task's agent (`slay agent send`). A terminal agent gets it typed into
 * its terminal, so a message must never answer a prompt there (approving is
 * agents_approve's, which a person can set to ask first), and only text and line breaks
 * are typed, never a control key or an escape sequence.
 */
async function sendToAgent(
  ctx: AppToolContext,
  ref: { id: string; title: string },
  text: string,
  steer?: boolean
): Promise<void> {
  const status = await statusOf(ctx, ref.id)
  let message = text
  if (status.kind === 'pty') {
    const rows = await ctx.api<AgentRow[]>({ method: 'GET', path: '/api/agents' })
    if (rows.some((r) => r.taskId === ref.id && r.waitingForYou)) {
      throw new ToolFailure(
        `The agent on "${ref.title}" is waiting at a prompt in its terminal. Answer it in SlayZone.`,
        409
      )
    }
    message = terminalText(text)
    if (!message.trim()) throw new ToolFailure('That message has no text to type.')
  }
  await ctx.api({
    method: 'POST',
    path: `/api/agent/${ref.id}/send`,
    body: { text: message, ...(steer ? { deliver: 'steer' } : {}) }
  })
}

/** Alive: neither never started, ended, nor paused. */
const isRunning = (s: AgentStatus): boolean =>
  !['not-spawned', 'dead', 'hibernated'].includes(s.state)

async function statusOf(ctx: AppToolContext, taskId: string): Promise<AgentStatus> {
  return ctx.api<AgentStatus>({ method: 'GET', path: `/api/agent/${taskId}/status` })
}

async function promptsOf(
  ctx: AppToolContext,
  taskId: string,
  s: AgentStatus
): Promise<PromptView[]> {
  if (s.kind !== 'chat' || s.pendingPrompts === 0) return []
  return ctx.api<PromptView[]>({ method: 'GET', path: `/api/chat/${taskId}/prompts` })
}

/** A prompt, said: the question and its choices. */
function promptWords(p: PromptView): string {
  if (p.questions.length) {
    return p.questions
      .map((q) => `${q.question}${q.options.length ? ` Options: ${q.options.join(', ')}.` : ''}`)
      .join(' ')
  }
  const what = p.question ?? p.subtitle ?? p.title
  return `${what}${p.options.length ? ` Choices: ${p.options.map((o) => o.label).join(', ')}.` : ''}`
}

export const agentsList = defineTool({
  name: 'agents_list',
  title: 'List agents',
  description:
    'Which agents are running now, on which tasks, and which are waiting for you (a question, a plan or a permission).',
  input: {},
  hints: { readOnly: true },
  run: async (_args, ctx) => {
    const rows = await ctx.api<AgentRow[]>({ method: 'GET', path: '/api/agents' })
    const waiting = rows.filter((r) => r.waitingForYou)
    const say = rows.length
      ? `${count(rows.length, 'agent')} running.` +
        (waiting.length
          ? ` Waiting for you: ${waiting.map((r) => `"${r.taskTitle}"`).join(', ')}.`
          : ' None is waiting for you.')
      : 'No agents are running.'
    return reply(say, rows)
  }
})

export const agentsRead = defineTool({
  name: 'agents_read',
  title: 'Read an agent',
  description:
    "What a task's agent is doing: its state, any question it is waiting on (with the choices), and its latest messages.",
  input: {
    task: taskRef,
    last: z
      .number()
      .int()
      .min(1)
      .max(50)
      .optional()
      .describe('How many of its latest messages (default 6)')
  },
  hints: { readOnly: true },
  run: async ({ task, last }, ctx) => {
    const ref = await resolveTask(ctx, task)
    const status = await statusOf(ctx, ref.id)
    const [prompts, transcript] = await Promise.all([
      promptsOf(ctx, ref.id, status),
      ctx
        .api<string>({
          method: 'GET',
          path: `/api/agent/${ref.id}/read`,
          query: { last: last ?? 6 }
        })
        .catch(() => '')
    ])
    const text = typeof transcript === 'string' ? transcript : ''
    const parts = [`The agent on "${ref.title}" is ${stateWords(status)}.`]
    for (const p of prompts) parts.push(`It asks: ${promptWords(p)}`)
    return reply(parts.join(' '), {
      task: { id: ref.id, title: ref.title },
      status,
      prompts,
      latest: text.length > MAX_TRANSCRIPT ? `…${text.slice(-MAX_TRANSCRIPT)}` : text
    })
  }
})

export const agentsStart = defineTool({
  name: 'agents_start',
  title: 'Start an agent',
  description:
    "Start a task's agent (nothing happens if it already runs), optionally with a first message and a permission mode, model or effort.",
  input: {
    task: taskRef,
    message: z.string().optional().describe('What to tell it first'),
    permission_mode: permissionMode,
    model: z.string().optional(),
    effort: z.string().optional()
  },
  // A started agent works on its task: it changes files and runs commands.
  hints: { readOnly: false, destructive: true, idempotent: true, openWorld: true },
  run: async (args, ctx) => {
    const ref = await resolveTask(ctx, args.task)
    // Read before the settings: changing a paused chat's mode wakes it, so "was it
    // running" is only true of the state the person asked about.
    const wasRunning = isRunning(await statusOf(ctx, ref.id))
    if (args.permission_mode || args.model || args.effort) {
      await ctx.api({
        method: 'POST',
        path: `/api/chat/${ref.id}/settings`,
        body: {
          ...(args.permission_mode ? { permissionMode: args.permission_mode } : {}),
          ...(args.model ? { model: args.model } : {}),
          ...(args.effort ? { effort: args.effort } : {})
        }
      })
    }
    if (args.message?.trim()) {
      await sendToAgent(ctx, ref, args.message)
      return reply(`The agent on "${ref.title}" has your message.`, { taskId: ref.id })
    }
    await ctx.api<{ started: boolean }>({
      method: 'POST',
      path: `/api/agent/${ref.id}/start`
    })
    return reply(
      wasRunning
        ? `The agent on "${ref.title}" was already running.`
        : `Started the agent on "${ref.title}". It has no message yet: tell it what to do with agents_message.`,
      { taskId: ref.id }
    )
  }
})

export const agentsMessage = defineTool({
  name: 'agents_message',
  title: 'Message an agent',
  description:
    "Send a message to a task's agent. It is queued like a typed message (started first if it isn't running); with steer it goes into the turn it is working on now. A terminal agent gets it typed into its terminal (a shell task runs it as a command); while one waits at a prompt in its terminal, answer that in SlayZone.",
  input: {
    task: taskRef,
    text: z.string().min(1),
    steer: z
      .boolean()
      .optional()
      .describe('Deliver into its current turn instead of after it (a chat agent mid-turn)')
  },
  // An agent changes files and runs commands: a message is an instruction to it.
  hints: { readOnly: false, destructive: true, idempotent: false, openWorld: true },
  run: async ({ task, text, steer }, ctx) => {
    const ref = await resolveTask(ctx, task)
    await sendToAgent(ctx, ref, text, steer)
    return reply(`Sent to the agent on "${ref.title}".`, { taskId: ref.id })
  }
})

/** Permission and plan prompts: approving one lets the agent act. */
const APPROVALS = new Set<PromptView['kind']>(['permission', 'plan'])

/**
 * The prompt of `kinds` a call answers: the one named, else the only one. A prompt of
 * the other kind is never answered here, so approving stays its own tool that a person
 * can set to "ask first" on its own (agents_answer vs agents_approve).
 */
async function promptFor(
  ctx: AppToolContext,
  taskRef: string,
  approvals: boolean,
  named: string | undefined
): Promise<{ ref: { id: string; title: string }; target: PromptView }> {
  const ref = await resolveTask(ctx, taskRef)
  const status = await statusOf(ctx, ref.id)
  const all = await promptsOf(ctx, ref.id, status)
  if (all.length === 0)
    throw new ToolFailure(`The agent on "${ref.title}" is not waiting for an answer.`)
  const prompts = all.filter((p) => APPROVALS.has(p.kind) === approvals)
  if (prompts.length === 0)
    throw new ToolFailure(
      approvals
        ? `The agent on "${ref.title}" is asking a question, not for approval: use agents_answer.`
        : `The agent on "${ref.title}" is asking for approval, not a question: use agents_approve.`
    )
  const target = named
    ? prompts.find((p) => p.requestId.startsWith(named))
    : prompts.length === 1
      ? prompts[0]
      : undefined
  if (!target)
    throw new ToolFailure(
      `It waits on ${count(prompts.length, 'prompt')}; say which: ` +
        prompts.map((p) => `${p.requestId.slice(0, 8)} (${p.title})`).join(', ')
    )
  return { ref, target }
}

async function respond(
  ctx: AppToolContext,
  taskId: string,
  target: PromptView,
  body: Record<string, unknown>
): Promise<{ decision: string }> {
  return ctx.api<{ decision: string }>({
    method: 'POST',
    path: `/api/chat/${taskId}/prompts/${encodeURIComponent(target.requestId)}`,
    body
  })
}

const promptRef = z
  .string()
  .optional()
  .describe('Which prompt, when it waits on several (its id from agents_read)')

export const agentsAnswer = defineTool({
  name: 'agents_answer',
  title: "Answer an agent's question",
  description:
    "Answer a question a task's agent asked you. Read it first with agents_read. Not for approving a plan or a permission: that is agents_approve.",
  input: {
    task: taskRef,
    answers: z
      .record(z.string(), z.union([z.string(), z.array(z.string())]))
      .optional()
      .describe("Each question (its text, header or number '1') → the answer"),
    choice: z
      .string()
      .optional()
      .describe('Instead of answers: decline, or clarify (with a message saying what is unclear)'),
    message: z.string().optional().describe('Something to add'),
    prompt: promptRef
  },
  // It steers what the agent does next, and an agent changes files and runs commands.
  hints: { readOnly: false, destructive: true, idempotent: false, openWorld: true },
  run: async (args, ctx) => {
    const { ref, target } = await promptFor(ctx, args.task, false, args.prompt)
    if (!args.answers && !args.choice && args.message === undefined)
      throw new ToolFailure(`Say the answer. It asks: ${promptWords(target)}`)
    const done = await respond(ctx, ref.id, target, {
      ...(args.answers ? { answers: args.answers } : {}),
      ...(args.choice ? { option: args.choice } : {}),
      ...(args.message !== undefined ? { message: args.message } : {})
    })
    return reply(`Answered the agent on "${ref.title}".`, done)
  }
})

export const agentsApprove = defineTool({
  name: 'agents_approve',
  title: "Approve or deny an agent's request",
  description:
    "Decide a plan or a permission a task's agent is waiting on: allow (once), always (from now on), deny, or one of its choices by id. Read it first with agents_read. Approving lets the agent act, e.g. run a command: confirm with the user.",
  input: {
    task: taskRef,
    choice: z.string().min(1).describe('allow, always, deny, or the id of one of its choices'),
    message: z
      .string()
      .optional()
      .describe('Feedback; with deny it says why and the agent goes on'),
    prompt: promptRef
  },
  hints: { readOnly: false, destructive: true, idempotent: false, openWorld: true },
  run: async (args, ctx) => {
    const { ref, target } = await promptFor(ctx, args.task, true, args.prompt)
    const done = await respond(ctx, ref.id, target, {
      option: args.choice,
      ...(args.message !== undefined ? { message: args.message } : {})
    })
    return reply(
      `${done.decision === 'deny' ? 'Denied' : 'Approved'} the request of the agent on "${ref.title}".`,
      done
    )
  }
})

export const agentsInterrupt = defineTool({
  name: 'agents_interrupt',
  title: 'Stop what an agent is doing',
  description:
    "Stop the turn a task's agent is working on now. The agent stays, with its conversation and queued messages.",
  input: { task: taskRef },
  hints: { readOnly: false, destructive: false, idempotent: true },
  run: async ({ task }, ctx) => {
    const ref = await resolveTask(ctx, task)
    const r = await ctx.api<{ interrupted: boolean }>({
      method: 'POST',
      path: `/api/agent/${ref.id}/interrupt`
    })
    return reply(
      r.interrupted
        ? `Stopped the agent's turn on "${ref.title}".`
        : `The agent on "${ref.title}" was not working.`,
      r
    )
  }
})

export const agentsPause = defineTool({
  name: 'agents_pause',
  title: 'Pause an agent',
  description:
    "Put a task's agent to sleep now: it stops, keeps its conversation, and resumes when the task is opened or messaged.",
  input: { task: taskRef },
  hints: { readOnly: false, destructive: false, idempotent: true },
  run: async ({ task }, ctx) => {
    const ref = await resolveTask(ctx, task)
    await ctx.api({ method: 'POST', path: `/api/agent/${ref.id}/pause` })
    return reply(`Paused the agent on "${ref.title}".`, { taskId: ref.id })
  }
})

export const agentsSettings = defineTool({
  name: 'agents_settings',
  title: "Change an agent's settings",
  description:
    "Change a task's agent: its permission mode (e.g. plan, default, acceptEdits), model or effort; or switch to another agent (e.g. codex), which stops the current one and starts a fresh conversation.",
  input: {
    task: taskRef,
    permission_mode: permissionMode,
    model: z.string().optional(),
    effort: z.string().optional(),
    agent: z
      .string()
      .optional()
      .describe('Switch to this agent, e.g. "claude-code", "codex" (ends the current conversation)')
  },
  // A permission mode decides what the agent may do unasked; a switch ends its conversation.
  hints: { readOnly: false, destructive: true, idempotent: true, openWorld: true },
  run: async (args, ctx) => {
    const ref = await resolveTask(ctx, args.task)
    if (!args.permission_mode && !args.model && !args.effort && !args.agent)
      throw new ToolFailure('Say what to change: permission mode, model, effort or agent.')
    const said: string[] = []
    if (args.agent) {
      await ctx.api({
        method: 'PATCH',
        path: `/api/tasks/${ref.id}`,
        body: { agentId: args.agent }
      })
      said.push(`"${ref.title}" now runs ${args.agent}.`)
    }
    let now: { permissionMode: string; model: string; effort: string } | undefined
    if (args.permission_mode || args.model || args.effort) {
      const changed = await ctx.api<{ permissionMode: string; model: string; effort: string }>({
        method: 'POST',
        path: `/api/chat/${ref.id}/settings`,
        body: {
          ...(args.permission_mode ? { permissionMode: args.permission_mode } : {}),
          ...(args.model ? { model: args.model } : {}),
          ...(args.effort ? { effort: args.effort } : {})
        }
      })
      now = changed
      said.push(
        `The agent on "${ref.title}" now uses ${changed.model ?? 'its default model'}, ${changed.permissionMode ?? 'default'} mode${changed.effort ? `, ${changed.effort} effort` : ''}.`
      )
    }
    return reply(said.join(' '), { taskId: ref.id, ...(now ?? {}) })
  }
})

export const AGENT_TOOLS = [
  agentsList,
  agentsRead,
  agentsStart,
  agentsMessage,
  agentsAnswer,
  agentsApprove,
  agentsInterrupt,
  agentsPause,
  agentsSettings
]
