/**
 * How the app names an agent's state for the user: desktop's words
 * (`TERMINAL_STATE_LABELS`, pinned equal to desktop's dots).
 *
 * Which group a task's agent is in (Needs you, Running, Idle, No agent; a paused agent
 * is a stopped one) is the
 * shared rule every surface follows — `agentGroup` / `taskAgentGroup` in
 * `@slayzone/task-contracts`; `hub-agents.ts` feeds it a hub's facts.
 */
import { TERMINAL_STATE_LABELS, type TerminalState } from '@slayzone/terminal-contracts'

export function agentStateLabel(state: TerminalState): string {
  return TERMINAL_STATE_LABELS[state]
}
