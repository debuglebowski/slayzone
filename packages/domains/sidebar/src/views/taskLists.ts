import type { Task } from '@slayzone/task-contracts'
import type { TerminalState } from '@slayzone/terminal-contracts'
import {
  needsYouSince,
  waitReason,
  type TasksArrivals,
  type TasksBlockConfig
} from '@slayzone/tabs-state'
import { computeVisibleTaskIds } from './treeVisibility'
import {
  BLOCKED_GROUP_KEY,
  groupTreeRows,
  orderTreeRows,
  PINNED_GROUP_KEY,
  SNOOZED_GROUP_KEY,
  splitSeparateGroups,
  TEMP_GROUP_KEY,
  type TreeGroup
} from './treeGrouping'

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

const RECENT_BUCKETS: readonly RecentBucket[] = ['today', 'yesterday', 'week', 'earlier', 'never']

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

/** Since when (epoch ms) `task` needs you: `@slayzone/tabs-state` `superslay.ts`. */
export { needsYouSince }

/**
 * Since when a row's time counts (`shortAgeLabel`), by its agent's state: waiting on you
 * ({@link needsYouSince}), in its state (running, idle, stopped), else (no agent) its last
 * activity. Before the hub stamped the state: the last activity.
 */
export function rowTimeSince(task: Task, bucket: AgentBucket): number | null {
  if (bucket === 'needs-you') return needsYouSince(task)
  if (bucket === 'none') return task.last_interaction_at ?? null
  return task.agent_state_at ?? task.last_interaction_at ?? null
}

/** Newest first by {@link needsYouSince}; unknown last, newest created first. */
export function byNeedsYouSince(a: Task, b: Task): number {
  const av = needsYouSince(a)
  const bv = needsYouSince(b)
  if (av != null && bv != null && av !== bv) return bv - av
  if (av == null && bv != null) return 1
  if (bv == null && av != null) return -1
  return (b.created_at ?? '').localeCompare(a.created_at ?? '')
}

/**
 * Tasks waiting on you (`tasks`, in their manual order) placed as `arrivals` says: newest
 * first (top), oldest first (bottom), or left in the manual order.
 */
export function orderWaiting(tasks: readonly Task[], arrivals: TasksArrivals): Task[] {
  if (arrivals === 'in-place') return [...tasks]
  const newestFirst = [...tasks].sort(byNeedsYouSince)
  if (arrivals === 'top') return newestFirst
  // Oldest first; unknown times (last when newest first) lead.
  const known = newestFirst.filter((t) => needsYouSince(t) != null).reverse()
  return [...newestFirst.filter((t) => needsYouSince(t) == null), ...known]
}

/** Agent buckets of tasks waiting on you: unread / errored, and idle at the prompt. */
export const WAITING_BUCKETS: ReadonlySet<string> = new Set<AgentBucket>(['needs-you', 'idle'])

/**
 * Tasks waiting for the user: flagged unread / errored ones, then agents idle at their
 * prompt, each part placed by when it started waiting on you as `arrivals` says (top:
 * newest first). From every project; archived and done left out.
 */
export function needsYouTasks(
  tasks: readonly Task[],
  stateOf: (taskId: string) => TerminalState | undefined,
  doneTaskIds?: ReadonlySet<string>,
  arrivals: TasksArrivals = 'top'
): Task[] {
  const attention: Task[] = []
  const idle: Task[] = []
  for (const t of tasks) {
    if (t.archived_at || doneTaskIds?.has(t.id)) continue
    const b = agentBucket(t, stateOf(t.id))
    if (b === 'needs-you') attention.push(t)
    else if (b === 'idle') idle.push(t)
  }
  return [...orderWaiting(attention, arrivals), ...orderWaiting(idle, arrivals)]
}

/** How long ago `since` (epoch ms) was, at a glance: "now", "4m", "2h", "3d". */
export function shortAgeLabel(since: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - since) / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}

/**
 * `tasks` in the order `shownIds` showed them: tasks already shown keep their places,
 * new ones follow in `tasks`' order. A list the user is pointing at or moving through
 * by keyboard holds still this way; it takes its own order when they leave.
 */
export function holdOrder(tasks: readonly Task[], shownIds: readonly string[]): Task[] {
  const rank = new Map(shownIds.map((id, i) => [id, i]))
  const shown = tasks.filter((t) => rank.has(t.id))
  shown.sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0))
  return [...shown, ...tasks.filter((t) => !rank.has(t.id))]
}

/**
 * Why a task needs you, in a word; null when it doesn't. An open ask wins. The rules are
 * SuperSlay's (`waitReason`), so the sidebar and SuperSlay agree on what waits on you.
 */
export function needsReason(
  task: Task,
  mainState: TerminalState | undefined,
  hasOpenAsk: boolean
): string | null {
  const reason = waitReason(task, mainState, hasOpenAsk)
  if (reason === 'finished') return 'unread'
  if (reason === 'idle') return 'waiting'
  return reason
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
      list = needsYouTasks(tasks, stateOf, doneTaskIds, config.arrivals)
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
  // Grouping by day lists by recency; otherwise "manual" keeps what needs you as
  // `needsYouTasks` placed it and open tabs in tab order, and is the tree's manual order
  // elsewhere (the block places arrivals on top of it).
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
  /** Every listed task, in order (nested ones too: counts, selection ranges). */
  tasks: Task[]
  /** Nested (`nestSections`): the top-level rows; the rest go under them. Absent: every task. */
  roots?: Task[]
  tone?: 'warning'
  /** Project sections: its color. */
  color?: string
  /** A split-off section (pinned, blocked, snoozed, temporary) or a status / priority one: its group. */
  group?: TreeGroup
}

export interface NestedSections {
  /** The sections, each with its top-level rows (`roots`). */
  sections: TaskSection[]
  /** A listed task's id → the listed tasks nested right under it, in their section's order. */
  childrenByParent: Map<string, Task[]>
}

/**
 * The tree's sub-task hierarchy inside each section: a task goes under its nearest
 * ancestor listed in the same section (its parent, else the parent's parent, …), and is
 * a top-level row when none is. Sections keep their order and their `tasks`; a parent
 * cycle (bad data) leaves the tasks on it at the top level.
 */
export function nestSections(
  sections: readonly TaskSection[],
  /** Every task, listed or not: to walk up past an unlisted parent. */
  tasksById: ReadonlyMap<string, Task>
): NestedSections {
  const childrenByParent = new Map<string, Task[]>()
  const out = sections.map((s) => {
    const inSection = new Set(s.tasks.map((t) => t.id))
    const roots: Task[] = []
    for (const t of s.tasks) {
      const parentId = nearestListedAncestor(t, inSection, tasksById)
      if (parentId === null) {
        roots.push(t)
        continue
      }
      const kids = childrenByParent.get(parentId) ?? []
      kids.push(t)
      childrenByParent.set(parentId, kids)
    }
    return { ...s, roots }
  })
  return { sections: out, childrenByParent }
}

/** The id of `task`'s nearest ancestor in `listed`; null when none is, or on a cycle. */
function nearestListedAncestor(
  task: Task,
  listed: ReadonlySet<string>,
  tasksById: ReadonlyMap<string, Task>
): string | null {
  const seen = new Set([task.id])
  let nearest: string | null = null
  let id = task.parent_id
  while (id) {
    // A cycle: whatever the nearest one, nesting under it would loop back here.
    if (seen.has(id)) return null
    seen.add(id)
    if (nearest === null && listed.has(id)) nearest = id
    id = tasksById.get(id)?.parent_id ?? null
  }
  return nearest
}

export interface SectionInput {
  stateOf: (taskId: string) => TerminalState | undefined
  pinnedIds: ReadonlySet<string>
  blockedIds?: ReadonlySet<string>
  /** Projects in sidebar order, for project sections. */
  projects: ReadonlyArray<{ id: string; name: string; color: string }>
  now: Date
}

/**
 * The listed tasks in the block's sections, in order; empty sections left out. Pinned,
 * blocked, snoozed and temporary tasks split into sections of their own when the block's
 * display says so, whatever the grouping; the block's group order (for its grouping)
 * then orders every section.
 */
export function sectionsForBlock(
  tasks: Task[],
  config: TasksBlockConfig,
  input: SectionInput
): TaskSection[] {
  return orderSections(naturalSections(tasks, config, input), config.groupOrder[config.groupBy])
}

/**
 * `sections` in `order` (section keys). The ones it doesn't name (new since it was
 * saved: a status, a project, a group split off later) keep their natural place:
 * pinned and blocked lead, snoozed and temporary trail, any other right after the
 * section that naturally comes before it (first when none does).
 */
export function orderSections<S extends { key: string }>(
  sections: readonly S[],
  order: readonly string[] | undefined
): S[] {
  if (!order || order.length === 0) return [...sections]
  const rank = new Map(order.map((key, i) => [key, i]))
  const out = sections
    .filter((s) => rank.has(s.key))
    .sort((a, b) => (rank.get(a.key) ?? 0) - (rank.get(b.key) ?? 0))
  const leading: S[] = []
  const trailing: S[] = []
  let prev: S | null = null
  for (const s of sections) {
    const separate = SEPARATE_KEYS.has(s.key)
    if (rank.has(s.key)) {
      if (!separate) prev = s
    } else if (TRAILING_KEYS.has(s.key)) trailing.push(s)
    else if (separate) leading.push(s)
    else {
      out.splice(prev ? out.indexOf(prev) + 1 : 0, 0, s)
      prev = s
    }
  }
  return [...leading, ...out, ...trailing]
}

const SEPARATE_KEYS = new Set([
  PINNED_GROUP_KEY,
  BLOCKED_GROUP_KEY,
  SNOOZED_GROUP_KEY,
  TEMP_GROUP_KEY
])
/** Split-off groups that trail the rest (the others lead). */
const TRAILING_KEYS = new Set([SNOOZED_GROUP_KEY, TEMP_GROUP_KEY])

/**
 * Every section the block's grouping can show (empty: no tasks), in the block's order:
 * what its group order settings lists. Status: the block's statuses, else `statuses`
 * (every project's workflow). Priority and project: the block's, else every one.
 */
export function groupOrderSections(
  config: TasksBlockConfig,
  input: {
    /** In sidebar order. */
    projects: SectionInput['projects']
    statuses: readonly string[]
  }
): TaskSection[] {
  const d = config.display
  const kind: TaskSectionKind = config.groupBy === 'none' ? 'all' : config.groupBy
  const separate = (key: string, flags: Partial<TreeGroup>): TaskSection => ({
    key,
    kind,
    label: key,
    tasks: [],
    group: { key, isTemp: false, isPinned: false, tasks: [], ...flags }
  })
  const plain = (key: string, label: string): TaskSection => ({ key, kind, label, tasks: [] })
  let rest: TaskSection[]
  switch (config.groupBy) {
    case 'none':
      rest = [plain('all', 'Other')]
      break
    case 'agent':
      rest = AGENT_BUCKETS.map((b) => ({
        ...plain(b.key, b.label),
        tone: b.key === 'needs-you' ? ('warning' as const) : undefined
      }))
      break
    case 'recent':
      rest = RECENT_BUCKETS.map((b) => plain(b, RECENT_LABELS[b]))
      break
    case 'status': {
      const picked = new Set(config.status)
      rest = input.statuses
        .filter((st) => picked.size === 0 || picked.has(st))
        .map((st) => plain(st, st))
      break
    }
    case 'priority':
      rest = [1, 2, 3, 4, 5]
        .filter((p) => config.priority.length === 0 || config.priority.includes(p))
        .map((p) => plain(`p${p}`, `p${p}`))
      break
    case 'project': {
      const picked = Array.isArray(config.projects) ? new Set(config.projects) : null
      rest = input.projects
        .filter((p) => !picked || picked.has(p.id))
        .map((p) => ({ ...plain(p.id, p.name), color: p.color }))
      break
    }
  }
  return orderSections(
    [
      ...(d.treeGroupPinned ? [separate(PINNED_GROUP_KEY, { isPinned: true })] : []),
      ...(d.treeGroupBlocked ? [separate(BLOCKED_GROUP_KEY, { isBlocked: true })] : []),
      ...rest,
      ...(d.treeGroupSnoozed ? [separate(SNOOZED_GROUP_KEY, { isSnoozed: true })] : []),
      ...(d.treeGroupTemporary ? [separate(TEMP_GROUP_KEY, { isTemp: true })] : [])
    ],
    config.groupOrder[config.groupBy]
  )
}

/** The rest of the tasks, once pinned / blocked / snoozed / temporary split off, in sections. */
function naturalSections(
  tasks: Task[],
  config: TasksBlockConfig,
  input: SectionInput
): TaskSection[] {
  const d = config.display
  const separateOpts = {
    groupTemporary: d.treeGroupTemporary,
    groupPinned: d.treeGroupPinned,
    pinnedIds: input.pinnedIds,
    groupBlocked: d.treeGroupBlocked,
    blockedIds: input.blockedIds,
    groupSnoozed: d.treeGroupSnoozed,
    now: input.now
  }
  if (config.groupBy === 'status' || config.groupBy === 'priority') {
    const kind = config.groupBy
    return groupTreeRows(tasks, kind, null, {
      ...separateOpts,
      showEmpty: d.treeShowEmptyGroups,
      statusFilter: new Set(config.status)
    }).map((g) => ({ key: g.key, kind, label: g.key, tasks: g.tasks, group: g }))
  }
  const { leading, trailing, rest } = splitSeparateGroups(tasks, separateOpts)
  const separate = (g: TreeGroup): TaskSection => ({
    key: g.key,
    kind: config.groupBy as TaskSectionKind,
    label: g.key,
    tasks: g.tasks,
    group: g
  })
  return [
    ...leading.map(separate),
    ...restSections(
      rest,
      config.groupBy,
      input,
      leading.length + trailing.length > 0,
      config.sort === 'manual' ? config.arrivals : null
    ),
    ...trailing.map(separate)
  ]
}

function restSections(
  tasks: Task[],
  groupBy: Exclude<TasksBlockConfig['groupBy'], 'status' | 'priority'>,
  input: SectionInput,
  /** Some tasks split off: an ungrouped rest gets a header ("Other") to tell it apart. */
  splitOff: boolean,
  /** The manual order's arrivals setting; null: another order. */
  arrivals: TasksArrivals | null
): TaskSection[] {
  switch (groupBy) {
    case 'none':
      return tasks.length > 0
        ? [{ key: 'all', kind: 'all', label: splitOff ? 'Other' : null, tasks }]
        : []
    case 'agent':
      return groupByAgent(tasks, input.stateOf).map((g) => ({
        key: g.key,
        kind: 'agent',
        label: g.label,
        // Manual: what waits on you is placed by when it started waiting (`orderWaiting`).
        tasks: arrivals && WAITING_BUCKETS.has(g.key) ? orderWaiting(g.tasks, arrivals) : g.tasks,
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
  }
}
