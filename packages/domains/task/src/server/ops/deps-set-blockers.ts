import type { SlayzoneDb } from '@slayzone/platform'
import { writeBlockerLinks } from './deps-blocker-waits.js'
import type { OpDeps } from './shared.js'

/** `taskId`'s blockers become exactly these; a link kept keeps what it waits for. */
export async function setBlockersOp(
  db: SlayzoneDb,
  taskId: string,
  blockerTaskIds: string[],
  deps: Pick<OpDeps, 'onMutation'> = {}
): Promise<void> {
  const changed = await writeBlockerLinks(
    db,
    taskId,
    blockerTaskIds.map((blockerTaskId) => ({ blockerTaskId })),
    'set'
  )
  // The task's row (its blocked flag), and every blocker it lost or gained.
  deps.onMutation?.({ taskIds: changed, kinds: ['row'] })
}
