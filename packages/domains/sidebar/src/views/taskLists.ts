import type { Task } from '@slayzone/task-contracts'
import type { TerminalState } from '@slayzone/terminal-contracts'
import type { TasksBlockConfig } from '@slayzone/tabs-state'
import { computeVisibleTaskIds } from './treeVisibility'
import { groupTreeRows, orderTreeRows, type TreeGroup } from './treeGrouping'

/**
 * A space's Tasks block (docs/plans/spaces-and-views.md, phase 3): which tasks it lists
 * (`tasksForBlock`), in which sections (`sectionsForBlock`), and why a task needs you
 * (`needsReason`). Pure; the block component feeds them the sidebar's data.
 */

/**
 * Where a task's agent stands, from the user's point of view. `needs-you`: the task
 * is flagged unread (the agent finished or asked before the user looked) or the agent
 * errored. `running`: working (or starting, or only background subagents left).
 * `idle`: alive and waiting at its prompt. `paused`: hibernated (paused by the user or
 * idle-closed), resumes on reopen. `none`: no live agent.
 */
export type AgentBucket = 'needs-you' | 'running' | 'idle' | 'paused' | 'none'

export const AGENT_BUCKETS: ReadonlyArray<{ key: AgentBucket; label: string }> = [
  { key: 'needs-you', label: 'Needs you' },
  { key: 'running', label: 'Running' },
  { key: 'idle', label: 'Idle' },
  { key: 'paused', label: 'Paused' },
  { key: 'none', label: 'No agent' }
]

export function agentBucket(task: Task, mainState: TerminalState | undefined): AgentBucket {
  if (task.needs_attention || mainState === 'error') return 'needs-you'
  if (mainState === 'running' || mainState === 'background' || mainState === 'starting')
    return 'running'
  if (mainState === 'idle') return 'idle'
  if (mainState === 'hibernated') return 'paused'
  return 'none'
}

export interface ListGroup<K extends string = string> {
  key: K
  label: string
  tasks: Task[]
}

/** Tasks bucketed by agent state, in bucket order; empty buckets left out. */
export function groupByAgent(
  tasks: readonly Task[],
  stateOf: (taskId: string) => TerminalState | undefined
): ListGroup<AgentBucket>[] {
  const byBucket = new Map<AgentBucket, Task[]>()
  for (const t of tasks) {
    const b = agentBucket(t, stateOf(t.id))
    const list = byBucket.get(b) ?? []
    list.push(t)
    byBucket.set(b, list)
  }
  return AGENT_BUCKETS.flatMap(({ key, label }) => {
    const list = byBucket.get(key)
    return list ? [{ key, label, tasks: list }] : []
  })
}

export type RecentBucket = 'today' | 'yesterday' | 'week' | 'earlier' | 'never'

const RECENT_LABELS: Record<RecentBucket, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  week: 'This week',
  earlier: 'Earlier',
  never: 'No activity yet'
}

/** Newest interaction first (`last_interaction_at`); never-touched last, newest created first. */
function byRecency(a: Task, b: Task): number {
  const av = a.last_interaction_at
  const bv = b.last_interaction_at
  if (av != null && bv != null && av !== bv) return bv - av
  if (av == null && bv != null) return 1
  if (bv == null && av != null) return -1
  return (b.created_at ?? '').localeCompare(a.created_at ?? '')
}

/** Tasks newest interaction first, bucketed by local day. */
export function groupByRecent(tasks: readonly Task[], now: Date): ListGroup<RecentBucket>[] {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const day = 24 * 60 * 60 * 1000
  const bucketOf = (t: Task): RecentBucket => {
    const at = t.last_interaction_at
    if (at == null) return 'never'
    if (at >= startOfToday) return 'today'
    if (at >= startOfToday - day) return 'yesterday'
    if (at >= startOfToday - 6 * day) return 'week'
    return 'earlier'
  }
  const groups: ListGroup<RecentBucket>[] = []
  for (const t of [...tasks].sort(byRecency)) {
    const key = bucketOf(t)
    let g = groups.find((x) => x.key === key)
    if (!g) {
      g = { key, label: RECENT_LABELS[key], tasks: [] }
      groups.push(g)
    }
    g.tasks.push(t)
  }
  return groups
}

/**
 * Tasks waiting for the user — flagged unread / errored first, then agents idle at
 * their prompt. From every project; archived and done left out.
 */
export function needsYouTasks(
  tasks: readonly Task[],
  stateOf: (taskId: string) => TerminalState | undefined,
  doneTaskIds?: ReadonlySet<string>
): Task[] {
  const attention: Task[] = []
  const idle: Task[] = []
  for (const t of tasks) {
    if (t.archived_at || doneTaskIds?.has(t.id)) continue
    const b = agentBucket(t, stateOf(t.id))
    if (b === 'needs-you') attention.push(t)
    else if (b === 'idle') idle.push(t)
  }
  return [...attention, ...idle]
}

/** Why a task needs you, in a word; null when it doesn't. An open ask wins. */
export function needsReason(
  task: Task,
  mainState: TerminalState | undefined,
  hasOpenAsk: boolean
): string | null {
  if (hasOpenAsk) return 'asks'
  if (mainState === 'error') return 'error'
  if (task.needs_attention) return 'unread'
  if (mainState === 'idle') return 'waiting'
  return null
}

export interface TaskListInput {
  tasks: readonly Task[]
  stateOf: (taskId: string) => TerminalState | undefined
  pinnedIds: ReadonlySet<string>
  /** Tasks with a live agent session: they pass `all`'s filters, like in the tree. */
  sessionTaskIds: ReadonlySet<string>
  /** Open task tabs, in tab-bar order. */
  openTabTaskIds: readonly string[]
  doneTaskIds?: ReadonlySet<string>
  taskTags?: ReadonlyMap<string, string[]>
  /** Projects with an open tab or a live agent, or starred (the tree's "active"). */
  activeProjectIds: ReadonlySet<string>
  now?: Date
}

const isRunning = (s: TerminalState | undefined): boolean =>
  s === 'running' || s === 'starting' || s === 'background'

/** The tasks a Tasks block lists, in order, limit applied (see `TasksBlockConfig`). */
export function tasksForBlock(config: TasksBlockConfig, input: TaskListInput): Task[] {
  const { tasks, stateOf, pinnedIds, doneTaskIds } = input
  let list: Task[]
  switch (config.show) {
    case 'all': {
      // Empty = any status; done ones stay out (unless an open tab or agent keeps them).
      const statuses =
        config.status.length > 0
          ? config.status
          : [...new Set(tasks.filter((t) => !doneTaskIds?.has(t.id)).map((t) => t.status))]
      const visible = computeVisibleTaskIds({
        tasks: tasks as Task[],
        display: {
          ...config.display,
          treeStatusFilter: statuses,
          treePriorityFilter: config.priority
        },
        pinnedIds,
        sessionTaskIds: input.sessionTaskIds,
        openTabTaskIds: new Set(input.openTabTaskIds),
        doneTaskIds: doneTaskIds as Set<string> | undefined,
        now: input.now
      })
      list = tasks.filter((t) => visible.has(t.id))
      break
    }
    case 'needs':
      list = needsYouTasks(tasks, stateOf, doneTaskIds)
      break
    case 'running':
      list = tasks.filter((t) => !t.archived_at && isRunning(stateOf(t.id)))
      break
    case 'pinned':
      list = tasks.filter((t) => !t.archived_at && pinnedIds.has(t.id))
      break
    case 'open': {
      const byId = new Map(tasks.map((t) => [t.id, t]))
      list = input.openTabTaskIds
        .map((id) => byId.get(id))
        .filter((t): t is Task => !!t && !t.archived_at)
      break
    }
  }
  if (config.show !== 'all') {
    if (config.status.length > 0) {
      const statuses = new Set(config.status)
      list = list.filter((t) => statuses.has(t.status))
    }
    if (config.priority.length > 0) {
      const priorities = new Set(config.priority)
      list = list.filter((t) => priorities.has(t.priority))
    }
  }
  if (config.tagIds.length > 0) {
    const wanted = new Set(config.tagIds)
    list = list.filter((t) => input.taskTags?.get(t.id)?.some((id) => wanted.has(id)))
  }
  if (config.projects === 'active') {
    list = list.filter((t) => input.activeProjectIds.has(t.project_id))
  } else if (Array.isArray(config.projects)) {
    const projects = new Set(config.projects)
    list = list.filter((t) => projects.has(t.project_id))
  }
  // Grouping by day lists by recency; otherwise "manual" keeps what needs you longest
  // waiting first and open tabs in tab order, and is the tree's manual order elsewhere.
  if (config.groupBy === 'recent') list = [...list].sort(byRecency)
  else if (!(config.sort === 'manual' && (config.show === 'needs' || config.show === 'open')))
    list = orderTreeRows(
      list,
      config.sort,
      config.sortDir,
      config.show === 'pinned' ? 'pin_order' : 'order'
    )
  return config.limit > 0 ? list.slice(0, config.limit) : list
}

export type TaskSectionKind = 'all' | 'status' | 'agent' | 'project' | 'priority' | 'recent'

export interface TaskSection {
  key: string
  kind: TaskSectionKind
  /** A status, priority or recency label, or the project's name. Null: no header. */
  label: string | null
  tasks: Task[]
  tone?: 'warning'
  /** Project sections: its color. */
  color?: string
  /** Status sections: what `groupTreeRows` made of it (pinned, temporary, blocked). */
  group?: TreeGroup
}

export interface SectionInput {
  stateOf: (taskId: string) => TerminalState | undefined
  pinnedIds: Set<string>
  blockedIds?: ReadonlySet<string>
  /** Projects in sidebar order, for project sections. */
  projects: ReadonlyArray<{ id: string; name: string; color: string }>
  now: Date
}

/** The listed tasks in the block's sections, in order; empty sections left out. */
export function sectionsForBlock(
  tasks: Task[],
  config: TasksBlockConfig,
  input: SectionInput
): TaskSection[] {
  const d = config.display
  switch (config.groupBy) {
    case 'none':
      return tasks.length > 0 ? [{ key: 'all', kind: 'all', label: null, tasks }] : []
    case 'agent':
      return groupByAgent(tasks, input.stateOf).map((g) => ({
        key: g.key,
        kind: 'agent',
        label: g.label,
        tasks: g.tasks,
        tone: g.key === 'needs-you' ? 'warning' : undefined
      }))
    case 'recent':
      return groupByRecent(tasks, input.now).map((g) => ({
        key: g.key,
        kind: 'recent',
        label: g.label,
        tasks: g.tasks
      }))
    case 'project': {
      const byProject = new Map<string, Task[]>()
      for (const t of tasks) {
        const list = byProject.get(t.project_id) ?? []
        list.push(t)
        byProject.set(t.project_id, list)
      }
      return input.projects.flatMap((p) => {
        const list = byProject.get(p.id)
        return list
          ? [{ key: p.id, kind: 'project' as const, label: p.name, tasks: list, color: p.color }]
          : []
      })
    }
    case 'status':
    case 'priority':
      return groupTreeRows(tasks, config.groupBy, null, {
        showEmpty: d.treeShowEmptyGroups,
        statusFilter: new Set(config.status),
        groupTemporary: d.treeGroupTemporary,
        groupPinned: d.treeGroupPinned,
        pinnedIds: input.pinnedIds,
        groupBlocked: d.treeGroupBlocked,
        blockedIds: input.blockedIds
      }).map((g) => ({
        key: g.key,
        kind: config.groupBy as 'status' | 'priority',
        label: g.key,
        tasks: g.tasks,
        group: g
      }))
  }
}
