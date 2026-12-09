import type { TerminalState } from '@slayzone/terminal-contracts'

/**
 * What the hub knows, live, of each task's agents for its agent group (`agentGroup`,
 * `@slayzone/task-contracts`): the MAIN agent's state and whether any session is
 * blocked on the user (`isSessionBlocked`). In memory: rebuilt from the state and
 * waiting-on streams after a restart. The Needs-you → unread rule (`attention.ts`)
 * reads it.
 */
export interface AgentFacts {
  /** A session changed state (`onGlobalStateChange`). */
  noteState(sessionId: string, newState: TerminalState, oldState: TerminalState): void
  /** A session's blocker now (`isSessionBlocked` over its waiting-on); the task's
   *  blocker edge when it changed, else null. */
  noteWaiting(sessionId: string, blocked: boolean): BlockerEdge | null
  /** The task's main agent state; undefined: none known (or it ended). */
  mainState(taskId: string): TerminalState | undefined
  /** Any session of the task is blocked on the user. */
  blocked(taskId: string): boolean
}

export interface BlockerEdge {
  taskId: string
  mainState: TerminalState | undefined
  /** Whether the task was / is blocked (any session). */
  before: boolean
  after: boolean
  /**
   * The session was seen changing state from a live one since it (re)appeared. A
   * session re-announced by a restart, resume or respawn (from dead, starting,
   * hibernated) reports the blocker it already had: a comeback, not a new one.
   */
  live: boolean
}

/** States a session comes back from: a transition out of one is not live work. */
const COMEBACK_FROM: ReadonlySet<TerminalState> = new Set(['dead', 'starting', 'hibernated'])

const taskIdOf = (sessionId: string): string => sessionId.split(':')[0] ?? sessionId

function isMainSession(sessionId: string): boolean {
  const [taskId, tabId] = sessionId.split(':')
  return tabId === undefined || tabId === taskId
}

export function createAgentFacts(): AgentFacts {
  const mainStates = new Map<string, TerminalState>()
  const blockedSessions = new Map<string, Set<string>>()
  const liveSessions = new Set<string>()

  const blocked = (taskId: string): boolean => (blockedSessions.get(taskId)?.size ?? 0) > 0

  function setBlocked(sessionId: string, on: boolean): void {
    const taskId = taskIdOf(sessionId)
    const set = blockedSessions.get(taskId) ?? new Set<string>()
    if (on) set.add(sessionId)
    else set.delete(sessionId)
    if (set.size > 0) blockedSessions.set(taskId, set)
    else blockedSessions.delete(taskId)
  }

  return {
    noteState(sessionId, newState, oldState) {
      const taskId = taskIdOf(sessionId)
      if (newState === 'dead') {
        if (isMainSession(sessionId)) mainStates.delete(taskId)
        liveSessions.delete(sessionId)
        setBlocked(sessionId, false)
        return
      }
      if (isMainSession(sessionId)) mainStates.set(taskId, newState)
      if (COMEBACK_FROM.has(oldState)) liveSessions.delete(sessionId)
      else liveSessions.add(sessionId)
    },
    noteWaiting(sessionId, on) {
      const taskId = taskIdOf(sessionId)
      const before = blocked(taskId)
      setBlocked(sessionId, on)
      const after = blocked(taskId)
      if (before === after) return null
      return {
        taskId,
        mainState: mainStates.get(taskId),
        before,
        after,
        live: liveSessions.has(sessionId)
      }
    },
    mainState: (taskId) => mainStates.get(taskId),
    blocked
  }
}
