import type { SlayzoneDb } from '@slayzone/platform'
import { updateTask } from './shared.js'

/**
 * A blocked task waits on someone else, not on you: blocking it acknowledges it (read,
 * out of Needs you), and unblocking it by hand asks for you again (unread,
 * unacknowledged). The hub's own unblocking (a blocker got there, the time came —
 * `blocker-wake.ts`) does the latter itself, with why.
 */

/** SQL: whether anything still blocks task `?` (bound 3 times). */
const BLOCKED_SQL = `SELECT (SELECT COUNT(*) FROM tasks WHERE id = ? AND is_blocked = 1)
     + (SELECT COUNT(*) FROM task_dependencies WHERE blocks_task_id = ? AND met_at IS NULL)
     + (SELECT COUNT(*) FROM task_remote_blockers WHERE task_id = ? AND role = 'blocked_by') AS n`

/** Whether anything blocks `taskId`: by hand, a link still waiting, a task on another hub. */
export async function isTaskBlocked(db: SlayzoneDb, taskId: string): Promise<boolean> {
  const row = await db.get<{ n: number }>(BLOCKED_SQL, [taskId, taskId, taskId])
  return (row?.n ?? 0) > 0
}

/**
 * After a write that may have blocked or unblocked `taskId` (`wasBlocked`: before it):
 * newly blocked → acknowledged and read; newly unblocked → unread and unacknowledged.
 * Returns whether the task's row changed.
 */
export async function settleBlockAttention(
  db: SlayzoneDb,
  taskId: string,
  wasBlocked: boolean
): Promise<boolean> {
  const blocked = await isTaskBlocked(db, taskId)
  if (blocked === wasBlocked) return false
  await updateTask(
    db,
    blocked
      ? { id: taskId, needsAttention: false, acknowledged: true }
      : { id: taskId, needsAttention: true, acknowledged: false }
  )
  return true
}
