import type { TerminalState } from '@slayzone/terminal-contracts'
import { isTerminalStatus, isTriageStatus, type ColumnConfig } from '@slayzone/workflow'
import { isTaskSnoozed } from './snooze'
import { OUT_OF_NEEDS_YOU, type NeedsYouScope } from './needs-you-rules'
import type { Task } from './types'

export function mainAgentTabId(task: Pick<Task, 'id' | 'main_agent_tab_id'>): string {
  return task.main_agent_tab_id ?? task.id
}

export function mainAgentSessionId(task: Pick<Task, 'id' | 'main_agent_tab_id'>): string {
  return `${task.id}:${mainAgentTabId(task)}`
}

/**
 * Where a task's agent stands, from the user's point of view — the ONE rule every
 * surface groups by (sidebar Tasks blocks, Slay Mode, the app badge, the phone, Slack).
 *
 * Which tasks can need you is the user's Needs you rules (`needs-you-rules.ts`), judged
 * per task as its {@link NeedsYouScope}: with its agent stopped, and with an agent asking.
 *
 * The group follows the task's MAIN agent only; subagents, Monitors and background
 * jobs never change it. One exception: a clear blocker from ANY agent (main or
 * subagent) — a question / plan approval, a permission prompt, an MCP elicitation —
 * puts the task in Needs you when the rules let an asking agent in. Agent state only:
 * what an agent reported never does.
 *
 * - `needs-you`: an agent asks (`blocked`) and the rules hold for it asking, OR the main
 *   agent is not working (finished its turn, idle at its prompt, errored, only subagents
 *   left — `background` —, paused — `hibernated` —, or no live agent at all: never
 *   started, or gone) and the rules hold for it stopped.
 * - `running`: the main agent is working (or starting), nothing it asks needs you.
 * - `idle`: the main agent stopped (or is paused) outside the rules.
 * - `none`: no live agent, outside the rules.
 *
 * A done task never needs you: it groups as outside the rules with nothing blocking (a
 * stop reads `idle`), on every surface alike. Snoozed and blocked tasks
 * ({@link isTaskHeld}) wait on something else, not on you: see {@link taskAgentGroup}.
 *
 * Paused (hibernated: paused by the user or idle-closed, resumes on reopen) is no group
 * of its own: it is a stopped main agent like any other. The dot shows the pause.
 *
 * Unread (`needs_attention`, the dot) is a separate fact and never decides the group.
 */
export type AgentGroup = 'needs-you' | 'running' | 'idle' | 'none'

/** The groups in display order, with their labels. */
export const AGENT_GROUPS: ReadonlyArray<{ key: AgentGroup; label: string }> = [
  { key: 'needs-you', label: 'Needs you' },
  { key: 'running', label: 'Running' },
  { key: 'idle', label: 'Idle' },
  { key: 'none', label: 'No agent' }
]

/**
 * Where a task's status puts it for the agent group: `triage` (a triage column, not yet
 * accepted; the rules decide, by its column kind), `open`, or `done` (each surface decides done as it shows it: a completed
 * or terminal column, archived, …). See {@link taskStage}.
 */
export type TaskStage = 'triage' | 'open' | 'done'

/** A task's {@link TaskStage}: `done` (the caller's verdict) wins, then a triage column. */
export function taskStage(
  status: string,
  columns: ColumnConfig[] | null | undefined,
  done: boolean
): TaskStage {
  if (done) return 'done'
  return isTriageStatus(status, columns) ? 'triage' : 'open'
}

/** {@link taskStage} by the columns alone: done is a terminal (completed or canceled) column. */
export function statusStage(status: string, columns: ColumnConfig[] | null | undefined): TaskStage {
  return taskStage(status, columns, isTerminalStatus(status, columns))
}

export interface AgentGroupFacts {
  /** The main agent's state (`taskId:taskId`); undefined: no session known. */
  mainState: TerminalState | undefined
  /** Any agent session of the task is clearly blocked on the user
   *  (`isSessionBlocked` over its sessions). Sessions only: reports never block. */
  blocked: boolean
  /** Whether the Needs you rules hold for the task, stopped and asking (`needsYouScope`). */
  scope: NeedsYouScope
  /** Where its status puts it: done never needs you. */
  stage: TaskStage
}

export function agentGroup({ mainState, blocked, scope, stage }: AgentGroupFacts): AgentGroup {
  if (stage === 'done')
    return agentGroup({ mainState, blocked: false, scope: OUT_OF_NEEDS_YOU, stage: 'open' })
  if (blocked && scope.asking) return 'needs-you'
  switch (mainState) {
    case 'running':
    case 'starting':
      return 'running'
    case 'idle':
    case 'error':
    case 'background':
    case 'hibernated':
      return scope.stopped ? 'needs-you' : 'idle'
    default:
      // No live agent (never started, or gone).
      return scope.stopped ? 'needs-you' : 'none'
  }
}

/** The task fields the agent group reads besides its rules' scope. */
export type AgentGroupTask = Pick<Task, 'snoozed_until' | 'is_blocked'> &
  Partial<Pick<Task, 'blocked_now'>>

/**
 * Whether the task waits on something else, not on you: snoozed (until its snooze
 * lapses, `snooze.ts`) or blocked — by hand, by a task not there yet, by a task on
 * another hub (`blocked_now`, kept by the hub; a hub too old to send it: the flag set by
 * hand). `now`: epoch ms (default: the clock).
 */
export function isTaskHeld(task: AgentGroupTask, now: number = Date.now()): boolean {
  if (isTaskSnoozed(task, now)) return true
  return task.blocked_now ?? !!task.is_blocked
}

/**
 * {@link agentGroup} for a task row; `stage`: where its status puts it ({@link taskStage});
 * `scope`: what the Needs you rules say of it (`taskNeedsYouScope`). Snoozed at `now`:
 * never Needs you, not even an agent asking (`snooze.ts`: "not now"). Blocked: a stop
 * waits on what blocks it; an agent asking still waits on you.
 */
export function taskAgentGroup(
  task: AgentGroupTask,
  mainState: TerminalState | undefined,
  blocked: boolean,
  stage: TaskStage,
  scope: NeedsYouScope,
  now: number = Date.now()
): AgentGroup {
  return agentGroup({ mainState, blocked, scope: heldScope(task, scope, now), stage })
}

/** `scope` as the task stands now: snoozed → out; blocked → out unless an agent asks. */
export function heldScope(
  task: AgentGroupTask,
  scope: NeedsYouScope,
  now: number = Date.now()
): NeedsYouScope {
  if (isTaskSnoozed(task, now)) return OUT_OF_NEEDS_YOU
  if (isTaskHeld(task, now)) return { stopped: false, asking: scope.asking }
  return scope
}
