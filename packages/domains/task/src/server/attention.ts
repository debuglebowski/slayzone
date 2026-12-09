import type { SlayzoneDb } from '@slayzone/platform'
import { reportsOnlyRealTurns, type TerminalState } from '@slayzone/terminal-contracts'
import { updateTask } from './ops/shared.js'

/**
 * Maintains a task's `needs_attention` (the UNREAD dot) and `acknowledged` (the
 * manual Needs you → Idle) in response to PTY state transitions. Neither decides the
 * agent group by itself — `agentGroup` (`@slayzone/task-contracts`) does, from the
 * main agent's state, `acknowledged` and the blockers.
 *
 * A REAL TURN: the session has had user input, or its agent reports only real turns
 * (`reportsOnlyRealTurns`: claude, whose states come from its hooks / stream — a turn
 * it starts by itself, e.g. woken by a finished background job, and one after an app
 * restart count). Every other agent needs the user-input mark: without it a
 * `running → idle` may be the spawn/banner settle on auto-respawn (opening a task
 * with no live PTY auto-spawns one), not a turn.
 *
 * Unread (`needs_attention`, any session of the task):
 * - `running | background → idle | error` in a real turn: set the flag (the agent
 *   finished a turn).
 * - same transition otherwise: skip.
 * - `* → running`: clear the flag (work resumed; transient idle blip should
 *   not leave a stale amber indicator behind).
 * - Renderer also clears it on tab focus / Acknowledge.
 *
 * `background` (main agent done, background subagents still working) counts as a
 * WORKING origin but is NOT a clearing destination:
 *   - Setting: a turn that ends while helpers run goes `running → background →
 *     idle`, so the final `→ idle` is the moment it truly settled. Without
 *     `background` in the origin set that turn would earn no amber cue at all.
 *   - Clearing: only the MAIN agent resuming (`→ running`) means "you no longer
 *     need to look at this". Background helper work must never erase the cue.
 *
 * Acknowledged (MAIN session only — `taskId` or `taskId:taskId`):
 * - `* → running` in a real turn: clear it, so the next stop puts the task back in
 *   Needs you. Otherwise (a spawn settle, a resume of a gated agent) it stays. Other
 *   tabs' agents, background work (`→ background`) and stops never touch it.
 *
 * Returns true if either value changed, false otherwise.
 */
export interface AttentionGate {
  /** The session has had real user input (`hasSessionUserInput`). */
  hasUserInput: boolean
  /** The session's agent mode (`getSessionMode`); null/absent: unknown. */
  mode?: string | null
}

export async function handleAttentionTransition(
  db: SlayzoneDb,
  sessionId: string,
  newState: TerminalState,
  oldState: TerminalState,
  gate: AttentionGate
): Promise<boolean> {
  const realTurn = gate.hasUserInput || reportsOnlyRealTurns(gate.mode)
  const [taskId, tabId] = sessionId.split(':')
  if (!taskId) return false
  const isMain = tabId === undefined || tabId === taskId

  const row = (await db
    .prepare('SELECT needs_attention, acknowledged FROM tasks WHERE id = ?')
    .get(taskId)) as { needs_attention: number; acknowledged: number } | undefined
  if (!row) return false

  if (newState === 'running') {
    const clearUnread = !!row.needs_attention
    const clearAck = isMain && realTurn && !!row.acknowledged
    if (!clearUnread && !clearAck) return false
    await updateTask(db, {
      id: taskId,
      ...(clearUnread ? { needsAttention: false } : {}),
      ...(clearAck ? { acknowledged: false } : {})
    })
    return true
  }

  if (oldState !== 'running' && oldState !== 'background') return false
  if (newState !== 'idle' && newState !== 'error') return false
  if (!realTurn) return false
  if (row.needs_attention) return false

  await updateTask(db, { id: taskId, needsAttention: true })
  return true
}
