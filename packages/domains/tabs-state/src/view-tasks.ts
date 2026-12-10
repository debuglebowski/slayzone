/**
 * Which tasks a view is about (docs/plans/spaces-and-views.md, "Views"): its project
 * (`scope`) and its Show (`show`). Every panel of the view lists only these tasks, the
 * sidebar counts them (`badge`) and notifications come from them (`notify`).
 *
 * SlayZone stays dumb: a task's facts are read from what it already has — its status
 * and its project's columns, its tags, its agent's state, and whether an agent asked
 * something still open. Pure; the app feeds in its board, agent states and open asks.
 */
import type { Task } from '@slayzone/task-contracts'
import { resolveColumns, type ColumnConfig } from '@slayzone/projects-contracts'
import { tasksBlockReadsAgentGroup, type Space } from './spaces'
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
  /** It has an open ask. */
  asking: boolean
}

/** The task fields the facts read. */
export type ViewTaskRow = Pick<Task, 'id' | 'project_id' | 'status' | 'archived_at'>

/** Everything the facts are read from; the board's own maps, as the sidebar has them. */
export interface ViewTaskSource {
  tasks: readonly ViewTaskRow[]
  /** Project id → its columns (null: the default ones). */
  columnsByProjectId?: ReadonlyMap<string, ColumnConfig[] | null>
  /** Every tag (any project): their names say which are bugs. */
  tags?: readonly { id: string; name: string }[]
  /** Task id → its tag ids. */
  taskTags?: ReadonlyMap<string, readonly string[]>
  /** Tasks with an open ask (absent: none known). */
  openAskTaskIds?: ReadonlySet<string>
}

/** A task's main agent state (`taskId:taskId`), or undefined without one. */
export type AgentStateOf = (taskId: string) => string | undefined

const RUNNING_STATES = new Set(['running', 'starting', 'background'])
const BUG_TAG = /^bugs?$/i
const REVIEW_LABEL = /\breview\b/i

/** Whether an agent in `state` is working (the sidebar's "running" too). */
export const isAgentRunning = (state: string | undefined): boolean =>
  state !== undefined && RUNNING_STATES.has(state)

/**
 * Facts for every task of `source`, by id. Columns are resolved once per project and
 * bug tags once, so this stays linear in the tasks.
 */
export function viewTaskFacts(
  source: ViewTaskSource,
  stateOf: AgentStateOf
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
  const out = new Map<string, ViewTaskFacts>()
  for (const t of source.tasks) {
    const column = resolved(t.project_id).find((c) => c.id === t.status)
    const terminal = column
      ? column.category === 'completed' || column.category === 'canceled'
      : t.status === 'done'
    out.set(t.id, {
      id: t.id,
      projectId: t.project_id,
      done: terminal || !!t.archived_at,
      inReview: t.status === 'review' || (!!column && REVIEW_LABEL.test(column.label)),
      bug: bugTags.size > 0 && (source.taskTags?.get(t.id) ?? []).some((id) => bugTags.has(id)),
      running: isAgentRunning(stateOf(t.id)),
      asking: source.openAskTaskIds?.has(t.id) ?? false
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
      return facts.asking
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
  /** The row is an open ask (or a new one): its task is asking. */
  asking?: boolean
}

/**
 * Whether a row of some task belongs in a view. The task's facts may be unknown (a task
 * the board has not loaded, e.g. on a hub still connecting): then the row's own hints
 * decide — its project, and only no filter, or Needs me for an ask, let it through. A row that is an open ask makes its task asking even before the board's
 * list of open asks catches up.
 */
export function viewShowsRow(
  view: ViewTaskSettings,
  facts: ViewTaskFacts | undefined,
  row: ViewRowHints = {}
): boolean {
  if (facts) return viewShowsTask(view, row.asking ? { ...facts, asking: true } : facts)
  if (!viewHasProject(view, row.projectId)) return false
  return (
    view.taskFilters.length === 0 || (view.taskFilters.includes('needs') && row.asking === true)
  )
}

/** The tasks of `facts` a view is about. */
export function viewTasks(view: ViewTaskSettings, facts: Iterable<ViewTaskFacts>): ViewTaskFacts[] {
  const out: ViewTaskFacts[] = []
  for (const f of facts) if (viewShowsTask(view, f)) out.push(f)
  return out
}

/** An open ask as the sidebar counts it: the Inbox's row, its task and project. */
export interface OpenAskRow {
  taskId: string
  projectId?: string | null
}

/**
 * The sidebar's count for a view: Questions = its open asks, one per question, exactly
 * the ones its Inbox lists (`viewShowsRow`, so asks on tasks the board hasn't loaded
 * count by their project too); All tasks = its open (not done) tasks; Pull requests =
 * `actionablePrs` (the review inbox's PRs that ask me to act, not about tasks); Off = 0.
 */
export function viewBadgeCount(
  view: ViewTaskSettings & { badge: ViewBadge },
  facts: ReadonlyMap<string, ViewTaskFacts>,
  asks: readonly OpenAskRow[] = [],
  actionablePrs = 0,
  triageCount = 0
): number {
  if (view.badge === 'off') return 0
  if (view.badge === 'prs') return actionablePrs
  if (view.badge === 'triage') return triageCount
  let n = 0
  if (view.badge === 'asks') {
    for (const a of asks)
      if (viewShowsRow(view, facts.get(a.taskId), { projectId: a.projectId, asking: true })) n++
    return n
  }
  for (const f of facts.values()) if (viewShowsTask(view, f) && !f.done) n++
  return n
}

/** A view card's summary: how many of its tasks need you and how many are running. */
export function viewSummaryCounts(
  view: ViewTaskSettings,
  facts: Iterable<ViewTaskFacts>
): { asking: number; running: number } {
  let asking = 0
  let running = 0
  for (const f of facts) {
    if (!viewShowsTask(view, f)) continue
    if (f.asking) asking++
    if (f.running) running++
  }
  return { asking, running }
}

/** A report as notifications need it. */
export interface NotifiableReport {
  id: string
  taskId: string
  /** `ask`, `note`, `todo`, … */
  type: string
  author: { type: string }
  projectId?: string | null
}

/** Whether a view's Notify me wants a report of this type (`prs`: none, PRs only). */
export function notifyWants(notify: ViewNotify, type: string): boolean {
  // `prs` and `triage` notify of their own things (ReviewNotifier, TriageNotifier).
  return notify === 'all' || (notify === 'asks' && type === 'ask')
}

/**
 * The view a new report notifies through, or null: the first view (sidebar order) whose
 * Notify me wants its type and whose projects and task filters take its task. One report is one
 * notification, however many views match.
 *
 * What people write themselves (answers, hand-offs, take-backs: author `user`) never
 * notifies: the person did it, or a teammate answered for them. Agents' and hooks'
 * reports do. A new ask makes its task one that needs you. A task whose facts are
 * unknown counts by its project, for views showing everything (or, for an ask, what
 * needs you).
 */
export function notifyingView<V extends ViewTaskSettings & { notify: ViewNotify }>(
  views: readonly V[],
  report: NotifiableReport,
  facts: ViewTaskFacts | undefined
): V | null {
  if (report.author.type === 'user') return null
  for (const view of views) {
    if (!notifyWants(view.notify, report.type)) continue
    const row = { projectId: report.projectId, asking: report.type === 'ask' }
    if (viewShowsRow(view, facts, row)) return view
  }
  return null
}

/** What the app reads from agent reports (`reportNeeds`). */
export interface ReportNeeds {
  /** Each task's newest note: the Tasks blocks' status lines. */
  lines: boolean
  /** Tasks with an open ask. */
  asks: boolean
  /** The newest reports (status lines are read from them too). */
  recent: boolean
}

/**
 * What the app must read from agent reports for what the sidebar and the shown view
 * show, and for what notifies — and nothing more:
 * - the shown space's Tasks blocks: status lines (recent reports), and the agent group
 *   when they read it (asks: an open ask puts a task in Needs you);
 * - its Views blocks: a badge counting questions, any count of a view showing what
 *   needs you, and the cards' "need you" summary (asks);
 * - the shown view, when it filters on Needs me (asks);
 * - every view that notifies: on new questions or only for what needs you (asks), on
 *   everything (recent).
 */
export function reportNeeds(input: {
  space: Space | undefined
  views: readonly ViewDef[]
  activeViewId: string | null
}): ReportNeeds {
  let lines = false
  let asks = false
  let recent = false
  for (const block of input.space?.blocks ?? []) {
    if (block.type === 'tasks') {
      if (block.config.statusLine) lines = true
      if (tasksBlockReadsAgentGroup(block.config)) asks = true
    }
    if (block.type !== 'views') continue
    const picked = block.config.viewIds ? new Set(block.config.viewIds) : null
    for (const v of input.views) {
      if (picked && !picked.has(v.id)) continue
      if (block.config.style === 'cards') asks = true
      if (
        block.config.counts &&
        (v.badge === 'asks' || (v.badge === 'all' && v.taskFilters.includes('needs')))
      )
        asks = true
    }
  }
  for (const v of input.views) {
    const needs = v.taskFilters.includes('needs')
    if (v.id === input.activeViewId && needs) asks = true
    if (v.notify === 'off') continue
    if (v.notify === 'asks' || needs) asks = true
    if (v.notify === 'all') recent = true
  }
  return { lines, asks, recent: recent || lines }
}
