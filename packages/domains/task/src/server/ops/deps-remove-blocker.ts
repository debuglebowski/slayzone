import type { SlayzoneDb } from '@slayzone/platform'
import type { OpDeps } from './shared.js'
import { isTaskBlocked, settleBlockAttention } from './block-attention.js'

/** Drops `taskId`'s link to `blockerTaskId`; its last block gone, it asks for you again. */
export async function removeBlockerOp(
  db: SlayzoneDb,
  taskId: string,
  blockerTaskId: string,
  deps: Pick<OpDeps, 'onMutation'> = {}
): Promise<void> {
  const wasBlocked = await isTaskBlocked(db, taskId)
  await db.run('DELETE FROM task_dependencies WHERE task_id = ? AND blocks_task_id = ?', [
    blockerTaskId,
    taskId
  ])
  await settleBlockAttention(db, taskId, wasBlocked)
  // The blocked task's row (its blocked flag) and the blocker's dependents changed.
  deps.onMutation?.({ taskIds: [taskId, blockerTaskId], kinds: ['row'] })
}
