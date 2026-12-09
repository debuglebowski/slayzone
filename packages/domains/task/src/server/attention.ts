import type { SlayzoneDb } from '@slayzone/platform'
import type { TerminalState } from '@slayzone/terminal-contracts'
import { updateTask } from './ops/shared.js'

/**
 * Maintains a task's `needs_attention` (the UNREAD dot) and `acknowledged` (the
 * manual Needs you → Idle) in response to PTY state transitions. Neither decides the
 * agent group by itself — `agentGroup` (`@slayzone/task-contracts`) does, from the
 * main agent's state, `acknowledged` and the blockers.
 *
 * Unread (`needs_attention`, any session of the task):
 * - `running | background → idle | error` AND session has had user input: set the
 *   flag (agent finished a user-initiated turn).
 * - same transition with NO user input: skip — this is the spawn/banner settle on
 *   auto-respawn (opening a task with no live PTY auto-spawns one), not a real
 *   turn end.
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
 * - `* → running` with user input (a new user turn): clear it, so the next stop
 *   puts the task back in Needs you. Without user input (a spawn settle, a resume)
 *   it stays — that is not a turn the user started.
 * - The unread gate above (a user turn ending): clear it too. A turn's running
 *   edge can come before its input mark (a chat's first message: the CLI's own
 *   turn-started beats the outbox's), so the end is where a user turn is sure to
 *   be seen — an unread stop of the main agent always needs you.
 * - Other tabs' agents and background work (`→ background`) never touch it.
 *
 * Returns true if either value changed, false otherwise.
 */
export async function handleAttentionTransition(
  db: SlayzoneDb,
  sessionId: string,
  newState: TerminalState,
  oldState: TerminalState,
  hasUserInput: boolean
): Promise<boolean> {
  const [taskId, tabId] = sessionId.split(':')
  if (!taskId) return false
  const isMain = tabId === undefined || tabId === taskId

  const row = (await db
    .prepare('SELECT needs_attention, acknowledged FROM tasks WHERE id = ?')
    .get(taskId)) as { needs_attention: number; acknowledged: number } | undefined
  if (!row) return false

  if (newState === 'running') {
    const clearUnread = !!row.needs_attention
    const clearAck = isMain && hasUserInput && !!row.acknowledged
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
  if (!hasUserInput) return false
  const setUnread = !row.needs_attention
  const clearAck = isMain && !!row.acknowledged
  if (!setUnread && !clearAck) return false

  await updateTask(db, {
    id: taskId,
    ...(setUnread ? { needsAttention: true } : {}),
    ...(clearAck ? { acknowledged: false } : {})
  })
  return true
}
