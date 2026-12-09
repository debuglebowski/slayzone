import type { TerminalState } from '@slayzone/terminal-contracts'
import type { Task } from './types'

/**
 * Where a task's agent stands, from the user's point of view — the ONE rule every
 * surface groups by (sidebar Tasks blocks, SuperSlay, the app badge, …).
 *
 * The group follows the task's MAIN agent only; subagents, Monitors and background
 * jobs never change it. One exception: a clear blocker from ANY agent (main or
 * subagent) — a question / plan approval, a permission prompt, an MCP elicitation,
 * an open `slay report ask` — puts the task in Needs you.
 *
 * - `needs-you`: blocked, OR the main agent stopped (finished its turn, idle at its
 *   prompt, errored, or only subagents left — `background`) and the user has not
 *   acknowledged it. A finished turn needs you on purpose; an error is a stop like
 *   any other (acknowledgeable), not a permanent blocker.
 * - `running`: the main agent is working (or starting), nothing blocks.
 * - `idle`: the main agent stopped and the user acknowledged it.
 * - `paused`: hibernated (paused by the user or idle-closed), resumes on reopen.
 * - `none`: no live agent.
 *
 * A done task never needs you: it groups as if acknowledged with nothing blocking
 * (a stop reads `idle`), on every surface alike.
 *
 * Unread (`needs_attention`, the dot) is a separate fact and never decides the group.
 */
export type AgentGroup = 'needs-you' | 'running' | 'idle' | 'paused' | 'none'

/** The groups in display order, with their labels. */
export const AGENT_GROUPS: ReadonlyArray<{ key: AgentGroup; label: string }> = [
  { key: 'needs-you', label: 'Needs you' },
  { key: 'running', label: 'Running' },
  { key: 'idle', label: 'Idle' },
  { key: 'paused', label: 'Paused' },
  { key: 'none', label: 'No agent' }
]

export interface AgentGroupFacts {
  /** The main agent's state (`taskId:taskId`); undefined: no session known. */
  mainState: TerminalState | undefined
  /** The user acknowledged the stopped main agent (`isAcknowledged`). */
  acknowledged: boolean
  /** Any agent of the task is clearly blocked on the user, or an ask is open
   *  (`isSessionBlocked` over its sessions, plus open `slay report ask`s). */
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
      return acknowledged ? 'idle' : 'needs-you'
    case 'hibernated':
      return 'paused'
    default:
      return 'none'
  }
}

/**
 * Whether the user acknowledged the task's stopped agent. A hub too old to send the
 * field: NOT unread — how the column was backfilled, so such a hub's tasks group as
 * they did before acknowledging existed.
 */
export function isAcknowledged(task: Pick<Task, 'acknowledged' | 'needs_attention'>): boolean {
  return task.acknowledged ?? !task.needs_attention
}

/**
 * Whether "Acknowledge" would move the task out of Needs you: its main agent stopped
 * (finished, errored, only subagents left) and the user has not acknowledged it yet.
 * A blocker keeps the task in Needs you either way; it is not part of this.
 */
export function canAcknowledge(
  task: Pick<Task, 'acknowledged' | 'needs_attention'>,
  mainState: TerminalState | undefined
): boolean {
  return taskAgentGroup(task, mainState, false, false) === 'needs-you'
}

/** {@link agentGroup} for a task row; `done`: its status is in a completed column. */
export function taskAgentGroup(
  task: Pick<Task, 'acknowledged' | 'needs_attention'>,
  mainState: TerminalState | undefined,
  blocked: boolean,
  done: boolean
): AgentGroup {
  return agentGroup({ mainState, acknowledged: isAcknowledged(task), blocked, done })
}
