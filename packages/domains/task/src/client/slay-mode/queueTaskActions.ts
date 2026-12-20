import {
  getColumnById,
  getFirstCompletedStatus,
  getTodoStatus
} from '@slayzone/projects-contracts'
import type { Task } from '@slayzone/task-contracts'
import { backToTodoTasks, groupTasksByHub, setTasksBlocked, snoozeTasks } from '../taskActions'
import { getClientForTask, type TaskTrpcClient } from '../trpc'
import type { TaskFieldEdit } from '../useTaskPageActions'
import { changeTaskTags, landedPatches, type TaskChange, type TaskChangePatch } from './taskChange'
import type { SlayModeBoard } from './useSlayModeData'

export type QueueWrite =
  /** `status`: the Todo column (`getTodoStatus`), `label` its name; absent: each task's
   *  project's. */
  | { kind: 'back-to-todo'; status?: string; label?: string }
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
  // Done and Back to Todo land in a column of each task's project: one write per column.
  if ((action.kind === 'done' || action.kind === 'back-to-todo') && !action.status) {
    const groups = new Map<string, { label?: string; tasks: Task[] }>()
    for (const task of tasks) {
      const columns = board.projects.find((p) => p.id === task.project_id)?.columns_config
      const status =
        action.kind === 'done'
          ? (getFirstCompletedStatus(columns) ?? 'done')
          : getTodoStatus(columns)
      const group = groups.get(status)
      if (group) group.tasks.push(task)
      else
        groups.set(status, { label: getColumnById(status, columns)?.label, tasks: [task] })
    }
    return (
      await Promise.all(
        [...groups].map(([status, group]) =>
          applyQueueAction(
            group.tasks,
            action.kind === 'done'
              ? { kind: 'done', status }
              : { kind: 'back-to-todo', status, label: group.label },
            board
          )
        )
      )
    ).flat()
  }
  const updates: TaskChangePatch = {}
  switch (action.kind) {
    case 'back-to-todo':
      updates.status = action.status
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
      if (action.kind === 'back-to-todo') {
        const status = action.status!
        return backToTodoTasks(ids, () => status, { client })
      }
      if (action.kind === 'block')
        return setTasksBlocked(ids, { blocked: true, comment: action.comment }, { client })
      return client.task.updateMany.mutate({ ids, updates }) as Promise<Task[]>
    },
    (task, updated) => ({
      kind: action.kind,
      taskId: task.id,
      payload:
        action.kind === 'edit'
          ? { field: action.field, to: action.label }
          : action.kind === 'back-to-todo'
            ? { from: task.status, to: action.status, label: action.label }
            : undefined,
      ...landedPatches(task, updates, updated)
    })
  )
}
