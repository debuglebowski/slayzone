/**
 * Which tasks a view is about (docs/plans/spaces-and-views.md, "Views"): its project
 * (`scope`) and its Show (`show`). Every panel of the view lists only these tasks, the
 * sidebar counts them (`badge`) and notifications come from them (`notify`).
 *
 * SlayZone stays dumb: a task's facts are read from what it already has — its status
 * and its project's columns, its tags, and its agents' state (Needs you: the agent
 * group, `taskAgentGroup`, by the user's Needs you rules). Pure; the app feeds in its
 * board, the rules and its agents' states.
 */
import {
  boardNeedsYouContext,
  taskAgentGroup,
  taskNeedsYouScope,
  type AgentGroupTask,
  type NeedsYouRulesInput,
  type NeedsYouScopeTask,
  type Task
} from '@slayzone/task-contracts'
import { resolveColumns, type ColumnConfig } from '@slayzone/projects-contracts'
import type { Space } from './spaces'
import type { ViewBadge, ViewDef, ViewNotify, ViewTaskFilter } from './views'

/** What a view's settings need to know about one task. */
export interface ViewTaskFacts {
  id: string
  projectId: string
  /** In a completed or canceled column, or archived: not an open task. */
  done: boolean
  /** In a review column (the `review` status, or a column named Review). */
  inReview: boolean
  /** Tagged `bug` (or `bugs`). */
  bug: boolean
  /** Its agent is working (running, starting, or only background work left). */
  running: boolean
  /** In Needs you: the agent group (`taskAgentGroup`), from its agents' state only. */
  needsYou: boolean
}

/** The task fields the facts read (`title`: only notifications show it). */
export type ViewTaskRow = Pick<Task, 'id' | 'project_id' | 'status' | 'archived_at'> &
  NeedsYouScopeTask &
  AgentGroupTask &
  Partial<Pick<Task, 'title' | 'main_agent_tab_id'>>

/** Everything the facts are read from; the board's own maps, as the sidebar has them. */
export interface ViewTaskSource {
  tasks: readonly ViewTaskRow[]
  /** Project id → its columns (null: the default ones). */
  columnsByProjectId?: ReadonlyMap<string, ColumnConfig[] | null>
  /** Every tag (any project): their names say which are bugs. */
  tags?: readonly { id: string; name: string }[]
  /** Task id → its tag ids. */
  taskTags?: ReadonlyMap<string, readonly string[]>
  /** The Needs you rules and who orchestrates whom; absent: the default rules. */
  needsYou?: NeedsYouRulesInput | null
}

/** A task's main agent state (`taskId:taskId`), or undefined without one. */
export type AgentStateOf = (taskId: string, tabId?: string) => string | undefined
/** Whether a session of the task is clearly blocked on the user (`isSessionBlocked`). */
export type AgentBlockedOf = (taskId: string) => boolean

const RUNNING_STATES = new Set(['running', 'starting', 'background'])
const BUG_TAG = /^bugs?$/i
const REVIEW_LABEL = /\breview\b/i

/** Whether an agent in `state` is working (the sidebar's "running" too). */
export const isAgentRunning = (state: string | undefined): boolean =>
  state !== undefined && RUNNING_STATES.has(state)

const NOT_BLOCKED: AgentBlockedOf = () => false
type MainState = Parameters<typeof taskAgentGroup>[1]

/**
 * Facts for every task of `source`, by id. Columns are resolved once per project and
 * bug tags once, so this stays linear in the tasks. `blockedOf`: the tasks with a
 * session blocked on the user (absent: none known). `now`: epoch ms (snoozes).
 */
export function viewTaskFacts(
  source: ViewTaskSource,
  stateOf: AgentStateOf,
  blockedOf: AgentBlockedOf = NOT_BLOCKED,
  now: number = Date.now()
): Map<string, ViewTaskFacts> {
  const columnsOf = new Map<string, ColumnConfig[]>()
  const resolved = (projectId: string): ColumnConfig[] => {
    let cols = columnsOf.get(projectId)
    if (!cols) {
      cols = resolveColumns(source.columnsByProjectId?.get(projectId) ?? null)
      columnsOf.set(projectId, cols)
    }
    return cols
  }
  const bugTags = new Set(
    (source.tags ?? []).filter((t) => BUG_TAG.test(t.name.trim())).map((t) => t.id)
  )
  const needsYou = boardNeedsYouContext(
    source.needsYou,
    (projectId) => source.columnsByProjectId?.get(projectId) ?? null,
    (taskId) => source.taskTags?.get(taskId) ?? []
  )
  const out = new Map<string, ViewTaskFacts>()
  for (const t of source.tasks) {
    const column = resolved(t.project_id).find((c) => c.id === t.status)
    const terminal = column
      ? column.category === 'completed' || column.category === 'canceled'
      : t.status === 'done'
    const done = terminal || !!t.archived_at
    const state = stateOf(t.id, t.main_agent_tab_id ?? t.id)
    out.set(t.id, {
      id: t.id,
      projectId: t.project_id,
      done,
      inReview: t.status === 'review' || (!!column && REVIEW_LABEL.test(column.label)),
      bug: bugTags.size > 0 && (source.taskTags?.get(t.id) ?? []).some((id) => bugTags.has(id)),
      running: isAgentRunning(state),
      needsYou:
        taskAgentGroup(
          t,
          state as MainState,
          blockedOf(t.id),
          done ? 'done' : column?.category === 'triage' ? 'triage' : 'open',
          taskNeedsYouScope(t, needsYou),
          now
        ) === 'needs-you'
    })
  }
  return out
}

/** The view's settings this file reads. */
export type ViewTaskSettings = Pick<ViewDef, 'projectIds' | 'taskFilters'>

/** Whether a task passes one task filter (its project aside). */
export function passesTaskFilter(filter: ViewTaskFilter, facts: ViewTaskFacts): boolean {
  switch (filter) {
    case 'needs':
      return facts.needsYou
    case 'running':
      return facts.running
    case 'review':
      return facts.inReview
    case 'bugs':
      return facts.bug
  }
}

/** Whether a project's tasks may be in a view: one of its projects, or it has none. */
export function viewHasProject(
  view: ViewTaskSettings,
  projectId: string | null | undefined
): boolean {
  return view.projectIds.length === 0 || (!!projectId && view.projectIds.includes(projectId))
}

/** Whether a task belongs in a view: in one of its projects and through any of its filters. */
export function viewShowsTask(view: ViewTaskSettings, facts: ViewTaskFacts): boolean {
  if (!viewHasProject(view, facts.projectId)) return false
  return view.taskFilters.length === 0 || view.taskFilters.some((f) => passesTaskFilter(f, facts))
}

/** What a row itself tells about its task: enough when the board doesn't know the task. */
export interface ViewRowHints {
  /** The row's project. */
  projectId?: string | null
}

/**
 * Whether a row of some task belongs in a view. The task's facts may be unknown (a task
 * the board has not loaded, e.g. on a hub still connecting): then the row's project
 * decides, and only a view without task filters lets it through.
 */
export function viewShowsRow(
  view: ViewTaskSettings,
  facts: ViewTaskFacts | undefined,
  row: ViewRowHints = {}
): boolean {
  if (facts) return viewShowsTask(view, facts)
  return viewHasProject(view, row.projectId) && view.taskFilters.length === 0
}

/** The tasks of `facts` a view is about. */
export function viewTasks(view: ViewTaskSettings, facts: Iterable<ViewTaskFacts>): ViewTaskFacts[] {
  const out: ViewTaskFacts[] = []
  for (const f of facts) if (viewShowsTask(view, f)) out.push(f)
  return out
}

/**
 * The sidebar's count for a view: Needs you = its tasks in Needs you; All tasks = its
 * open (not done) tasks; Pull requests = `actionablePrs` (the review inbox's PRs that
 * ask me to act, not about tasks); Triage = `triageCount`; Off = 0.
 */
export function viewBadgeCount(
  view: ViewTaskSettings & { badge: ViewBadge },
  facts: ReadonlyMap<string, ViewTaskFacts>,
  actionablePrs = 0,
  triageCount = 0
): number {
  if (view.badge === 'off') return 0
  if (view.badge === 'prs') return actionablePrs
  if (view.badge === 'triage') return triageCount
  let n = 0
  for (const f of facts.values()) {
    if (!viewShowsTask(view, f)) continue
    if (view.badge === 'needs' ? f.needsYou : !f.done) n++
  }
  return n
}

/** A view card's summary: how many of its tasks need you and how many are running. */
export function viewSummaryCounts(
  view: ViewTaskSettings,
  facts: Iterable<ViewTaskFacts>
): { needsYou: number; running: number } {
  let needsYou = 0
  let running = 0
  for (const f of facts) {
    if (!viewShowsTask(view, f)) continue
    if (f.needsYou) needsYou++
    if (f.running) running++
  }
  return { needsYou, running }
}

/** A report as notifications need it. */
export interface NotifiableReport {
  id: string
  taskId: string
  /** `note`, `reply`, `todo`, … */
  type: string
  author: { type: string }
  projectId?: string | null
}

/**
 * Whether a view's Notify me wants a report: Everything only (`needs` notifies of tasks
 * entering Needs you, {@link needsYouNotifyingView}; `prs` and `triage` of their own
 * things: ReviewNotifier, TriageNotifier).
 */
export function notifyWants(notify: ViewNotify): boolean {
  return notify === 'all'
}

/**
 * The view a new report notifies through, or null: the first view (sidebar order) whose
 * Notify me is Everything and whose projects and task filters take its task. One report
 * is one notification, however many views match.
 *
 * What people write themselves (author `user`) never notifies: the person did it.
 * Agents' and hooks' reports do. A task whose facts are unknown counts by its project,
 * for views showing everything.
 */
export function notifyingView<V extends ViewTaskSettings & { notify: ViewNotify }>(
  views: readonly V[],
  report: NotifiableReport,
  facts: ViewTaskFacts | undefined
): V | null {
  if (report.author.type === 'user') return null
  for (const view of views) {
    if (!notifyWants(view.notify)) continue
    if (viewShowsRow(view, facts, { projectId: report.projectId })) return view
  }
  return null
}

/**
 * The view a task that just entered Needs you notifies through, or null: the first view
 * (sidebar order) whose Notify me is Needs you and which shows the task.
 */
export function needsYouNotifyingView<V extends ViewTaskSettings & { notify: ViewNotify }>(
  views: readonly V[],
  facts: ViewTaskFacts
): V | null {
  if (!facts.needsYou) return null
  for (const view of views) if (view.notify === 'needs' && viewShowsTask(view, facts)) return view
  return null
}

/** What the app reads from agent reports (`reportNeeds`). */
export interface ReportNeeds {
  /** Each task's newest status report: the Tasks blocks' status lines. */
  lines: boolean
  /** The newest reports (status lines are read from them too). */
  recent: boolean
}

/**
 * What the app must read from agent reports for what the sidebar shows and for what
 * notifies — and nothing more: the shown space's Tasks blocks' status lines, and every
 * view notifying on Everything. (Needs you is agent state, never a report.)
 */
export function reportNeeds(input: {
  space: Space | undefined
  views: readonly ViewDef[]
  activeViewId: string | null
}): ReportNeeds {
  let lines = false
  let recent = false
  for (const block of input.space?.blocks ?? [])
    if (block.type === 'tasks' && block.config.statusLine) lines = true
  for (const v of input.views) if (v.notify === 'all') recent = true
  return { lines, recent: recent || lines }
}
