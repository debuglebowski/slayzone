import { z } from 'zod'
import {
  count,
  defineTool,
  reply,
  resolveTask,
  taskLink,
  ToolFailure,
  type AppToolContext
} from '../kit'

/**
 * Tasks, all of it: find, read, create, change, complete, triage, snooze, block, tag,
 * archive, delete, note. Each is a call to the route `slay tasks …` uses.
 */

interface TaskRow {
  id: string
  title: string
  status: string
  priority?: number
  project_name?: string
  due_date?: string | null
  description?: string | null
}

const taskRef = z
  .string()
  .min(1)
  .describe('The task: words from its title, or its id (a prefix is enough)')

const brief = (t: TaskRow) => ({
  id: t.id,
  title: t.title,
  status: t.status,
  ...(t.project_name ? { project: t.project_name } : {}),
  ...(t.priority !== undefined ? { priority: t.priority } : {}),
  ...(t.due_date ? { due: t.due_date } : {})
})

const spoken = (tasks: TaskRow[], max = 5): string =>
  tasks
    .slice(0, max)
    .map((t) => `"${t.title}" (${t.status}${t.project_name ? `, ${t.project_name}` : ''})`)
    .join('; ') + (tasks.length > max ? `; and ${tasks.length - max} more` : '')

async function ids(ctx: AppToolContext, refs: string[]): Promise<string[]> {
  const out: string[] = []
  for (const ref of refs) out.push((await resolveTask(ctx, ref)).id)
  return out
}

export const projectsList = defineTool({
  name: 'projects_list',
  title: 'List projects',
  description: 'List your SlayZone projects with how many open tasks each has.',
  input: {},
  hints: { readOnly: true },
  run: async (_args, ctx) => {
    const projects = await ctx.api<{ id: string; name: string; task_count: number }[]>({
      method: 'GET',
      path: '/api/projects'
    })
    return reply(
      projects.length
        ? `${count(projects.length, 'project')}: ${projects.map((p) => `${p.name} (${count(p.task_count, 'task')})`).join(', ')}.`
        : 'You have no projects.',
      projects.map((p) => ({ id: p.id, name: p.name, tasks: p.task_count }))
    )
  }
})

export const tasksFind = defineTool({
  name: 'tasks_find',
  title: 'Find tasks',
  description:
    'Find tasks. With words: searches titles and descriptions. Without: lists tasks, optionally only one project, one status, finished ones, or those waiting in triage.',
  input: {
    words: z.string().optional().describe('Words to search for in titles and descriptions'),
    project: z.string().optional().describe('Only this project (its name or part of it)'),
    status: z.string().optional().describe('Only this status, e.g. "todo", "in progress"'),
    finished: z.boolean().optional().describe('Only finished (done) tasks'),
    triage: z.boolean().optional().describe('Only tasks waiting in triage'),
    limit: z.number().int().min(1).max(100).optional().describe('At most this many (default 20)')
  },
  hints: { readOnly: true },
  run: async (args, ctx) => {
    const limit = args.limit ?? 20
    let tasks: TaskRow[]
    if (args.words?.trim()) {
      tasks = await ctx.api<TaskRow[]>({
        method: 'GET',
        path: '/api/tasks/search',
        query: { q: args.words.trim(), project: args.project, limit }
      })
      if (args.status) {
        const want = args.status.toLowerCase().replace(/[\s_-]+/g, '')
        tasks = tasks.filter((t) => t.status.toLowerCase().replace(/[\s_-]+/g, '') === want)
      }
    } else {
      tasks = await ctx.api<TaskRow[]>({
        method: 'GET',
        path: '/api/tasks',
        query: {
          project: args.project,
          status: args.status,
          done: args.finished ? 1 : undefined,
          triage: args.triage ? 1 : undefined,
          limit
        }
      })
    }
    return reply(
      tasks.length ? `Found ${count(tasks.length, 'task')}: ${spoken(tasks)}.` : 'No tasks found.',
      tasks.map(brief)
    )
  }
})

export const tasksGet = defineTool({
  name: 'tasks_get',
  title: 'Get a task',
  description:
    "Everything about one task: its description, status, subtasks, blockers, tags, its agent's state, and the agent's latest report and todos.",
  input: { task: taskRef },
  hints: { readOnly: true },
  run: async ({ task }, ctx) => {
    const ref = await resolveTask(ctx, task)
    const [detail, subtasks, reports, agent] = await Promise.all([
      ctx.api<
        TaskRow & {
          tags: string[]
          blockers: { id: string; title: string }[]
          blocking: { id: string; title: string }[]
          estimate_label?: string | null
          archived_at?: string | null
          snoozed_until?: string | null
        }
      >({ method: 'GET', path: `/api/tasks/${ref.id}` }),
      ctx.api<TaskRow[]>({ method: 'GET', path: `/api/tasks/${ref.id}/subtasks` }),
      ctx
        .api<{
          headline: { type: string; text: string | null; createdAt: string } | null
          todos: { text: string | null; state: string }[]
        }>({ method: 'GET', path: `/api/tasks/${ref.id}/reports` })
        .catch(() => null),
      ctx
        .api<{ state: string; pendingPrompts: number; mode: string }>({
          method: 'GET',
          path: `/api/agent/${ref.id}/status`
        })
        .catch(() => null)
    ])
    const parts = [
      `"${detail.title}" is ${detail.status} in ${detail.project_name ?? 'its project'}.`
    ]
    if (agent) {
      parts.push(
        agent.pendingPrompts > 0
          ? 'Its agent is waiting for your answer.'
          : `Its agent is ${agent.state === 'not-spawned' ? 'not running' : agent.state}.`
      )
    }
    if (reports?.headline?.text) parts.push(`Latest report: ${reports.headline.text}`)
    if (detail.blockers.length) parts.push(`Blocked by ${count(detail.blockers.length, 'task')}.`)
    return reply(parts.join(' '), {
      ...brief(detail),
      description: detail.description ?? null,
      tags: detail.tags,
      estimate: detail.estimate_label ?? null,
      archived: Boolean(detail.archived_at),
      snoozedUntil: detail.snoozed_until ?? null,
      blockers: detail.blockers,
      blocking: detail.blocking,
      subtasks: subtasks.map(brief),
      agent,
      latestReport: reports?.headline ?? null,
      todos: reports?.todos ?? [],
      link: taskLink(detail.id)
    })
  }
})

export const tasksCreate = defineTool({
  name: 'tasks_create',
  title: 'Create a task',
  description:
    "Create a task in a project, or a subtask of another task. Can hand it straight to the task's agent with a first message.",
  input: {
    title: z.string().min(1).describe('What the task is'),
    project: z
      .string()
      .optional()
      .describe('The project, by name (part of it is enough). Not needed for a subtask.'),
    parent: z.string().optional().describe('Make it a subtask of this task (words or id)'),
    description: z.string().optional().describe('Details, in Markdown'),
    status: z.string().optional().describe('Its column, e.g. "todo"; default the board default'),
    priority: z.number().int().min(1).max(5).optional().describe('1 (highest) to 5'),
    due_date: z.string().optional().describe('Due date, ISO (YYYY-MM-DD)'),
    assignee: z.string().optional().describe('A hub user: "me", an email, or a user id'),
    template: z.string().optional().describe('A task template, by name'),
    agent: z.string().optional().describe('Which agent runs it, e.g. "claude-code", "codex"'),
    start_agent_with: z
      .string()
      .optional()
      .describe("Start the task's agent right away with this first message")
  },
  hints: { readOnly: false, destructive: false, idempotent: false },
  run: async (args, ctx) => {
    const fields = {
      title: args.title,
      ...(args.description !== undefined ? { description: args.description } : {}),
      ...(args.status !== undefined ? { status: args.status } : {}),
      ...(args.priority !== undefined ? { priority: args.priority } : {}),
      ...(args.due_date !== undefined ? { dueDate: args.due_date } : {}),
      ...(args.assignee !== undefined ? { assigneeUser: args.assignee } : {}),
      ...(args.agent !== undefined ? { agentId: args.agent } : {})
    }
    let created: TaskRow
    if (args.parent) {
      const parent = await resolveTask(ctx, args.parent)
      created = await ctx.api<TaskRow>({
        method: 'POST',
        path: `/api/tasks/${parent.id}/subtasks`,
        body: fields
      })
    } else {
      if (!args.project) throw new ToolFailure('Say which project the task goes in.')
      created = await ctx.api<TaskRow>({
        method: 'POST',
        path: '/api/tasks',
        body: {
          ...fields,
          project: args.project,
          ...(args.template !== undefined ? { template: args.template } : {})
        }
      })
    }
    let started = ''
    if (args.start_agent_with?.trim()) {
      await ctx.api({
        method: 'POST',
        path: `/api/agent/${created.id}/send`,
        body: { text: args.start_agent_with }
      })
      started = ' Its agent has started on it.'
    }
    return reply(`Created "${created.title}".${started}`, {
      ...brief(created),
      link: taskLink(created.id)
    })
  }
})

export const tasksUpdate = defineTool({
  name: 'tasks_update',
  title: 'Change a task',
  description:
    'Change a task: title, description (replace or add to it), status, priority, due date, assignee, parent, project, or which agent runs it. Moving to a finished status stops its agents.',
  input: {
    task: taskRef,
    title: z.string().optional(),
    description: z.string().nullable().optional().describe('New description; null clears it'),
    add_to_description: z.string().optional().describe('Text to add at the end of the description'),
    status: z.string().optional().describe('New status (column name)'),
    priority: z.number().int().min(1).max(5).optional().describe('1 (highest) to 5'),
    due_date: z.string().nullable().optional().describe('ISO date; null clears it'),
    assignee: z
      .string()
      .nullable()
      .optional()
      .describe('"me", an email or user id; null unassigns'),
    parent: z
      .string()
      .nullable()
      .optional()
      .describe('Move under this task (words or id); null makes it a top-level task'),
    project: z.string().optional().describe('Move it to this project (by name)'),
    agent: z
      .string()
      .optional()
      .describe('Switch which agent runs it (stops the current agent and starts fresh)'),
    force: z
      .boolean()
      .optional()
      .describe('Finish it even while its agent is mid-reply (the agent is stopped)')
  },
  hints: { readOnly: false, destructive: false, idempotent: true },
  run: async (args, ctx) => {
    const ref = await resolveTask(ctx, args.task)
    const body: Record<string, unknown> = {}
    if (args.title !== undefined) body.title = args.title
    if (args.description !== undefined) body.description = args.description
    if (args.add_to_description !== undefined) body.appendDescription = args.add_to_description
    if (args.status !== undefined) body.status = args.status
    if (args.priority !== undefined) body.priority = args.priority
    if (args.due_date !== undefined) body.dueDate = args.due_date
    if (args.assignee !== undefined) body.assigneeUser = args.assignee
    if (args.parent !== undefined)
      body.parentId = args.parent === null ? null : (await resolveTask(ctx, args.parent)).id
    if (args.project !== undefined) body.project = args.project
    if (args.agent !== undefined) body.agentId = args.agent
    if (args.force) body.force = true
    if (Object.keys(body).length === 0) throw new ToolFailure('Say what to change.')
    const updated = await ctx.api<TaskRow>({
      method: 'PATCH',
      path: `/api/tasks/${ref.id}`,
      body
    })
    return reply(`Updated "${updated.title}".`, brief(updated))
  }
})

export const tasksDone = defineTool({
  name: 'tasks_done',
  title: 'Finish a task',
  description:
    "Mark a task done (its project's finished column). Stops its agents; refused while one is mid-reply unless force.",
  input: {
    task: taskRef,
    force: z.boolean().optional().describe('Finish even while its agent is mid-reply')
  },
  hints: { readOnly: false, destructive: false, idempotent: true },
  run: async ({ task, force }, ctx) => {
    const ref = await resolveTask(ctx, task)
    await ctx.api({
      method: 'POST',
      path: `/api/tasks/${ref.id}/done`,
      body: force ? { force: true } : {}
    })
    return reply(`"${ref.title}" is done.`, { id: ref.id })
  }
})

export const tasksTriage = defineTool({
  name: 'tasks_triage',
  title: 'Triage a task',
  description:
    'Decide on a task waiting in triage: accept it onto the board, decline it, mark it a duplicate of another task, or snooze it until a time.',
  input: {
    task: taskRef,
    action: z.enum(['accept', 'decline', 'duplicate', 'snooze']),
    reason: z.string().optional().describe('Why it was declined'),
    duplicate_of: z.string().optional().describe('With duplicate: the original task'),
    until: z.string().optional().describe('With snooze: when, ISO time')
  },
  hints: { readOnly: false, destructive: false, idempotent: false },
  run: async (args, ctx) => {
    const ref = await resolveTask(ctx, args.task)
    const body: Record<string, unknown> = { action: args.action }
    if (args.reason) body.reason = args.reason
    if (args.action === 'duplicate') {
      if (!args.duplicate_of) throw new ToolFailure('Say which task it duplicates.')
      body.duplicateOf = (await resolveTask(ctx, args.duplicate_of)).id
    }
    if (args.action === 'snooze') {
      if (!args.until) throw new ToolFailure('Say until when.')
      body.until = args.until
    }
    await ctx.api({ method: 'POST', path: `/api/tasks/${ref.id}/triage`, body })
    const did = {
      accept: 'Accepted',
      decline: 'Declined',
      duplicate: 'Marked as a duplicate:',
      snooze: 'Snoozed'
    }
    return reply(`${did[args.action]} "${ref.title}".`, { id: ref.id })
  }
})

export const tasksSnooze = defineTool({
  name: 'tasks_snooze',
  title: 'Snooze a task',
  description:
    'Snooze a task until a time, or until other tasks reach a state (e.g. done, or their agent stopped). Or wake it now.',
  input: {
    task: taskRef,
    until: z.string().optional().describe('Wake at this time, ISO'),
    wait_for: z
      .array(
        z.object({
          task: taskRef,
          state: z
            .string()
            .describe('e.g. "done", a column name, "stopped" (agent idle), "needs-you"')
        })
      )
      .optional()
      .describe('Wake when these tasks reach their state'),
    any: z.boolean().optional().describe('Wake when ANY of them gets there (default: all)'),
    wake_now: z.boolean().optional().describe('Unsnooze: wake it now')
  },
  hints: { readOnly: false, destructive: false, idempotent: true },
  run: async (args, ctx) => {
    const ref = await resolveTask(ctx, args.task)
    if (args.wake_now) {
      await ctx.api({ method: 'DELETE', path: `/api/tasks/${ref.id}/snooze` })
      return reply(`"${ref.title}" is awake.`, { id: ref.id })
    }
    const wait = args.wait_for?.length
      ? await Promise.all(
          args.wait_for.map(async (w) => ({
            task: (await resolveTask(ctx, w.task)).id,
            state: w.state
          }))
        )
      : undefined
    if (!args.until && !wait) throw new ToolFailure('Say until when, or which tasks to wait for.')
    await ctx.api({
      method: 'POST',
      path: `/api/tasks/${ref.id}/snooze`,
      body: {
        ...(args.until ? { until: args.until } : {}),
        ...(wait ? { wait, match: args.any ? 'any' : 'all' } : {})
      }
    })
    return reply(`Snoozed "${ref.title}".`, { id: ref.id })
  }
})

export const tasksBlockers = defineTool({
  name: 'tasks_blockers',
  title: 'Set what blocks a task',
  description:
    'Say which tasks block this one, or stop them blocking it. A blocker clears itself when it reaches a state (default done).',
  input: {
    task: taskRef,
    add: z.array(taskRef).optional().describe('Tasks that now block it'),
    remove: z.array(taskRef).optional().describe('Tasks that no longer block it'),
    clear: z.boolean().optional().describe('Nothing blocks it any more'),
    until: z
      .string()
      .optional()
      .describe('With add: the state that clears the block, e.g. "done", "review", "stopped"')
  },
  hints: { readOnly: false, destructive: false, idempotent: true },
  run: async (args, ctx) => {
    const ref = await resolveTask(ctx, args.task)
    const path = `/api/tasks/${ref.id}/blockers`
    let blockers: { id: string; title: string }[] | undefined
    if (args.clear) blockers = await ctx.api({ method: 'DELETE', path, body: { clear: true } })
    if (args.remove?.length)
      blockers = await ctx.api({
        method: 'DELETE',
        path,
        body: { remove: await ids(ctx, args.remove) }
      })
    if (args.add?.length)
      blockers = await ctx.api({
        method: 'POST',
        path,
        body: { add: await ids(ctx, args.add), ...(args.until ? { until: args.until } : {}) }
      })
    if (!blockers) throw new ToolFailure('Say which blockers to add or remove.')
    return reply(
      blockers.length
        ? `"${ref.title}" is blocked by ${blockers.map((b) => `"${b.title}"`).join(', ')}.`
        : `Nothing blocks "${ref.title}" now.`,
      blockers
    )
  }
})

export const tasksTags = defineTool({
  name: 'tasks_tags',
  title: "Change a task's tags",
  description: "Add, remove or set a task's tags, by name (tags of its project).",
  input: {
    task: taskRef,
    add: z.array(z.string()).optional(),
    remove: z.array(z.string()).optional(),
    set: z.array(z.string()).optional().describe('Exactly these tags (an empty list clears them)')
  },
  hints: { readOnly: false, destructive: false, idempotent: true },
  run: async (args, ctx) => {
    const ref = await resolveTask(ctx, args.task)
    const path = `/api/tasks/${ref.id}/tags`
    let tags: string[] | undefined
    if (args.set)
      tags = await ctx.api(
        args.set.length
          ? { method: 'POST', path, body: { set: args.set } }
          : { method: 'DELETE', path, body: { clear: true } }
      )
    for (const name of args.remove ?? [])
      tags = await ctx.api({ method: 'DELETE', path, body: { remove: name } })
    for (const name of args.add ?? [])
      tags = await ctx.api({ method: 'POST', path, body: { add: name } })
    if (!tags) throw new ToolFailure('Say which tags to add, remove or set.')
    return reply(
      tags.length ? `"${ref.title}" is tagged ${tags.join(', ')}.` : `"${ref.title}" has no tags.`,
      tags
    )
  }
})

export const tasksArchive = defineTool({
  name: 'tasks_archive',
  title: 'Archive tasks',
  description: 'Archive tasks (they leave the board but are kept), or bring archived ones back.',
  input: {
    tasks: z.array(taskRef).min(1).describe('The tasks'),
    restore: z.boolean().optional().describe('Unarchive them instead')
  },
  hints: { readOnly: false, destructive: false, idempotent: true },
  run: async ({ tasks, restore }, ctx) => {
    const done: string[] = []
    for (const t of tasks) {
      const ref = await resolveTask(ctx, t)
      await ctx.api({
        method: 'POST',
        path: `/api/tasks/${ref.id}/${restore ? 'unarchive' : 'archive'}`
      })
      done.push(ref.title)
    }
    return reply(`${restore ? 'Restored' : 'Archived'} ${done.map((t) => `"${t}"`).join(', ')}.`)
  }
})

export const tasksDelete = defineTool({
  name: 'tasks_delete',
  title: 'Delete a task',
  description: 'Delete a task. Ask the user first: this removes it from SlayZone.',
  input: { task: taskRef },
  hints: { readOnly: false, destructive: true, idempotent: true },
  run: async ({ task }, ctx) => {
    const ref = await resolveTask(ctx, task)
    await ctx.api({ method: 'DELETE', path: `/api/tasks/${ref.id}` })
    return reply(`Deleted "${ref.title}".`, { id: ref.id })
  }
})

export const tasksNote = defineTool({
  name: 'tasks_note',
  title: 'Add a note to a task',
  description: "Add a note to a task's activity, as you (not as its agent).",
  input: { task: taskRef, text: z.string().min(1) },
  hints: { readOnly: false, destructive: false, idempotent: false },
  run: async ({ task, text }, ctx) => {
    const ref = await resolveTask(ctx, task)
    await ctx.api({
      method: 'POST',
      path: `/api/tasks/${ref.id}/reports`,
      body: { type: 'note', text, author: { type: 'user', id: ctx.principal.userId } }
    })
    return reply(`Added your note to "${ref.title}".`)
  }
})

export const TASK_TOOLS = [
  projectsList,
  tasksFind,
  tasksGet,
  tasksCreate,
  tasksUpdate,
  tasksDone,
  tasksTriage,
  tasksSnooze,
  tasksBlockers,
  tasksTags,
  tasksArchive,
  tasksDelete,
  tasksNote
]
