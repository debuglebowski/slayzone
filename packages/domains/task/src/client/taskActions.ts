import type { Task, UpdateTaskInput } from '@slayzone/task-contracts'
import { getHubIdForTask, hubHasFeature } from '@slayzone/transport/client'
import { trackForHub } from '@slayzone/telemetry/client'
import { getClientForTask, type TaskTrpcClient } from './trpc'

/**
 * The task actions the user takes by name — Back to Todo, Blocked, Snooze, Archive — one
 * call each for every entry point in the app (Slay Mode, the task page and its menus, the
 * context and bulk menus, the board's keys and drags, the palette, the sidebar), single
 * or bulk alike. Each reaches the hub that owns each task, runs that hub's one op for it
 * (`task.backToTodo` / `setBlocked` / `snooze` / `archive`), records the one telemetry
 * event, and answers the tasks as written — with what the hub changed along with it
 * (attention, unread), so an undo restores exactly that.
 *
 * Done is `confirmTaskCompletion` + `task.update` (the hub's `completeTasksOp`).
 * On a hub without 'task-actions' the same fields go through `task.updateMany`.
 */

export interface TaskActionOptions {
  /** The client to use for every task (a page's own hub scope); default: each task's hub. */
  client?: TaskTrpcClient
}

type Updates = Omit<Partial<UpdateTaskInput>, 'id'>

/** `ids` grouped by the client of their hub, in first-seen order. */
export function groupTasksByHub(
  ids: string[],
  client?: TaskTrpcClient
): Array<[TaskTrpcClient, string[]]> {
  const groups = new Map<TaskTrpcClient, string[]>()
  for (const id of new Set(ids)) {
    const c = client ?? getClientForTask(id)
    const group = groups.get(c)
    if (group) group.push(id)
    else groups.set(c, [id])
  }
  return [...groups]
}

const hasFeature = (
  client: TaskTrpcClient,
  feature: 'task-actions' | 'back-to-todo'
): Promise<boolean> =>
  hubHasFeature(client as unknown as Parameters<typeof hubHasFeature>[0], feature)
const hasActions = (client: TaskTrpcClient): Promise<boolean> => hasFeature(client, 'task-actions')

/** Runs the action per hub (`named` there, else `fallback` fields via `updateMany`). */
async function perHub(
  ids: string[],
  opts: TaskActionOptions,
  named: (client: TaskTrpcClient, ids: string[]) => Promise<Task[]>,
  fallback: Updates
): Promise<Task[]> {
  const results = await Promise.all(
    groupTasksByHub(ids, opts.client).map(async ([client, hubIds]) =>
      (await hasActions(client))
        ? named(client, hubIds)
        : (client.task.updateMany.mutate({ ids: hubIds, updates: fallback }) as Promise<Task[]>)
    )
  )
  const written = new Map(results.flat().map((t) => [t.id, t]))
  return ids.flatMap((id) => written.get(id) ?? [])
}

/** Telemetry about a task goes to the hub that owns it (`useTrack().trackTask`). */
const hubOf = (taskId: string): string | null => getHubIdForTask(taskId) ?? null

/**
 * Back to Todo: "not now" — each task moves to its project's Todo column
 * (`getTodoStatus`), read. `todoStatusOf` names that column for a hub without
 * 'back-to-todo', which gets the same fields through `task.updateMany`.
 */
export async function backToTodoTasks(
  ids: string[],
  todoStatusOf: (taskId: string) => string,
  opts: TaskActionOptions = {}
): Promise<Task[]> {
  const results = await Promise.all(
    groupTasksByHub(ids, opts.client).map(async ([client, hubIds]) => {
      if (await hasFeature(client, 'back-to-todo'))
        return client.task.backToTodo.mutate({ ids: hubIds }) as Promise<Task[]>
      const byStatus = new Map<string, string[]>()
      for (const id of hubIds) {
        const status = todoStatusOf(id)
        byStatus.set(status, [...(byStatus.get(status) ?? []), id])
      }
      return (
        await Promise.all(
          [...byStatus].map(
            ([status, group]) =>
              client.task.updateMany.mutate({
                ids: group,
                updates: { status, acknowledged: true, needsAttention: false }
              }) as Promise<Task[]>
          )
        )
      ).flat()
    })
  )
  const written = new Map(results.flat().map((t) => [t.id, t]))
  const tasks = ids.flatMap((id) => written.get(id) ?? [])
  for (const t of tasks) trackForHub(hubOf(t.id), 'task_back_to_todo')
  return tasks
}

export interface BlockedChange {
  blocked: boolean
  /** Blocking: the note (null clears it; omitted keeps it). */
  comment?: string | null
  /** Blocking: when the block lifts (ISO; null: no time; omitted keeps it). Needs a hub
   *  with 'blocked-until'. */
  until?: string | null
}

/**
 * Blocked by hand, or not. Blocking reads the task (the Needs you rules hold a blocked
 * task out); unblocking asks for you again and drops the note and the time with the block
 * (the hub's rules).
 */
export async function setTasksBlocked(
  ids: string[],
  change: BlockedChange,
  opts: TaskActionOptions = {}
): Promise<Task[]> {
  const fallback: Updates = change.blocked
    ? {
        isBlocked: true,
        ...(change.comment !== undefined ? { blockedComment: change.comment } : {}),
        ...(change.until !== undefined ? { blockedUntil: change.until } : {})
      }
    : { isBlocked: false, blockedComment: null }
  const tasks = await perHub(
    ids,
    opts,
    (c, hubIds) => c.task.setBlocked.mutate({ ids: hubIds, ...change }),
    fallback
  )
  for (const t of tasks) {
    if (change.blocked)
      trackForHub(hubOf(t.id), 'task_blocked', { hasComment: String(!!change.comment) })
    else trackForHub(hubOf(t.id), 'task_unblocked')
  }
  return tasks
}

/** Snooze until a time ahead (ISO), or `null`: unsnooze — the task wakes now. */
export async function snoozeTasks(
  ids: string[],
  until: string | null,
  opts: TaskActionOptions = {}
): Promise<Task[]> {
  const tasks = await perHub(
    ids,
    opts,
    (c, hubIds) => c.task.snooze.mutate({ ids: hubIds, until }),
    { snoozedUntil: until }
  )
  for (const t of tasks)
    trackForHub(hubOf(t.id), until === null ? 'task_unsnoozed' : 'task_snoozed')
  return tasks
}

/**
 * Archive tasks (their unarchived subtasks with them): off the board, agents and
 * processes stopped, checkouts removed (artifacts kept), tabs closed (`archiveTasksOp`).
 */
export async function archiveTasks(ids: string[], opts: TaskActionOptions = {}): Promise<void> {
  const unique = [...new Set(ids)]
  await Promise.all(
    groupTasksByHub(unique, opts.client).map(([client, hubIds]) =>
      hubIds.length === 1
        ? client.task.archive.mutate({ id: hubIds[0] })
        : client.task.archiveMany.mutate({ ids: hubIds })
    )
  )
  for (const id of unique) trackForHub(hubOf(id), 'task_archived', { bulk: unique.length > 1 })
}

/** Unarchive tasks: back on the board (their checkouts are not restored). */
export async function unarchiveTasks(ids: string[], opts: TaskActionOptions = {}): Promise<Task[]> {
  const tasks = await Promise.all(
    groupTasksByHub(ids, opts.client).flatMap(([client, hubIds]) =>
      hubIds.map((id) => client.task.unarchive.mutate({ id }) as Promise<Task>)
    )
  )
  return tasks.filter(Boolean)
}
