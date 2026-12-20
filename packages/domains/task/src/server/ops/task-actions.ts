import type { SlayzoneDb } from '@slayzone/platform'
import { getTodoStatus, parseColumnsConfig } from '@slayzone/projects-contracts'
import type { Task, UpdateTaskInput } from '@slayzone/task-contracts'
import { InvalidTaskUpdateError, type OpDeps } from './shared.js'
import { updateManyTasksOp } from './update-many.js'

/**
 * The task actions the user takes by name — Back to Todo, Blocked, Snooze — each ONE op
 * every entry point calls (the app's buttons, menus, keys and Slay Mode, mobile, the CLI,
 * REST, MCP), single or bulk alike. What each does to the rest of the task (attention,
 * unread, the time a block lifts) is `updateTask`'s rules, so no caller assembles it.
 * Done is `completeTasksOp` (./complete.ts); archive `archiveTasksOp` (./archive-many.ts).
 */

type Deps = Pick<OpDeps, 'ipcMain' | 'onMutation'>

const run = (
  db: SlayzoneDb,
  ids: string[],
  updates: Omit<Partial<UpdateTaskInput>, 'id'>,
  deps: Deps
): Promise<Task[]> => updateManyTasksOp(db, { ids: [...new Set(ids)], updates }, deps as OpDeps)

/**
 * Retired Acknowledge (an older app's button, `task.acknowledge`): reads the tasks — the
 * unread dot goes, a new task is no longer new — no more; the same as the retired
 * `acknowledged: true` flag (`updateTask`). Whether a task needs you is the Needs you
 * rules' to say (task-contracts needs-you-rules.ts); "not now" is Back to Todo, Snooze or
 * Blocked.
 */
export async function acknowledgeTasksOp(
  db: SlayzoneDb,
  input: { ids: string[] },
  deps: Deps
): Promise<Task[]> {
  return run(db, input.ids, { acknowledged: true }, deps)
}

/**
 * Back to Todo: "not now" for a task in Needs you. Each task moves to its project's Todo
 * column (`getTodoStatus`: an unstarted column, else the backlog), and is read — the user
 * touched it. Unknown ids are skipped. Answers the tasks in the order of the ids.
 */
export async function backToTodoTasksOp(
  db: SlayzoneDb,
  input: { ids: string[] },
  deps: Deps
): Promise<Task[]> {
  const ids = [...new Set(input.ids)]
  if (ids.length === 0) return []
  const rows = await db.all<{ id: string; columns_config: string | null }>(
    `SELECT t.id, p.columns_config FROM tasks t JOIN projects p ON p.id = t.project_id
     WHERE t.id IN (${ids.map(() => '?').join(', ')})`,
    ids
  )
  const byTarget = new Map<string, string[]>()
  for (const r of rows) {
    const target = getTodoStatus(parseColumnsConfig(r.columns_config))
    byTarget.set(target, [...(byTarget.get(target) ?? []), r.id])
  }
  const moved = new Map<string, Task>()
  for (const [status, group] of byTarget)
    for (const task of await run(
      db,
      group,
      { status, needsAttention: false, untouched: false },
      deps
    ))
      moved.set(task.id, task)
  return ids.flatMap((id) => moved.get(id) ?? [])
}

export interface SetTasksBlockedInput {
  ids: string[]
  blocked: boolean
  /** Blocking: the note (null clears it; omitted keeps it). Ignored when unblocking. */
  comment?: string | null
  /** Blocking: when the hub lifts the block (ISO; null: no time; omitted keeps it). */
  until?: string | null
}

/**
 * Blocked by hand, or not. Blocking reads the task (the rules hold a blocked task out of
 * Needs you, `blocked_now`); unblocking asks for you again
 * and drops the note and the time with the block (`updateTask`). Links (blocked by
 * other tasks) are `writeBlockerLinks`.
 */
export async function setTasksBlockedOp(
  db: SlayzoneDb,
  input: SetTasksBlockedInput,
  deps: Deps
): Promise<Task[]> {
  if (!input.blocked) return run(db, input.ids, { isBlocked: false }, deps)
  if (input.until != null && !Number.isFinite(Date.parse(input.until)))
    throw new InvalidTaskUpdateError(`Not a time: "${input.until}"`)
  return run(
    db,
    input.ids,
    {
      isBlocked: true,
      ...(input.comment !== undefined ? { blockedComment: input.comment } : {}),
      ...(input.until !== undefined
        ? { blockedUntil: input.until === null ? null : new Date(input.until).toISOString() }
        : {})
    },
    deps
  )
}

/**
 * Snooze until a time ahead (ISO), or `null`: unsnooze, the task wakes now — unread, in
 * Needs you (`wakesFromSnooze`).
 */
export async function snoozeTasksOp(
  db: SlayzoneDb,
  input: { ids: string[]; until: string | null },
  deps: Deps
): Promise<Task[]> {
  if (input.until === null) return run(db, input.ids, { snoozedUntil: null }, deps)
  const at = Date.parse(input.until)
  if (!Number.isFinite(at) || at <= Date.now())
    throw new InvalidTaskUpdateError(`Not a time ahead: "${input.until}".`)
  return run(db, input.ids, { snoozedUntil: new Date(at).toISOString() }, deps)
}
