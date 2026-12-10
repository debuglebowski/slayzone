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
    !!waiting.awaitingUser || !!w?.permission || !!w?.elicitation || (w?.subagents?.length ?? 0) > 0
  )
}

/**
 * What the session is blocked on (see {@link isSessionBlocked}): a `permission` prompt,
 * else a `question` — a question or plan approval, an MCP elicitation, or a subagent
 * waiting (its kind isn't known); null when nothing blocks it. A question counts first:
 * with both up, the user answers the question to get on.
 */
export function sessionBlocker(
  waiting: SessionWaiting | undefined
): 'question' | 'permission' | null {
  if (!isSessionBlocked(waiting)) return null
  const w = waiting?.waitingOn
  const question = !!waiting?.awaitingUser || !!w?.elicitation || (w?.subagents?.length ?? 0) > 0
  return question ? 'question' : 'permission'
}

/**
 * Is `value` a well-formed {@link AgentWaitingOn} as it travels between peers (a
 * computer's chat relays it to its hub)? Unknown extra keys pass, so a newer
 * peer's additions reach an older reader intact.
 */
export function isAgentWaitingOn(value: unknown): value is AgentWaitingOn {
  if (!isRecord(value)) return false
  const { permission, elicitation, subagents, lastNotification } = value
  if (
    permission !== undefined &&
    !(
      isRecord(permission) &&
      (permission.toolName === null || typeof permission.toolName === 'string') &&
      typeof permission.since === 'number'
    )
  )
    return false
  if (
    elicitation !== undefined &&
    !(
      isRecord(elicitation) &&
      (elicitation.server === undefined || typeof elicitation.server === 'string') &&
      typeof elicitation.since === 'number'
    )
  )
    return false
  if (
    subagents !== undefined &&
    !(Array.isArray(subagents) && subagents.every((s) => typeof s === 'string'))
  )
    return false
  if (
    lastNotification !== undefined &&
    !(
      isRecord(lastNotification) &&
      (lastNotification.type === null || typeof lastNotification.type === 'string') &&
      typeof lastNotification.at === 'number'
    )
  )
    return false
  return true
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
