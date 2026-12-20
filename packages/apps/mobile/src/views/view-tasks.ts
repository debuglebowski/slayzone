/**
 * The tasks of one view on the phone, from what the app already has of every signed-in
 * hub (its board and its agent sessions, `HubFeed`): the view's projects, then any of
 * its task filters ("Show"):
 *
 *   needs    the task is in Needs you — the shared agent group (`taskGroupOf`): a
 *            session blocked on the user, or a stopped main agent, by the user's Needs
 *            you rules on its hub (default: a started column, or an agent asking).
 *   running  a task whose agent runs (any of its sessions running, starting or in the
 *            background).
 *   review   a task in a review status: its column's id or name says "review" (the
 *            default workflow's Review, a custom "In review"), unless the column is a
 *            done or canceled one.
 *   bugs     a task tagged "bug" (or "bugs"), any case.
 *
 * Only open tasks are listed: one in a done or canceled column, or archived, is not.
 * Rows come in the shared groups' order (Needs you first), then hubs in sign-in order,
 * then each hub's board order. Rows are keyed by hub AND task: hubs of one user may
 * share ids (see `hub-board.ts`). Pure: no React, no hub.
 */
import type { AgentGroup } from '@slayzone/task-contracts'
import type { TerminalState } from '@slayzone/terminal-contracts'
import type { ViewTaskFilter } from '@slayzone/tabs-state/views'
import {
  agentGroupRank,
  taskAgentSessions,
  taskBlocked,
  taskGroupOf,
  taskMainState
} from '../agents/hub-agents'
import { projectStatuses } from '../board/board-model'
import { type BoardProject, type BoardTask, type HubFeed, rowKey } from '../hub-board'
import type { PhoneView } from './phone-views'

/** One task of a view, with what its filters read of it. */
export interface ViewTask {
  /** Unique across hubs. */
  key: string
  hubId: string
  hubLabel: string
  task: BoardTask
  project: BoardProject | undefined
  /** The shared agent group (`taskGroupOf`). */
  group: AgentGroup
  /** The main agent's state; undefined = no main session known. */
  mainState: TerminalState | undefined
  /** A session of the task is blocked on the user (a question, a permission). */
  blocked: boolean
  running: boolean
  inReview: boolean
  bug: boolean
}

const RUNNING: ReadonlySet<TerminalState> = new Set(['running', 'starting', 'background'])
/** "Review", "In review", "in_review", "Code review"; not "Reviewed". */
const REVIEW = /(?:^|[^a-z])review(?!ed)/i
const BUG_TAGS: ReadonlySet<string> = new Set(['bug', 'bugs'])

/** Every open task of every hub, with its facts, in the order a view lists them. */
export function openHubTasks(feeds: readonly HubFeed[]): ViewTask[] {
  const rows: Array<ViewTask & { order: number }> = []
  let order = 0
  for (const feed of feeds) {
    const data = feed.board.data
    if (!data) continue
    const projects = new Map<string, BoardProject>()
    for (const p of data.projects) if (p) projects.set(p.id, p)
    const tags = (data.tags ?? []) as ReadonlyArray<{ id: string; name: string }>
    const bugTags = new Set(
      tags.filter((t) => BUG_TAGS.has(t.name.trim().toLowerCase())).map((t) => t.id)
    )
    for (const task of data.tasks) {
      order++
      if (task.archived_at) continue
      const project = projects.get(task.project_id)
      const column = project
        ? projectStatuses(project).find((c) => c.id === task.status)
        : undefined
      const closed = column
        ? column.category === 'completed' || column.category === 'canceled'
        : task.status === 'done'
      if (closed) continue
      rows.push({
        key: rowKey(feed.hub.id, task.id),
        hubId: feed.hub.id,
        hubLabel: feed.hub.label,
        task,
        project,
        group: taskGroupOf(feed, task),
        mainState: taskMainState(feed.agents.state, task.id, task.main_agent_tab_id ?? task.id),
        blocked: taskBlocked(feed, task.id),
        running: taskAgentSessions(feed.agents.state, task.id).some((s) => RUNNING.has(s.state)),
        inReview: REVIEW.test(task.status) || REVIEW.test(column?.label ?? ''),
        bug: (data.taskTags[task.id] ?? []).some((id) => bugTags.has(id)),
        order
      })
    }
  }
  rows.sort((a, b) => agentGroupRank(a.group) - agentGroupRank(b.group) || a.order - b.order)
  return rows.map(({ order: _order, ...row }) => row)
}

function passesFilter(filter: ViewTaskFilter, row: ViewTask): boolean {
  switch (filter) {
    case 'needs':
      return row.group === 'needs-you'
    case 'running':
      return row.running
    case 'review':
      return row.inReview
    case 'bugs':
      return row.bug
  }
}

/** The tasks of `rows` a view shows: its projects, then any of its task filters. */
export function tasksForView(
  view: Pick<PhoneView, 'projectIds' | 'taskFilters'>,
  rows: readonly ViewTask[]
): ViewTask[] {
  const { projectIds, taskFilters } = view
  return rows.filter((row) => {
    if (projectIds.length > 0 && !projectIds.includes(row.task.project_id)) return false
    return taskFilters.length === 0 || taskFilters.some((f) => passesFilter(f, row))
  })
}

/**
 * A view's count in the list, by its badge: Needs you = its tasks in Needs you, All
 * tasks = its open tasks; null when its badge is off.
 */
export function viewCount(view: PhoneView, rows: readonly ViewTask[]): number | null {
  if (view.badge === 'off') return null
  const tasks = tasksForView(view, rows)
  return view.badge === 'all'
    ? tasks.length
    : tasks.filter((row) => row.group === 'needs-you').length
}

/**
 * The Views tab's badge: the tasks in Needs you of the views on the phone whose badge
 * is on (each task once) — what is waiting on the user, whatever a view counts.
 */
export function phoneBadgeCount(views: readonly PhoneView[], rows: readonly ViewTask[]): number {
  const keys = new Set<string>()
  for (const view of views) {
    if (!view.phone || view.badge === 'off') continue
    for (const row of tasksForView(view, rows)) if (row.group === 'needs-you') keys.add(row.key)
  }
  return keys.size
}
