import type { SlayzoneDb } from '@slayzone/platform'
import type { SnoozeWatchState } from '@slayzone/task-contracts'
import { writeBlockerLinks } from './deps-blocker-waits.js'
import type { OpDeps } from './shared.js'

/**
 * `blockerTaskId` blocks `taskId` until it reaches `state` (default: done). A link it
 * already has keeps its state unless one is given (`writeBlockerLinks`).
 */
export async function addBlockerOp(
  db: SlayzoneDb,
  taskId: string,
  blockerTaskId: string,
  deps: Pick<OpDeps, 'onMutation'> = {},
  state?: SnoozeWatchState
): Promise<void> {
  const changed = await writeBlockerLinks(db, taskId, [{ blockerTaskId, state }], 'add')
  // The blocked task's row (its blocked flag) and the blocker's dependents changed.
  deps.onMutation?.({ taskIds: changed, kinds: ['row'] })
}
