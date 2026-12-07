/**
 * What a triage action does from the app: sends it to the task's own hub
 * (`task.triage`; every hub's tasks share the Triage view), puts the answer on the board
 * at once, and offers Undo (back to its triage column, snooze as it was).
 *
 * @module tasks/client/triage/useTriageAction
 */
import { getClientForHub } from '@slayzone/transport/client'
import type { Task } from '@slayzone/task-contracts'
import { toast, useStableCallback } from '@slayzone/ui'
import type { TasksTrpcClient } from '../trpc'
import type { TriageRequest } from './TriageList'

const DONE: Record<TriageRequest['action'], string> = {
  accept: 'Accepted',
  decline: 'Declined',
  duplicate: 'Marked duplicate',
  snooze: 'Snoozed'
}

export function useTriageAction({
  hubIdOf,
  updateTask
}: {
  /** The hub holding a task (null: the ambient one). */
  hubIdOf: (taskId: string) => string | null
  /** Put a task's new row on the board. */
  updateTask: (task: Task) => void
}): (task: Task, request: TriageRequest) => Promise<void> {
  return useStableCallback(async (task: Task, request: TriageRequest): Promise<void> => {
    const client = getClientForHub(hubIdOf(task.id)) as unknown as TasksTrpcClient
    const updated = (await client.task.triage.mutate({ id: task.id, ...request })) as Task
    updateTask(updated)
    toast(`${DONE[request.action]}: ${task.title}`, {
      id: `triage:${task.id}`,
      action: {
        label: 'Undo',
        onClick: () => {
          void client.task.update
            .mutate({ id: task.id, status: task.status, snoozedUntil: task.snoozed_until })
            .then((back) => back && updateTask(back as Task))
            .catch((err: unknown) =>
              toast.error(`Could not undo: ${err instanceof Error ? err.message : String(err)}`)
            )
        }
      }
    })
  })
}
