/**
 * What a triage action does from the app: sends it to the task's own hub
 * (`task.triage`; every hub's tasks share the Triage view), puts the answer on the board
 * at once, and offers Undo (back to its triage column, snooze and duplicate link as they
 * were). A hub without the 'task-triage' feature has no `task.triage`: it gets no call,
 * and the user is told to update it.
 *
 * @module tasks/client/triage/useTriageAction
 */
import { getClientForHub, hubHasFeature } from '@slayzone/transport/client'
import { triageUndoPatch, type Task, type TriageRequest } from '@slayzone/task-contracts'
import { toast, useStableCallback } from '@slayzone/ui'
import type { TasksTrpcClient } from '../trpc'

const DONE: Record<TriageRequest['action'], string> = {
  accept: 'Accepted',
  decline: 'Declined',
  duplicate: 'Marked duplicate',
  snooze: 'Snoozed'
}

interface TriageHubs {
  /** The hub holding a task (null: the ambient one). */
  hubIdOf: (taskId: string) => string | null
  /** Put a task's new row on the board. */
  updateTask: (task: Task) => void
}

/** Puts a triaged task back as it was before (`triageUndoPatch`), on its own hub. */
export function useTriageUndo({ hubIdOf, updateTask }: TriageHubs): (task: Task) => Promise<void> {
  return useStableCallback(async (task: Task): Promise<void> => {
    const client = getClientForHub(hubIdOf(task.id)) as unknown as TasksTrpcClient
    const back = await client.task.update.mutate(triageUndoPatch(task))
    if (back) updateTask(back as Task)
  })
}

export function useTriageAction({
  hubIdOf,
  updateTask
}: TriageHubs): (task: Task, request: TriageRequest) => Promise<void> {
  const undo = useTriageUndo({ hubIdOf, updateTask })
  return useStableCallback(async (task: Task, request: TriageRequest): Promise<void> => {
    const hubClient = getClientForHub(hubIdOf(task.id))
    if (!(await hubHasFeature(hubClient, 'task-triage'))) {
      toast.error(`Update this task's hub to triage it: ${task.title}`)
      return
    }
    const client = hubClient as unknown as TasksTrpcClient
    const updated = (await client.task.triage.mutate({ id: task.id, ...request })) as Task
    updateTask(updated)
    toast(`${DONE[request.action]}: ${task.title}`, {
      id: `triage:${task.id}`,
      action: {
        label: 'Undo',
        onClick: () => {
          undo(task).catch((err: unknown) =>
            toast.error(`Could not undo: ${err instanceof Error ? err.message : String(err)}`)
          )
        }
      }
    })
  })
}
