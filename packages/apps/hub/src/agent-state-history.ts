import type { SlayzoneDb } from '@slayzone/platform'
import type { TerminalState } from '@slayzone/terminal-contracts'
import {
  agentStateSessionParts,
  closeHookAsksOfTab,
  closeOpenAgentStates,
  pruneAgentStates,
  recordAgentState,
  stampAgentStateAt
} from '@slayzone/task/server'

/**
 * Agent state history on the hub (`task_agent_states`, the Timeline's running bars).
 *
 * Every state change of every agent — a pty's state machine and a computer's chat
 * agent alike — passes through the terminal runtime's global state listeners in THIS
 * process (`onGlobalStateChange`; chat via `notifyGlobalStateListeners`), so one
 * listener records them all: the tab's open span ends and the new state's begins.
 *
 * The same change stamps when the task's main agent entered its state
 * (`tasks.agent_state_at`, the time a sidebar row shows).
 *
 * Also here, off the hot path: at boot, spans the previous run left open end at boot
 * (agents it adopts begin new spans with their next change); spans that ended over 30
 * days ago are pruned at boot and daily.
 *
 * An agent that exits (`dead`) can no longer answer what its own session asked (an
 * AskUserQuestion, a permission prompt): those asks are closed, so the Inbox and the
 * Timeline do not wait on them forever.
 *
 * Best-effort throughout: a failed write must never disturb a session's state chain.
 */

type StateListener = (
  sessionId: string,
  newState: TerminalState,
  oldState: TerminalState
) => void | Promise<void>

export interface AgentStateHistoryDeps {
  db: SlayzoneDb
  onGlobalStateChange: (cb: StateListener) => () => void
  /** A task's asks changed (closed ones): refresh it. */
  notifyRenderer: (change: { taskIds: string[] }) => void
  /** Failures, for Diagnostics. */
  record?: (event: { event: string; taskId?: string; message: string }) => void
  now?: () => number
  /** How often to prune (default daily). */
  pruneEveryMs?: number
}

export interface AgentStateHistory {
  /** Settles once the boot housekeeping (close stale spans, prune) is done. */
  ready: Promise<void>
  stop(): void
}

const DAY_MS = 86_400_000

export function wireAgentStateHistory(deps: AgentStateHistoryDeps): AgentStateHistory {
  const now = deps.now ?? Date.now
  const record = deps.record ?? ((): void => undefined)
  const failed = (event: string, taskId?: string) => (err: unknown) =>
    record({ event, taskId, message: err instanceof Error ? err.message : String(err) })
  // Before any listener runs: spans begun after this are this run's own.
  const bootAt = new Date(now()).toISOString()

  const unsubscribe = deps.onGlobalStateChange(async (sessionId, newState, oldState) => {
    if (newState === oldState) return
    const at = new Date(now()).toISOString()
    const { taskId, tabId } = agentStateSessionParts(sessionId)
    await recordAgentState(deps.db, sessionId, newState, at).catch(
      failed('task.agent_state_record_failed', taskId)
    )
    // The row's time: when its main agent entered this state.
    const stamped = await stampAgentStateAt(deps.db, sessionId, newState, oldState, now()).catch(
      (err: unknown) => {
        failed('task.agent_state_at_failed', taskId)(err)
        return false
      }
    )
    const closed =
      newState === 'dead'
        ? await closeHookAsksOfTab(deps.db, taskId, tabId, at).catch((err: unknown) => {
            failed('task.hook_asks_close_failed', taskId)(err)
            return 0
          })
        : 0
    // The task's row changed (its time, its asks): refresh it, once.
    if (stamped || closed > 0) deps.notifyRenderer({ taskIds: [taskId] })
  })

  const prune = (): Promise<void> =>
    pruneAgentStates(deps.db, now())
      .then(() => undefined)
      .catch(failed('task.agent_state_prune_failed'))
  const ready = closeOpenAgentStates(deps.db, bootAt)
    .then(() => undefined)
    .catch(failed('task.agent_state_close_failed'))
    .then(prune)
  const timer = setInterval(() => void prune(), deps.pruneEveryMs ?? DAY_MS)
  timer.unref?.()

  return {
    ready,
    stop() {
      unsubscribe()
      clearInterval(timer)
    }
  }
}
