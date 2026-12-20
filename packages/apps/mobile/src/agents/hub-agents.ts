/**
 * Every signed-in hub's agents in one list, as plain data. Each hub's feed carries its
 * agent sessions (`HubAgentSessions`: the shared terminal-state rules applied to that
 * hub's pushes and snapshots, `use-hub-agent-sessions.ts`) beside its board; a row
 * joins a task's sessions with the task's board row (title, unread, column).
 *
 * A task's group is the shared rule (`taskAgentGroup`, `@slayzone/task-contracts`):
 * it follows the MAIN agent's state and what the user's Needs you rules on that hub say
 * of the task (`feedNeedsYouContext`: the rules, the column's kind, its tags, whether
 * another task orchestrates it), and a session clearly blocked on the user
 * (`isSessionBlocked` over the hub's `waitingById`) puts the task in Needs you when the
 * rules let an asking agent in. Unread is a mark of its own; it never decides the
 * group. A hub too old to send blockers or the rules keeps working: nothing blocks, and
 * the default rules stand.
 *
 * Session ids are `<task id>:<tab id>`; a task's main tab has the task's id, so its
 * main session is `<task id>:<task id>`. Rows are keyed by hub AND task (hubs may
 * share task ids, see `hub-board.ts`).
 */
import {
  AGENT_GROUPS,
  type AgentGroup,
  type AgentGroupTask,
  boardNeedsYouContext,
  isUnread,
  type NeedsYouContext,
  type NeedsYouScope,
  type NeedsYouScopeTask,
  needsYouVerdict,
  type NeedsYouVerdict,
  statusStage,
  taskAgentGroup,
  taskNeedsYouScope,
  type TaskStage
} from '@slayzone/task-contracts'
import type { ColumnConfig } from '@slayzone/workflow'
import { isSessionBlocked, type TerminalState } from '@slayzone/terminal-contracts'
import { EMPTY_TERMINAL_STATE, type TerminalStateData } from '@slayzone/terminal/terminal-state'
import type { BoardProject, BoardTask, HubFeed } from '../hub-board'
import { rowKey } from '../hub-board'

/** One hub's agent sessions. */
export interface HubAgentSessions {
  /** Per session: state, the 💤 marker, background-job counts (shared rules). */
  state: TerminalStateData
  /** The first snapshot (`pty.sessionList` + the hibernated set) is in. */
  loaded: boolean
  /** Why the last snapshot failed; null = it didn't. */
  error: string | null
}

export const NO_AGENT_SESSIONS: HubAgentSessions = {
  state: EMPTY_TERMINAL_STATE,
  loaded: false,
  error: null
}

export const taskIdOfSession = (sessionId: string): string => {
  const at = sessionId.indexOf(':')
  return at === -1 ? sessionId : sessionId.slice(0, at)
}

export const tabIdOfSession = (sessionId: string): string => {
  const at = sessionId.indexOf(':')
  return at === -1 ? sessionId : sessionId.slice(at + 1)
}

export const sessionIdOf = (taskId: string, tabId: string): string => `${taskId}:${tabId}`

/** The state of the task's MAIN agent (`<task id>:<task id>`); undefined = none known. */
export function taskMainState(
  state: TerminalStateData,
  taskId: string,
  tabId = taskId
): TerminalState | undefined {
  return state.byId[sessionIdOf(taskId, tabId)]
}

/** Whether a session of the task is clearly blocked on the user (`isSessionBlocked`). */
export function sessionsBlocked(state: TerminalStateData, taskId: string): boolean {
  for (const [sessionId, waiting] of Object.entries(state.waitingById ?? {})) {
    if (taskIdOfSession(sessionId) === taskId && isSessionBlocked(waiting)) return true
  }
  return false
}

/** A blocker of the task on `feed`'s hub: one of its sessions is blocked on the user. */
export function taskBlocked(feed: HubFeed, taskId: string): boolean {
  return sessionsBlocked(feed.agents.state, taskId)
}

/**
 * Where the task's status puts it (`statusStage`): done (a closed column of its project
 * on `feed`'s hub), in triage, or open.
 */
export function taskStageOn(
  feed: HubFeed,
  task: Pick<BoardTask, 'status' | 'project_id'>
): TaskStage {
  const project = feed.board.data?.projects.find((p) => p?.id === task.project_id)
  return statusStage(task.status, project?.columns_config)
}

const NO_TAGS: readonly string[] = []
/** One context per feed: a feed is a snapshot (a change reports a new one). */
const contexts = new WeakMap<HubFeed, NeedsYouContext>()

/**
 * What the Needs you rules read on `feed`'s hub (`taskNeedsYouScope`): the user's rules
 * there and who orchestrates whom (`feed.needsYou`; absent: the default rules, nothing
 * orchestrated), its projects' columns, its tasks' tags.
 */
export function feedNeedsYouContext(feed: HubFeed): NeedsYouContext {
  const known = contexts.get(feed)
  if (known) return known
  const data = feed.board.data
  const columns = new Map<string, ColumnConfig[] | null | undefined>()
  for (const p of data?.projects ?? []) if (p) columns.set(p.id, p.columns_config)
  const ctx = boardNeedsYouContext(
    feed.needsYou,
    (projectId) => columns.get(projectId),
    (taskId) => data?.taskTags[taskId] ?? NO_TAGS
  )
  contexts.set(feed, ctx)
  return ctx
}

/** What the Needs you rules on `feed`'s hub say of the task, stopped and asking. */
export function taskScopeOn(feed: HubFeed, task: NeedsYouScopeTask): NeedsYouScope {
  return taskNeedsYouScope(task, feedNeedsYouContext(feed))
}

/** The task fields its agent group reads (`taskGroupOf`). */
export type GroupedTask = AgentGroupTask & NeedsYouScopeTask & Pick<BoardTask, 'main_agent_tab_id'>

/** The task's agent group (`taskAgentGroup`) from what `feed`'s hub says. */
export function taskGroupOf(feed: HubFeed, task: GroupedTask): AgentGroup {
  return taskAgentGroup(
    task,
    taskMainState(feed.agents.state, task.id, task.main_agent_tab_id ?? task.id),
    taskBlocked(feed, task.id),
    taskStageOn(feed, task),
    taskScopeOn(feed, task)
  )
}

/**
 * Whether the task stands in Needs you for a notification about it (`needsYouVerdict`):
 * `in`, `out`, or `held` while its main agent is not live (the hub keeps what it told).
 */
export function taskNeedsYouVerdict(
  feed: HubFeed,
  task: GroupedTask & Pick<BoardTask, 'archived_at'>
): NeedsYouVerdict {
  return needsYouVerdict(
    task,
    taskMainState(feed.agents.state, task.id, task.main_agent_tab_id ?? task.id),
    taskBlocked(feed, task.id),
    taskStageOn(feed, task),
    taskScopeOn(feed, task)
  )
}

/** The groups' display order (`AGENT_GROUPS`). */
export const agentGroupRank = (group: AgentGroup): number =>
  AGENT_GROUPS.findIndex((g) => g.key === group)

/** A group's title ("Needs you", "Running" …). */
export const agentGroupTitle = (group: AgentGroup): string =>
  AGENT_GROUPS.find((g) => g.key === group)?.label ?? group

/** One of a task's agent sessions. */
export interface TaskAgentSession {
  sessionId: string
  tabId: string
  state: TerminalState
  backgroundJobs: number
}

/** The sessions of `taskId` this hub knows of, in the order it learned them. */
export function taskAgentSessions(state: TerminalStateData, taskId: string): TaskAgentSession[] {
  const out: TaskAgentSession[] = []
  for (const [sessionId, sessionState] of Object.entries(state.byId)) {
    if (taskIdOfSession(sessionId) !== taskId) continue
    out.push({
      sessionId,
      tabId: tabIdOfSession(sessionId),
      state: sessionState,
      backgroundJobs: state.workById[sessionId]?.jobs ?? 0
    })
  }
  return out
}

/** One task's agents in the merged list. */
export interface AgentRow {
  /** Unique across hubs. */
  key: string
  hubId: string
  hubLabel: string
  task: BoardTask
  project: BoardProject | undefined
  /** The session the row shows: the task's most active one (see `mergeHubAgents`). */
  sessionId: string
  state: TerminalState
  /** The MAIN agent's state (what the group follows); undefined = no main session. */
  mainState: TerminalState | undefined
  /** The shared agent group (`taskAgentGroup`). */
  group: AgentGroup
  /** A session of the task is blocked on the user. */
  blocked: boolean
  /** The task's `needs_attention` (the dot only). */
  unread: boolean
  /** Background jobs still running across the task's sessions. */
  backgroundJobs: number
}

/** Most active first: what a task "is doing" is what its busiest agent does. */
const ACTIVITY: Readonly<Record<TerminalState, number>> = {
  running: 0,
  background: 1,
  starting: 2,
  idle: 3,
  error: 4,
  hibernated: 5,
  dead: 6
}

/**
 * Every task with an agent session on any hub, one row per task: in the shared
 * groups' order (`AGENT_GROUPS`: Needs you first), then hubs in sign-in order, then
 * each hub's board order. A task shows its most active session (the main tab's on a
 * tie) while its group follows its main agent; a session whose task is not on the
 * board (yet) is left out — it has no title to show.
 */
export function mergeHubAgents(feeds: readonly HubFeed[]): AgentRow[] {
  const rows: Array<AgentRow & { order: number }> = []
  let order = 0
  for (const feed of feeds) {
    const { hub, board, agents } = feed
    const data = board.data
    if (!data) continue
    const byTask = new Map<string, TaskAgentSession[]>()
    for (const [sessionId, state] of Object.entries(agents.state.byId)) {
      const taskId = taskIdOfSession(sessionId)
      const list = byTask.get(taskId) ?? []
      list.push({
        sessionId,
        tabId: tabIdOfSession(sessionId),
        state,
        backgroundJobs: agents.state.workById[sessionId]?.jobs ?? 0
      })
      byTask.set(taskId, list)
    }
    if (byTask.size === 0) continue
    const projects = new Map<string, BoardProject>()
    for (const p of data.projects) if (p) projects.set(p.id, p)
    for (const task of data.tasks) {
      order++
      const own = byTask.get(task.id)
      if (!own) continue
      const mainTabId = task.main_agent_tab_id ?? task.id
      const shown = [...own].sort(
        (a, b) =>
          ACTIVITY[a.state] - ACTIVITY[b.state] ||
          Number(b.tabId === mainTabId) - Number(a.tabId === mainTabId)
      )[0]
      const mainState = taskMainState(agents.state, task.id, mainTabId)
      const blocked = taskBlocked(feed, task.id)
      rows.push({
        key: rowKey(hub.id, task.id),
        hubId: hub.id,
        hubLabel: hub.label,
        task,
        project: projects.get(task.project_id),
        sessionId: shown.sessionId,
        state: shown.state,
        mainState,
        group: taskAgentGroup(
          task,
          mainState,
          blocked,
          statusStage(task.status, projects.get(task.project_id)?.columns_config),
          taskScopeOn(feed, task)
        ),
        blocked,
        unread: isUnread(task),
        backgroundJobs: own.reduce((n, s) => n + s.backgroundJobs, 0),
        order
      })
    }
  }
  rows.sort((a, b) => agentGroupRank(a.group) - agentGroupRank(b.group) || a.order - b.order)
  return rows.map(({ order: _order, ...row }) => row)
}
