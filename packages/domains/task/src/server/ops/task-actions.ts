import type { SlayzoneDb } from '@slayzone/platform'
import type { Task, UpdateTaskInput } from '@slayzone/task-contracts'
import { InvalidTaskUpdateError, type OpDeps } from './shared.js'
import { updateManyTasksOp } from './update-many.js'

/**
 * The task actions the user takes by name — Acknowledge, Blocked, Snooze — each ONE op
 * every entry point calls (the app's buttons, menus, keys and SuperSlay, mobile, the CLI,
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

/** Acknowledge: Needs you → Idle (until the main agent's next real turn), read. */
export async function acknowledgeTasksOp(
  db: SlayzoneDb,
  input: { ids: string[] },
  deps: Deps
): Promise<Task[]> {
  return run(db, input.ids, { acknowledged: true, needsAttention: false }, deps)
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
 * Blocked by hand, or not. Blocking acknowledges the task; unblocking asks for you again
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
