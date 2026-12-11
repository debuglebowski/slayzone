import type { TerminalState } from '@slayzone/terminal-contracts'
import { isTaskSnoozed } from './snooze'
import type { Task } from './types'

/**
 * Where a task's agent stands, from the user's point of view — the ONE rule every
 * surface groups by (sidebar Tasks blocks, SuperSlay, the app badge, …).
 *
 * The group follows the task's MAIN agent only; subagents, Monitors and background
 * jobs never change it. One exception: a clear blocker from ANY agent (main or
 * subagent) — a question / plan approval, a permission prompt, an MCP elicitation —
 * puts the task in Needs you. Agent state only: what an agent reported never does.
 *
 * - `needs-you`: blocked, OR the main agent is not working (finished its turn, idle at
 *   its prompt, errored, only subagents left — `background` —, paused — `hibernated` —,
 *   or no live agent at all: never started, or gone) and the user has not acknowledged
 *   the task. A finished turn needs you on purpose; an error is a stop like any other
 *   (acknowledgeable), not a permanent blocker. A NEW task starts unacknowledged
 *   (`untouched`, Task): it needs you until acknowledged or its agent runs a real turn,
 *   however it was created and whether its agent started or not.
 * - `running`: the main agent is working (or starting), nothing blocks.
 * - `idle`: the main agent stopped (or is paused) and the user acknowledged it.
 * - `none`: no live agent, and the user acknowledged the task.
 *
 * A done task never needs you: it groups as if acknowledged with nothing blocking
 * (a stop reads `idle`), on every surface alike.
 *
 * Paused (hibernated: paused by the user or idle-closed, resumes on reopen) is no group
 * of its own: it is a stopped main agent like any other. The dot shows the pause.
 *
 * Unread (`needs_attention`, the dot) is a separate fact and never decides the group.
 *
 * Snoozed (`snooze.ts`): a task is neither unacknowledged nor blocked while snoozed —
 * never Needs you — and its agent shows where it stands otherwise (`taskAgentGroup`).
 */
export type AgentGroup = 'needs-you' | 'running' | 'idle' | 'none'

/** The groups in display order, with their labels. */
export const AGENT_GROUPS: ReadonlyArray<{ key: AgentGroup; label: string }> = [
  { key: 'needs-you', label: 'Needs you' },
  { key: 'running', label: 'Running' },
  { key: 'idle', label: 'Idle' },
  { key: 'none', label: 'No agent' }
]

export interface AgentGroupFacts {
  /** The main agent's state (`taskId:taskId`); undefined: no session known. */
  mainState: TerminalState | undefined
  /** The user acknowledged the stopped main agent (`isAcknowledged`). */
  acknowledged: boolean
  /** Any agent session of the task is clearly blocked on the user
   *  (`isSessionBlocked` over its sessions). Sessions only: reports never block. */
  blocked: boolean
  /** The task is done (its status is in a completed column): never needs you. */
  done: boolean
}

export function agentGroup({
  mainState,
  acknowledged,
  blocked,
  done
}: AgentGroupFacts): AgentGroup {
  if (done) return agentGroup({ mainState, acknowledged: true, blocked: false, done: false })
  if (blocked) return 'needs-you'
  switch (mainState) {
    case 'running':
    case 'starting':
      return 'running'
    case 'idle':
    case 'error':
    case 'background':
    case 'hibernated':
      return acknowledged ? 'idle' : 'needs-you'
    default:
      // No live agent (never started, or gone).
      return acknowledged ? 'none' : 'needs-you'
  }
}

/** The task fields the agent group reads. */
export type AgentGroupTask = Pick<
  Task,
  'acknowledged' | 'needs_attention' | 'snoozed_until' | 'snooze_wake_on' | 'untouched'
>

/**
 * Whether the user acknowledged the task's stopped agent. A snoozed task counts as
 * acknowledged (`snooze.ts`: nothing needs you until it wakes). A hub too old to send
 * the field: NOT unread — how the column was backfilled, so such a hub's tasks group as
 * they did before acknowledging existed. `now`: epoch ms (default: the clock).
 */
export function isAcknowledged(task: AgentGroupTask, now: number = Date.now()): boolean {
  if (isTaskSnoozed(task, now)) return true
  return task.acknowledged ?? !task.needs_attention
}

/**
 * Whether "Acknowledge" would move the task out of Needs you: its main agent is not
 * working (finished, errored, only subagents left, paused, none — a new task, or its
 * agent gone) and the user has not acknowledged it yet.
 * A blocker keeps the task in Needs you either way; it is not part of this.
 */
export function canAcknowledge(
  task: AgentGroupTask,
  mainState: TerminalState | undefined,
  now: number = Date.now()
): boolean {
  return taskAgentGroup(task, mainState, false, false, now) === 'needs-you'
}

/**
 * {@link agentGroup} for a task row; `done`: its status is in a completed column.
 * Snoozed at `now`: acknowledged and not blocked, so never Needs you (`snooze.ts`).
 */
export function taskAgentGroup(
  task: AgentGroupTask,
  mainState: TerminalState | undefined,
  blocked: boolean,
  done: boolean,
  now: number = Date.now()
): AgentGroup {
  return agentGroup({
    mainState,
    acknowledged: isAcknowledged(task, now),
    blocked: blocked && !isTaskSnoozed(task, now),
    done
  })
}
