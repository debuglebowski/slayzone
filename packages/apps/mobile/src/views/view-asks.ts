/**
 * The questions agents asked (`slay report ask`, the hubs' `reports.asks`), as one view
 * on the phone shows them: every signed-in hub's in one list, cut to the view's project
 * and "Show" filter, open ones one card at a time.
 *
 * What each "Show" choice keeps, from what the app already has of every hub (its board
 * and its agent sessions, `HubFeed`) and of the ask itself:
 *
 *   all      every question.
 *   needs    the questions waiting on the user: not handed to an agent (✦ Send to
 *            agent) and not with the task's orchestrator until it forwards them —
 *            desktop Inbox's "Only questions for me".
 *   running  questions of a task whose agent runs (any of its sessions running,
 *            starting or in the background).
 *   review   questions of a task in a review status: its column's id or name says
 *            "review" (the default workflow's Review, a custom "In review"), unless the
 *            column is a done or canceled one.
 *   bugs     questions of a task tagged "bug" (or "bugs"), any case.
 *
 * A question whose task is not on its hub's board (yet) passes only `all` and `needs`.
 * Answered questions (the history) are cut by the view's project and its task filters;
 * `needs` is about open questions only and keeps every answered one.
 *
 * Rows are keyed by hub AND ask id: hubs of one user may share ids (see `hub-board.ts`).
 * Pure: no React, no hub.
 */
import type { HubEntry } from '@slayzone/platform/hub-registry'
import type { ReportAuthor } from '@slayzone/task-contracts'
import type { TerminalState } from '@slayzone/terminal-contracts'
import { taskAgentSessions } from '../agents/hub-agents'
import { projectStatuses } from '../board/board-model'
import type { BoardProject, BoardTask, HubFeed } from '../hub-board'
import type { RouterOutputs } from '../trpc'
import type { ViewTaskFilter } from '@slayzone/tabs-state/views'
import type { PhoneView } from './phone-views'

/** One question as a hub lists it (`reports.asks`): the ask, its task and who holds it. */
export type HubAsk = RouterOutputs['reports']['asks'][number]

/** How one hub's list of questions loaded. */
export interface AsksLoad {
  /** The last list loaded (kept while a reload fails); undefined = none yet. */
  asks: readonly HubAsk[] | undefined
  pending: boolean
  /** Why the last load failed; null = it didn't. */
  error: string | null
}

/** Who is who on a hub with login: the signed-in user and every user's name by id. */
export interface HubPeopleNames {
  viewerId: string
  names: ReadonlyMap<string, string>
}

/** What one signed-in hub has delivered of its questions. */
export interface HubAsks {
  hub: HubEntry
  open: AsksLoad
  /** Loaded only while a screen shows the answered ones. */
  answered: AsksLoad
  /** Null on a hub without login (one user: every answer by a person is "You"). */
  people: HubPeopleNames | null
}

/** One question in the merged list. */
export interface ViewAsk {
  /** Unique across hubs. */
  key: string
  hubId: string
  hubLabel: string
  ask: HubAsk
}

export const askKey = (hubId: string, askId: string): string => `${hubId}\n${askId}`

/**
 * Every hub's questions in one list: open ones the longest waiting first (desktop
 * Inbox's order — no ranking), answered ones the newest answer first.
 */
export function mergeAsks(hubs: readonly HubAsks[], state: 'open' | 'answered'): ViewAsk[] {
  const rows: ViewAsk[] = []
  for (const { hub, open, answered } of hubs) {
    for (const ask of (state === 'open' ? open : answered).asks ?? []) {
      rows.push({ key: askKey(hub.id, ask.id), hubId: hub.id, hubLabel: hub.label, ask })
    }
  }
  const time = (row: ViewAsk): string =>
    state === 'open' ? row.ask.createdAt : (row.ask.answer?.createdAt ?? '')
  // Stable: equal times keep hub (sign-in) order.
  return rows.sort((a, b) =>
    state === 'open' ? time(a).localeCompare(time(b)) : time(b).localeCompare(time(a))
  )
}

/**
 * Who has an open question, if not the user: the agent it was handed to, else the
 * task's orchestrator until it forwards the question (desktop Inbox's "with X").
 */
export function holderOf(ask: HubAsk): string | null {
  if (ask.handedTo) return ask.handedToTitle ?? 'an agent'
  if (ask.controllerId && !ask.forwardedAt) return ask.controllerTitle
  return null
}

/** Who answered: "You", a teammate's name (a hub with login), "In the agent", an agent. */
export function whoAnswered(author: ReportAuthor, people: HubPeopleNames | null): string {
  switch (author.type) {
    case 'hook':
      return 'In the agent'
    case 'agent':
      return author.id ?? 'An agent'
    case 'user':
      if (!people) return 'You'
      if (author.id !== null && author.id === people.viewerId) return 'You'
      // Unknown: no id recorded, the names not loaded yet, or a former user.
      return (author.id !== null && people.names.get(author.id)) || 'Someone'
  }
}

/** What the app knows of a question's task on its hub. */
export interface AskTask {
  task: BoardTask | undefined
  project: BoardProject | undefined
  running: boolean
  inReview: boolean
  bug: boolean
}

const RUNNING: ReadonlySet<TerminalState> = new Set(['running', 'starting', 'background'])
/** "Review", "In review", "in_review", "Code review"; not "Reviewed". */
const REVIEW = /(?:^|[^a-z])review(?!ed)/i
const BUG_TAGS: ReadonlySet<string> = new Set(['bug', 'bugs'])

/** The question's task on its hub's board, with what the "Show" filters ask of it. */
export function askTaskOf(feed: HubFeed | undefined, taskId: string): AskTask {
  const data = feed?.board.data
  const task = data?.tasks.find((t) => t.id === taskId)
  if (!feed || !data || !task) {
    return { task: undefined, project: undefined, running: false, inReview: false, bug: false }
  }
  const project = data.projects.find((p) => p?.id === task.project_id) ?? undefined
  const running = taskAgentSessions(feed.agents.state, taskId).some((s) => RUNNING.has(s.state))
  const column = project ? projectStatuses(project).find((c) => c.id === task.status) : undefined
  const closed = column?.category === 'completed' || column?.category === 'canceled'
  const inReview = !closed && (REVIEW.test(task.status) || REVIEW.test(column?.label ?? ''))
  const tags = (data.tags ?? []) as ReadonlyArray<{ id: string; name: string }>
  const tagIds = new Set(data.taskTags[task.id] ?? [])
  const bug = tags.some((t) => tagIds.has(t.id) && BUG_TAGS.has(t.name.trim().toLowerCase()))
  return { task, project, running, inReview, bug }
}

function passesFilter(filter: ViewTaskFilter, row: ViewAsk, task: AskTask, open: boolean): boolean {
  switch (filter) {
    case 'needs':
      return !open || holderOf(row.ask) === null
    case 'running':
      return task.running
    case 'review':
      return task.inReview
    case 'bugs':
      return task.bug
  }
}

/** The questions of `rows` a view shows: its projects, then any of its task filters. */
export function asksForView(
  view: Pick<PhoneView, 'projectIds' | 'taskFilters'>,
  rows: readonly ViewAsk[],
  feeds: readonly HubFeed[],
  state: 'open' | 'answered' = 'open'
): ViewAsk[] {
  const feedOf = new Map(feeds.map((f) => [f.hub.id, f]))
  const { projectIds, taskFilters } = view
  return rows.filter((row) => {
    if (projectIds.length > 0 && !projectIds.includes(row.ask.projectId)) return false
    if (taskFilters.length === 0) return true
    const task = askTaskOf(feedOf.get(row.hubId), row.ask.taskId)
    return taskFilters.some((f) => passesFilter(f, row, task, state === 'open'))
  })
}

/** A view's count in the list: its open questions; null when its badge is off. */
export function viewCount(
  view: PhoneView,
  open: readonly ViewAsk[],
  feeds: readonly HubFeed[]
): number | null {
  return view.badge === 'off' ? null : asksForView(view, open, feeds).length
}

/** The Views tab's badge: the open questions of the views counted (each question once). */
export function phoneBadgeCount(
  views: readonly PhoneView[],
  open: readonly ViewAsk[],
  feeds: readonly HubFeed[]
): number {
  const keys = new Set<string>()
  for (const view of views) {
    if (!view.phone || view.badge === 'off') continue
    for (const row of asksForView(view, open, feeds)) keys.add(row.key)
  }
  return keys.size
}

/**
 * The cards in the order the phone deals them: the view's open questions, the ones
 * skipped this visit moved to the back (in the order they were skipped).
 */
export function cardQueue(open: readonly ViewAsk[], skipped: readonly string[]): ViewAsk[] {
  const later = new Set(skipped)
  const now = open.filter((row) => !later.has(row.key))
  const byKey = new Map(open.map((row) => [row.key, row]))
  const back = skipped.flatMap((key) => {
    const row = byKey.get(key)
    return row ? [row] : []
  })
  return [...now, ...back]
}

/** How long a question has waited: "4m", "2h 5m", "3d 1h". */
export function waitedFor(createdAt: string, now: number): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(createdAt)) / 60_000))
  if (!Number.isFinite(minutes)) return ''
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ${minutes % 60}m`
  return `${Math.floor(hours / 24)}d ${hours % 24}h`
}
