/**
 * What a board card shows beyond its title, as plain data — desktop's `KanbanCard`:
 * the agent dot (`agentDotOf`, desktop's `TerminalProgressDot`: the MAIN agent's state
 * only), the unread diamond (its own fact, never the group), the background marker
 * (subagents, Monitors and background jobs beside the main agent; dev servers not
 * counted — `backgroundMarkerOf`), the subtask ring (done/total; done = a completed
 * column), the task's tags in its own order, Blocked, overdue (a due date before today
 * on a task not finished).
 * Plus the attention counts the header's 🔔 and the project switcher show.
 */
import { initialsOf, PRIORITY_LABELS, todayISO } from '@slayzone/tasks/board'
import {
  backgroundMarkerLabel,
  backgroundMarkerOf,
  type TerminalState
} from '@slayzone/terminal-contracts'
import { ALIVE_STATES } from '@slayzone/terminal/terminal-state'
import {
  isCompletedStatus,
  isTerminalStatus,
  resolveColumns,
  type WorkflowCategory
} from '@slayzone/workflow'
import { formatEstimate, parseEstimateScale } from '@slayzone/projects-contracts'
import { isUnread, mainAgentSessionId } from '@slayzone/task-contracts'
import { mergeHubAgents, taskAgentSessions, taskIdOfSession } from '../agents/hub-agents'
import { type BoardProject, type BoardTask, type HubFeed, rowKey } from '../hub-board'
import { dueDayLabel } from '../task-edit/fields'

/** Desktop's agent dot, the MAIN agent's state only: green = working, sky = stopped
 *  (idle; also with only subagents left — they show in the background marker), red =
 *  error, ❙❙ = paused. Needs you and unread never colour it. */
export type AgentDot = 'running' | 'idle' | 'error' | 'hibernated'

/** The dot of a main agent in `state`; null: none to show. */
export function agentDotOf(state: TerminalState | undefined): AgentDot | null {
  if (!state) return null
  switch (state) {
    case 'starting':
    case 'running':
      return 'running'
    case 'background':
    case 'idle':
      return 'idle'
    case 'error':
      return 'error'
    case 'hibernated':
      return 'hibernated'
    case 'dead':
      return null
  }
}

/** Most active first (as the agents list ranks a task's sessions). */
const ACTIVITY: Readonly<Record<TerminalState, number>> = {
  running: 0,
  background: 1,
  starting: 2,
  idle: 3,
  error: 4,
  hibernated: 5,
  dead: 6
}

/** The state of a task's busiest session; undefined = it has none. */
export function taskAgentState(
  feed: HubFeed,
  taskId: string,
  mainTabId = taskId
): TerminalState | undefined {
  const sessions = taskAgentSessions(feed.agents.state, taskId)
  sessions.sort(
    (a, b) =>
      ACTIVITY[a.state] - ACTIVITY[b.state] ||
      Number(b.tabId === mainTabId) - Number(a.tabId === mainTabId)
  )
  return sessions[0]?.state
}

/** Tasks with an alive session (running, background, idle): desktop's `useActiveTaskIds`,
 * the list's "Activity" grouping. */
export function aliveTaskIds(feed: HubFeed): Set<string> {
  const ids = new Set<string>()
  for (const [sessionId, state] of Object.entries(feed.agents.state.byId)) {
    if (ALIVE_STATES.has(state)) ids.add(taskIdOfSession(sessionId))
  }
  return ids
}

export function taskAgentDot(feed: HubFeed, task: BoardTask): AgentDot | null {
  return agentDotOf(taskAgentState(feed, task.id, task.main_agent_tab_id ?? task.id))
}

/** What the background marker shows: the count, and its breakdown (read aloud). */
export interface CardBackground {
  count: number
  /** "2 subagents working · 1 monitor". */
  label: string
}

/** The background marker of the task's main session; null when nothing to count. */
export function taskBackground(
  feed: HubFeed,
  taskId: string,
  mainTabId = taskId
): CardBackground | null {
  const marker = backgroundMarkerOf(
    feed.agents.state.workById[mainAgentSessionId({ id: taskId, main_agent_tab_id: mainTabId })]
  )
  return marker ? { count: marker.count, label: backgroundMarkerLabel(marker) } : null
}

export interface CardTag {
  id: string
  name: string
  color: string
  textColor: string
}

/** The hub user a task is assigned to, as the card's badge shows them. */
export interface CardAssignee {
  initials: string
  name: string
  /** The viewer's own (drawn in the primary colour, like desktop). */
  mine: boolean
}

/** The hub's people, for naming an assignee (only a hub with login has them). */
export interface CardPeople {
  viewerId: string | null
  nameOf: (userId: string) => string
}

export interface CardModel {
  dot: AgentDot | null
  /** The task's `needs_attention` (masked while snoozed): a diamond after the title. */
  unread: boolean
  /** Work beside the main agent; null = none. */
  background: CardBackground | null
  /** null = nobody assigned, or a hub without people. */
  assignee: CardAssignee | null
  /** null = no subtasks. */
  subtasks: { done: number; total: number } | null
  tags: CardTag[]
  blocked: boolean
  overdue: boolean
  /** The estimate on its project's scale (`M`, `5`); null = none, or estimates off. */
  estimate: string | null
}

export function cardModel(
  feed: HubFeed,
  task: BoardTask,
  project: BoardProject | undefined,
  today: string = todayISO(),
  people?: CardPeople | null
): CardModel {
  const data = feed.board.data
  const columns = project?.columns_config
  const subs = data ? data.tasks.filter((t) => t.parent_id === task.id && !t.archived_at) : []
  const allTags = new Map(
    ((data?.tags ?? []) as Array<{ id: string; name: string; color: string; text_color: string }>)
      .filter((t) => t && typeof t.id === 'string')
      .map((t) => [t.id, t])
  )
  const tags: CardTag[] = []
  for (const id of data?.taskTags[task.id] ?? []) {
    const tag = allTags.get(id)
    if (tag) tags.push({ id, name: tag.name, color: tag.color, textColor: tag.text_color })
  }
  const assigned = (task as { assignee_user_id?: string | null }).assignee_user_id ?? null
  const assigneeName = assigned && people ? people.nameOf(assigned) : null
  return {
    dot: taskAgentDot(feed, task),
    unread: isUnread(task),
    background: taskBackground(feed, task.id, task.main_agent_tab_id ?? task.id),
    assignee:
      assigned && assigneeName
        ? {
            initials: initialsOf(assigneeName),
            name: assigneeName,
            mine: assigned === people?.viewerId
          }
        : null,
    subtasks:
      subs.length > 0
        ? {
            done: subs.filter((t) => isCompletedStatus(t.status, columns)).length,
            total: subs.length
          }
        : null,
    tags,
    blocked: data?.blockedTaskIds.includes(task.id) ?? false,
    overdue: Boolean(
      task.due_date && task.due_date < today && !isTerminalStatus(task.status, columns)
    ),
    estimate:
      formatEstimate(
        parseEstimateScale(project?.estimate_scale),
        task.task_size_estimate ?? null
      ) || null
  }
}

/** Agents in Needs you, per project: by `rowKey(hubId, projectId)`. */
export function projectWaitingCounts(feeds: readonly HubFeed[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const row of mergeHubAgents(feeds)) {
    if (row.group !== 'needs-you') continue
    const key = rowKey(row.hubId, row.task.project_id)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return counts
}

/** The 🔔 count: agents of every hub in Needs you. */
export function waitingAgentCount(feeds: readonly HubFeed[]): number {
  return mergeHubAgents(feeds).filter((r) => r.group === 'needs-you').length
}

export interface StatusLook {
  label: string
  category: WorkflowCategory
  /** The column's workflow tone (`gray`, `blue` …; theme.ts paints it). */
  tone: string
}

/** A status as desktop draws it: its column's label, category (the icon) and tone. */
export function statusCategoryOf(status: string, project: BoardProject | undefined): StatusLook {
  const column = resolveColumns(project?.columns_config).find((c) => c.id === status)
  if (!column) return { label: status, category: 'unstarted', tone: 'gray' }
  return { label: column.label, category: column.category, tone: column.color }
}

/** What a card's agent dot says, read aloud. */
const AGENT_SPOKEN: Readonly<Record<AgentDot, string>> = {
  running: 'agent running',
  idle: 'agent idle',
  error: 'agent failed',
  hibernated: 'agent hibernated'
}

/**
 * A card read aloud (VoiceOver): everything it shows — title, status, priority, due date, estimate
 * (overdue said so), blocked, the sub-task count, what its agent is doing and who it is
 * assigned to.
 */
export function cardAccessibilityLabel(
  task: Pick<BoardTask, 'title' | 'priority' | 'due_date'>,
  model: CardModel,
  status: string,
  today: string = todayISO()
): string {
  const parts = [task.title, status, PRIORITY_LABELS[task.priority] ?? `Priority ${task.priority}`]
  if (task.due_date)
    parts.push(`${model.overdue ? 'overdue' : 'due'} ${dueDayLabel(task.due_date, today)}`)
  if (model.estimate) parts.push(`estimate ${model.estimate}`)
  if (model.blocked) parts.push('blocked')
  if (model.subtasks) parts.push(`${model.subtasks.done} of ${model.subtasks.total} sub-tasks done`)
  if (model.dot) parts.push(AGENT_SPOKEN[model.dot])
  if (model.background) parts.push(model.background.label)
  if (model.unread) parts.push('unread')
  if (model.assignee) parts.push(`assigned to ${model.assignee.mine ? 'you' : model.assignee.name}`)
  return parts.join(', ')
}
