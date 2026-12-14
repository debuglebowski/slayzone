import type { SlayzoneDb } from '@slayzone/platform'
import { onOpenTabClosed } from '@slayzone/tabs-state/server'
import { recordDiagnosticEvent } from '@slayzone/diagnostics/server'

/**
 * How long a closed temporary task's agents outlive its last tab. Covers a close the
 * client takes back: ⌘⇧T reopens it, and a ⌘⇧D whose status write failed reopens the
 * tab — either way the agent the user returns to is the one they left.
 */
const DEFAULT_GRACE_MS = 10_000

/**
 * A temporary (scratch) task's tab IS its agent: once no user has a tab of it open on
 * this hub (`open_task_tabs`), the hub stops the task's agents — terminals and chats,
 * on whichever computer runs them. The task itself stays; reopening it starts its
 * agent again.
 *
 * The closing client also stops them at once (`useCloseTaskTab` → `pty.killTask`);
 * this is the hub's own guarantee, for a close that reached the hub without that call
 * (another client's sync, a failed or missing `killTask`). Idempotent with it.
 *
 * Decided on the hub's rows only when a close happens — never from a tab merely
 * missing: a client whose open never reached the hub must not lose its agent.
 */
export function wireScratchAgentStop(
  db: SlayzoneDb,
  opts: { stopTaskAgents: (taskId: string) => Promise<void>; graceMs?: number }
): () => void {
  const graceMs = opts.graceMs ?? DEFAULT_GRACE_MS
  const pending = new Map<string, NodeJS.Timeout>()

  const settle = async (taskId: string): Promise<void> => {
    const row = await db.get<{ is_temporary: number; open: number }>(
      `SELECT is_temporary, EXISTS(SELECT 1 FROM open_task_tabs WHERE task_id = tasks.id) AS open
         FROM tasks WHERE id = ?`,
      [taskId]
    )
    // Gone (a deleted task's agents went with it), kept as a regular task, or open again.
    if (!row || !row.is_temporary || row.open) return
    recordDiagnosticEvent({
      level: 'info',
      source: 'pty',
      event: 'scratch.agents_stopped_on_tab_close',
      taskId
    })
    await opts.stopTaskAgents(taskId)
  }

  const unsubscribe = onOpenTabClosed((taskId) => {
    clearTimeout(pending.get(taskId))
    const timer = setTimeout(() => {
      pending.delete(taskId)
      settle(taskId).catch((err: unknown) => {
        recordDiagnosticEvent({
          level: 'warn',
          source: 'pty',
          event: 'scratch.agents_stop_failed',
          taskId,
          message: err instanceof Error ? err.message : String(err)
        })
      })
    }, graceMs)
    timer.unref?.()
    pending.set(taskId, timer)
  })

  return () => {
    unsubscribe()
    for (const timer of pending.values()) clearTimeout(timer)
    pending.clear()
  }
}
