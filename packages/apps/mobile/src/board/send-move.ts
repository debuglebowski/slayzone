import type { UpdateTaskInput } from '@slayzone/task-contracts'
import type { HubClient } from '../hub-board'
import { blockedFallbackFields, hasTaskActions } from '../task/task-actions'
import type { MovePlan } from './moves'

/**
 * A move's writes to the hub that owns the task, all at once (desktop sends its
 * `task.update` and `task.reorder` together too): the update, the full ordered list, the
 * blocked flag through the hub's Blocked action (`task.setBlocked`) when the task went
 * into or out of the Blocked column, and the cleared blockers when it left it. A hub
 * without that action ('task-actions') gets the flag in the move's one `task.update`,
 * as before. Resolves when every write succeeded; rejects with the first failure.
 */
export async function sendMovePlan(client: Pick<HubClient, 'task'>, plan: MovePlan): Promise<void> {
  let update: UpdateTaskInput | null = plan.update
  /** The flag for `task.setBlocked`; undefined = not sent that way. */
  let blocked: boolean | undefined
  if (plan.blocked !== undefined) {
    if (await hasTaskActions(client)) blocked = plan.blocked
    else
      update = {
        ...(update ?? { id: plan.taskId }),
        ...blockedFallbackFields({ blocked: plan.blocked })
      }
  }
  const writes: Promise<unknown>[] = []
  if (update) writes.push(client.task.update.mutate(update))
  if (blocked !== undefined) {
    writes.push(client.task.setBlocked.mutate({ ids: [plan.taskId], blocked }))
  }
  if (plan.reorder) writes.push(client.task.reorder.mutate({ taskIds: plan.reorder }))
  if (plan.clearBlockers) {
    writes.push(client.task.setBlockers.mutate({ taskId: plan.taskId, blockerTaskIds: [] }))
  }
  await Promise.all(writes)
}
