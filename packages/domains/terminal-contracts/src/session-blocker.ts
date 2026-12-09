import type { AgentWaitingOn } from './types'

/**
 * What a session waits on the user for, as clients hold it: the agent tree's
 * `waitingOn` (claude) and the lifecycle hook's `awaitingUser` (claude, codex,
 * antigravity). Both arrive together (`pty.onWaitingOn`, `pty.sessionList`).
 */
export interface SessionWaiting {
  waitingOn?: AgentWaitingOn
  awaitingUser?: boolean
}

/**
 * The session's agent (its main loop or one of its subagents) is clearly blocked on
 * the user: a question or plan approval (`awaitingUser`), a permission prompt, an MCP
 * elicitation, or a subagent waiting on one of those. The last notification alone is
 * not a blocker (its common kind, `idle_prompt`, is a finished turn).
 */
export function isSessionBlocked(waiting: SessionWaiting | undefined): boolean {
  if (!waiting) return false
  const w = waiting.waitingOn
  return (
    !!waiting.awaitingUser ||
    !!w?.permission ||
    !!w?.elicitation ||
    (w?.subagents?.length ?? 0) > 0
  )
}
