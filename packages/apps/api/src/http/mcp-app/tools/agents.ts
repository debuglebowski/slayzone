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

const stateWords = (s: AgentStatus): string => {
  if (s.pendingPrompts > 0) return 'waiting for your answer'
  if (s.state === 'not-spawned' || s.state === 'dead') return 'not running'
  if (s.state === 'hibernated') return 'paused'
  if (s.turnOpen || s.state === 'running') return 'working'
  return s.state
}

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
    permission_mode: z.string().optional().describe('e.g. "plan", "default", "acceptEdits"'),
    model: z.string().optional(),
    effort: z.string().optional()
  },
  hints: { readOnly: false, destructive: false, idempotent: true },
  run: async (args, ctx) => {
    const ref = await resolveTask(ctx, args.task)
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
      await ctx.api({
        method: 'POST',
        path: `/api/agent/${ref.id}/send`,
        body: { text: args.message }
      })
      return reply(`The agent on "${ref.title}" has your message.`, { taskId: ref.id })
    }
    const started = await ctx.api<{ started: boolean }>({
      method: 'POST',
      path: `/api/agent/${ref.id}/start`
    })
    return reply(
      started.started
        ? `Started the agent on "${ref.title}".`
        : `The agent on "${ref.title}" was already running.`,
      { taskId: ref.id }
    )
  }
})

export const agentsMessage = defineTool({
  name: 'agents_message',
  title: 'Message an agent',
  description:
    "Send a message to a task's agent. It is queued like a typed message (started first if it isn't running); with steer it goes into the turn it is working on now.",
  input: {
    task: taskRef,
    text: z.string().min(1),
    steer: z
      .boolean()
      .optional()
      .describe('Deliver into its current turn instead of after it (a chat agent mid-turn)')
  },
  hints: { readOnly: false, destructive: false, idempotent: false },
  run: async ({ task, text, steer }, ctx) => {
    const ref = await resolveTask(ctx, task)
    await ctx.api({
      method: 'POST',
      path: `/api/agent/${ref.id}/send`,
      body: { text, ...(steer ? { deliver: 'steer' } : {}) }
    })
    return reply(`Sent to the agent on "${ref.title}".`, { taskId: ref.id })
  }
})

export const agentsAnswer = defineTool({
  name: 'agents_answer',
  title: 'Answer an agent',
  description:
    "Answer what a task's agent is waiting on: a question (answers), a plan or a permission (choice: allow, deny, always, or a choice's id). Read it first with agents_read. A message adds feedback (with deny: why, and the agent goes on).",
  input: {
    task: taskRef,
    choice: z.string().optional().describe('allow, deny, always, or the id of one of its choices'),
    answers: z
      .record(z.string(), z.union([z.string(), z.array(z.string())]))
      .optional()
      .describe("For questions: each question (its text, header or number '1') → the answer"),
    message: z.string().optional().describe('Feedback to send with it'),
    prompt: z
      .string()
      .optional()
      .describe('Which prompt, when it waits on several (its id from agents_read)')
  },
  hints: { readOnly: false, destructive: false, idempotent: false },
  run: async (args, ctx) => {
    const ref = await resolveTask(ctx, args.task)
    const status = await statusOf(ctx, ref.id)
    const prompts = await promptsOf(ctx, ref.id, status)
    if (prompts.length === 0)
      throw new ToolFailure(`The agent on "${ref.title}" is not waiting for an answer.`)
    const target = args.prompt
      ? prompts.find((p) => p.requestId.startsWith(args.prompt!))
      : prompts.length === 1
        ? prompts[0]
        : undefined
    if (!target)
      throw new ToolFailure(
        `It waits on ${count(prompts.length, 'prompt')}; say which: ` +
          prompts.map((p) => `${p.requestId.slice(0, 8)} (${p.title})`).join(', ')
      )
    if (!args.choice && !args.answers && args.message === undefined)
      throw new ToolFailure(`Say the answer. It asks: ${promptWords(target)}`)
    const done = await ctx.api<{ decision: string }>({
      method: 'POST',
      path: `/api/chat/${ref.id}/prompts/${encodeURIComponent(target.requestId)}`,
      body: {
        ...(args.choice ? { option: args.choice } : {}),
        ...(args.answers ? { answers: args.answers } : {}),
        ...(args.message !== undefined ? { message: args.message } : {})
      }
    })
    return reply(`Answered the agent on "${ref.title}".`, done)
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
    "Change a task's chat agent's permission mode (e.g. plan, default, acceptEdits), model or effort.",
  input: {
    task: taskRef,
    permission_mode: z.string().optional(),
    model: z.string().optional(),
    effort: z.string().optional()
  },
  hints: { readOnly: false, destructive: false, idempotent: true },
  run: async (args, ctx) => {
    const ref = await resolveTask(ctx, args.task)
    if (!args.permission_mode && !args.model && !args.effort)
      throw new ToolFailure('Say what to change: permission mode, model or effort.')
    const now = await ctx.api<{ permissionMode: string; model: string; effort: string }>({
      method: 'POST',
      path: `/api/chat/${ref.id}/settings`,
      body: {
        ...(args.permission_mode ? { permissionMode: args.permission_mode } : {}),
        ...(args.model ? { model: args.model } : {}),
        ...(args.effort ? { effort: args.effort } : {})
      }
    })
    return reply(
      `The agent on "${ref.title}" now uses ${now.model ?? 'its default model'}, ${now.permissionMode ?? 'default'} mode${now.effort ? `, ${now.effort} effort` : ''}.`,
      now
    )
  }
})

export const AGENT_TOOLS = [
  agentsList,
  agentsRead,
  agentsStart,
  agentsMessage,
  agentsAnswer,
  agentsInterrupt,
  agentsPause,
  agentsSettings
]
