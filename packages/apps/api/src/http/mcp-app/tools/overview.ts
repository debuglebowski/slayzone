import { z } from 'zod'
import { count, defineTool, reply } from '../kit'

/**
 * The overview a person asks for first: what needs me, what happened.
 */

interface AgentRow {
  taskId: string
  taskTitle: string
  projectName: string
  state: string
  waitingForYou: boolean
}

interface ReportRow {
  taskId: string
  taskTitle: string
  type: string
  text: string | null
  createdAt: string
  author: { type: string }
}

interface TaskRow {
  id: string
  title: string
  project_name?: string
}

const SPOKEN = new Set(['note', 'reply', 'done', 'blocked'])

export const inbox = defineTool({
  name: 'inbox',
  title: 'What needs me',
  description:
    'What needs you now: agents waiting for your answer, agents that reported being blocked, and tasks waiting in triage.',
  input: {},
  hints: { readOnly: true },
  run: async (_args, ctx) => {
    const [agents, reports, triage] = await Promise.all([
      ctx.api<AgentRow[]>({ method: 'GET', path: '/api/agents' }).catch(() => [] as AgentRow[]),
      ctx.api<ReportRow[]>({ method: 'GET', path: '/api/reports/recent', query: { limit: 100 } }),
      ctx.api<TaskRow[]>({ method: 'GET', path: '/api/tasks', query: { triage: 1, limit: 50 } })
    ])
    const waiting = agents.filter((a) => a.waitingForYou)
    // A task whose newest status report is `blocked`.
    const newest = new Map<string, ReportRow>()
    for (const r of reports)
      if (SPOKEN.has(r.type) && !newest.has(r.taskId)) newest.set(r.taskId, r)
    const blocked = [...newest.values()].filter(
      (r) => r.type === 'blocked' && !waiting.some((a) => a.taskId === r.taskId)
    )
    const parts: string[] = []
    if (waiting.length)
      parts.push(
        `${count(waiting.length, 'agent')} waiting for you: ${waiting.map((a) => `"${a.taskTitle}"`).join(', ')}.`
      )
    if (blocked.length)
      parts.push(
        `${count(blocked.length, 'agent')} blocked: ${blocked.map((r) => `"${r.taskTitle}"`).join(', ')}.`
      )
    if (triage.length) parts.push(`${count(triage.length, 'task')} in triage.`)
    return reply(parts.length ? parts.join(' ') : 'Nothing needs you right now.', {
      waitingForYou: waiting,
      blocked: blocked.map((r) => ({
        taskId: r.taskId,
        taskTitle: r.taskTitle,
        text: r.text,
        at: r.createdAt
      })),
      triage: triage.map((t) => ({ id: t.id, title: t.title, project: t.project_name }))
    })
  }
})

export const activity = defineTool({
  name: 'activity',
  title: 'What happened',
  description:
    'What your agents reported lately, across every task, newest first: their notes, replies, and done or blocked reports.',
  input: {
    since: z.string().optional().describe('Only since this time, ISO (e.g. this morning)'),
    limit: z.number().int().min(1).max(100).optional().describe('At most this many (default 20)')
  },
  hints: { readOnly: true },
  run: async ({ since, limit }, ctx) => {
    const rows = await ctx.api<ReportRow[]>({
      method: 'GET',
      path: '/api/reports/recent',
      query: { limit: 200 }
    })
    const from = since ? Date.parse(since) : Number.NaN
    const kept = rows
      .filter((r) => SPOKEN.has(r.type) && r.text)
      .filter((r) => Number.isNaN(from) || Date.parse(r.createdAt) >= from)
      .slice(0, limit ?? 20)
    const tasks = new Set(kept.map((r) => r.taskId))
    return reply(
      kept.length
        ? `${count(kept.length, 'report')} from ${count(tasks.size, 'task')}. Newest: "${kept[0]!.taskTitle}": ${kept[0]!.text}`
        : 'Nothing reported in that time.',
      kept.map((r) => ({
        task: r.taskTitle,
        taskId: r.taskId,
        type: r.type,
        text: r.text,
        at: r.createdAt
      }))
    )
  }
})

export const OVERVIEW_TOOLS = [inbox, activity]
