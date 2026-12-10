import { useMutation } from '@tanstack/react-query'
import type { SnoozeWakeOn, Task } from '@slayzone/task-contracts'
import { useTRPC } from './trpc'

/**
 * Snoozes `taskIds` until other tasks reach a state (`wakeOn`), or until `until` at the
 * latest: one write, all or none (the hub refuses a wait already met, a task waiting
 * on itself, a task it does not have). Resolves to the tasks written; rejects with
 * the hub's reason.
 */
export function useSnoozeWait(taskIds: readonly string[]): {
  snooze: (wakeOn: SnoozeWakeOn, until: string | null) => Promise<Task[]>
  busy: boolean
} {
  const trpc = useTRPC()
  const one = useMutation(trpc.task.update.mutationOptions())
  const many = useMutation(trpc.task.updateMany.mutationOptions())
  const snooze = async (wakeOn: SnoozeWakeOn, until: string | null): Promise<Task[]> => {
    const updates = { snoozeWakeOn: wakeOn, snoozedUntil: until }
    if (taskIds.length === 1) return [await one.mutateAsync({ id: taskIds[0], ...updates })]
    return many.mutateAsync({ ids: [...taskIds], updates })
  }
  return { snooze, busy: one.isPending || many.isPending }
}
