import { getFirstCompletedStatus } from '@slayzone/projects-contracts'
import type { Task } from '@slayzone/task-contracts'
import { groupTasksByHub, acknowledgeTasks, setTasksBlocked, snoozeTasks } from '../taskActions'
import { getClientForTask, type TaskTrpcClient } from '../trpc'
import type { TaskFieldEdit } from '../useTaskPageActions'
import { changeTaskTags, landedPatches, type TaskChange, type TaskChangePatch } from './taskChange'
import type { SlayModeBoard } from './useSlayModeData'

export type QueueWrite =
  | { kind: 'acknowledge' }
  | { kind: 'block'; comment: string | null }
  | { kind: 'done'; status?: string }
  | ({ kind: 'edit' } & TaskFieldEdit)

/** Reassemble successful writes in queue order, even if a different hub refused its batch. */
async function writeBatches(
  tasks: readonly Task[],
  write: (client: TaskTrpcClient, ids: string[]) => Promise<Task[]>,
  change: (task: Task, updated: Task) => TaskChange
): Promise<TaskChange[]> {
  const groups = groupTasksByHub(tasks.map((t) => t.id))
  const results = await Promise.allSettled(groups.map(([client, ids]) => write(client, ids)))
  const written = new Map(
    results
      .flatMap((result) => (result.status === 'fulfilled' ? result.value : []))
      .map((t) => [t.id, t])
  )
  return tasks.flatMap((task) => {
    const updated = written.get(task.id)
    return updated ? change(task, updated) : []
  })
}

export function snoozeQueueTasks(tasks: readonly Task[], until: string): Promise<TaskChange[]> {
  return writeBatches(
    tasks,
    (client, ids) => snoozeTasks(ids, until, { client }),
    (task, updated) => ({
      kind: 'snooze',
      taskId: task.id,
      payload: { until: updated.snoozed_until },
      ...landedPatches(task, { snoozedUntil: updated.snoozed_until }, updated)
    })
  )
}

/** Completion is confirmed once, ahead of the writes, for all participating projects. */
export async function applyQueueAction(
  tasks: readonly Task[],
  action: QueueWrite,
  board: SlayModeBoard
): Promise<TaskChange[]> {
  if (action.kind === 'edit' && action.field === 'tags') {
    const results = await Promise.allSettled(
      tasks.map((t) => changeTaskTags(t.id, action, getClientForTask(t.id)))
    )
    // A task that already has the desired tags succeeded without a write.
    return results.flatMap<TaskChange>((result, index) =>
      result.status === 'rejected'
        ? []
        : (result.value ?? { kind: 'edit', taskId: tasks[index].id, before: {}, after: {} })
    )
  }
  if (action.kind === 'done' && !action.status) {
    const groups = new Map<string, Task[]>()
    for (const task of tasks) {
      const columns = board.projects.find((p) => p.id === task.project_id)?.columns_config
      const status = getFirstCompletedStatus(columns) ?? 'done'
      const group = groups.get(status)
      if (group) group.push(task)
      else groups.set(status, [task])
    }
    return (
      await Promise.all(
        [...groups].map(([status, group]) =>
          applyQueueAction(group, { kind: 'done', status }, board)
        )
      )
    ).flat()
  }
  const updates: TaskChangePatch = {}
  switch (action.kind) {
    case 'acknowledge':
      updates.acknowledged = true
      updates.needsAttention = false
      break
    case 'block':
      updates.isBlocked = true
      updates.blockedComment = action.comment
      break
    case 'done':
      updates.status = action.status
      break
    case 'edit':
      switch (action.field) {
        case 'priority':
          updates.priority = action.value
          break
        case 'size':
          updates.taskSizeEstimate = action.value
          break
        case 'due':
          updates.dueDate = action.value
          break
        case 'status':
          updates.status = action.value
          break
      }
  }
  return writeBatches(
    tasks,
    (client, ids) => {
      if (action.kind === 'acknowledge') return acknowledgeTasks(ids, { client })
      if (action.kind === 'block')
        return setTasksBlocked(ids, { blocked: true, comment: action.comment }, { client })
      return client.task.updateMany.mutate({ ids, updates }) as Promise<Task[]>
    },
    (task, updated) => ({
      kind: action.kind,
      taskId: task.id,
      payload: action.kind === 'edit' ? { field: action.field, to: action.label } : undefined,
      ...landedPatches(task, updates, updated)
    })
  )
}
