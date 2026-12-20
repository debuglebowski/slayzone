/**
 * The task actions the user takes by name — Back to Todo, Blocked, Archive — one call each
 * for every place the app offers them (the 🔔 sheet, the task's ⋯ menu, its Blocked
 * section, the board's drags and "Archive all"). Each runs the hub's ONE op for it
 * (`task.backToTodo` / `setBlocked` / `archive` / `archiveMany` / `unarchive`), so what
 * the action does to the rest of the task (attention, unread, a block's note and time)
 * is the hub's rule, not the app's. Desktop's twin: `@slayzone/task/client` taskActions.
 *
 * A hub without the feature (older than this app: 'back-to-todo', 'task-actions') has no
 * backToTodo / setBlocked: the same fields go through `task.update` / `task.updateMany`
 * there.
 */
import type { UpdateTaskInput } from '@slayzone/task-contracts'
import type { HubFeature } from '@slayzone/trpc-server/api-version'
import { hubHasFeature } from '@slayzone/transport/client'
import type { HubClient } from '../hub-board'

/** The hub client of the hub that owns the tasks (`useTRPCClient` / `clientFor`). */
export type TaskActionsClient = Pick<HubClient, 'task'>

type Updates = Omit<Partial<UpdateTaskInput>, 'id'>

/**
 * Does the hub behind `client` have `feature`? False when it cannot be asked (the
 * fallback writes the same fields, which every hub reads).
 */
function hubFeature(client: TaskActionsClient, feature: HubFeature): Promise<boolean> {
  return hubHasFeature(client as unknown as Parameters<typeof hubHasFeature>[0], feature).catch(
    () => false
  )
}

/** Does the hub behind `client` run the named task actions ('task-actions')? */
export function hasTaskActions(client: TaskActionsClient): Promise<boolean> {
  return hubFeature(client, 'task-actions')
}

/** The fields a hub without 'task-actions' gets, for `updates` on `ids`. */
function writeFields(client: TaskActionsClient, ids: string[], updates: Updates): Promise<unknown> {
  return ids.length === 1
    ? client.task.update.mutate({ id: ids[0], ...updates })
    : client.task.updateMany.mutate({ ids, updates })
}

/**
 * Back to Todo: "not now" for a task in Needs you — each task moves to its project's Todo
 * column (`backToTodoTarget`), read. The hub finds that column itself
 * (`task.backToTodo`); a hub without 'back-to-todo' gets the same fields, one write per
 * column (`todoStatusOf`: the task's), and the retired `acknowledged` an older hub still
 * keeps Needs you by.
 */
export async function backToTodoTasks(
  client: TaskActionsClient,
  ids: string[],
  todoStatusOf: (taskId: string) => string
): Promise<unknown> {
  const unique = [...new Set(ids)]
  if (unique.length === 0) return []
  if (await hubFeature(client, 'back-to-todo'))
    return client.task.backToTodo.mutate({ ids: unique })
  const byStatus = new Map<string, string[]>()
  for (const id of unique) {
    const status = todoStatusOf(id)
    byStatus.set(status, [...(byStatus.get(status) ?? []), id])
  }
  return Promise.all(
    [...byStatus].map(([status, group]) =>
      writeFields(client, group, { status, acknowledged: true, needsAttention: false })
    )
  )
}

export interface BlockedChange {
  blocked: boolean
  /** Blocking: the note (null clears it; omitted keeps it). Ignored when unblocking. */
  comment?: string | null
}

/**
 * What blocking / unblocking writes on a hub without 'task-actions' (its `task.update`
 * fields). Unblocking drops the note with the block, as the hub's own op does.
 */
export function blockedFallbackFields(change: BlockedChange): Updates {
  return change.blocked
    ? {
        isBlocked: true,
        ...(change.comment !== undefined ? { blockedComment: change.comment } : {})
      }
    : { isBlocked: false, blockedComment: null }
}

/**
 * Blocked by hand, or not. Blocking reads the task (the Needs you rules hold a blocked
 * task out); unblocking asks for you again and drops the note and the time with the
 * block (the hub's rules: send no attention or note fields of your own).
 */
export async function setTasksBlocked(
  client: TaskActionsClient,
  ids: string[],
  change: BlockedChange
): Promise<unknown> {
  const unique = [...new Set(ids)]
  if (unique.length === 0) return []
  if (!(await hasTaskActions(client))) {
    return writeFields(client, unique, blockedFallbackFields(change))
  }
  return client.task.setBlocked.mutate({
    ids: unique,
    blocked: change.blocked,
    ...(change.blocked && change.comment !== undefined ? { comment: change.comment } : {})
  })
}

/**
 * Archive one task (its unarchived subtasks with it): off the board, agents and processes
 * stopped, checkouts removed (artifacts kept), tabs closed (the hub's `archiveTasksOp`).
 */
export function archiveTask(client: TaskActionsClient, id: string): Promise<unknown> {
  return client.task.archive.mutate({ id })
}

/** Archive several tasks in the hub's one bulk op (desktop's "Archive all" of a column). */
export function archiveTasks(client: TaskActionsClient, ids: readonly string[]): Promise<unknown> {
  return client.task.archiveMany.mutate({ ids: [...new Set(ids)] })
}

/** Unarchive a task: back on the board (its checkout is not restored). */
export function unarchiveTask(client: TaskActionsClient, id: string): Promise<unknown> {
  return client.task.unarchive.mutate({ id })
}
