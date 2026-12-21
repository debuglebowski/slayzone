import type { SlayzoneDb } from '@slayzone/platform'
import type { RecordActivityEventInput } from '@slayzone/history/recorder'
import {
  getCanceledStatus,
  getColumnById,
  getDefaultStatus,
  isTerminalStatus,
  isTriageStatus
} from '@slayzone/projects-contracts'
import {
  timeOf,
  triageSummary,
  type Task,
  type TriagedPayload,
  type TriageInput
} from '@slayzone/task-contracts'
import { getProjectColumns, InvalidTaskUpdateError, parseTask, type OpDeps } from './shared.js'
import { updateTaskOp } from './update.js'

/** `err.code` when the task to triage does not exist on this hub. */
export const TRIAGE_TASK_NOT_FOUND = 'TRIAGE_TASK_NOT_FOUND'

/**
 * One triage action on a task in triage (triage.ts in task-contracts):
 * - accept: to the column asked for (`status`: not triage, Done or Canceled), else the
 *   project's default column (`getDefaultStatus`: past triage), snooze
 *   cleared, and new again — untouched (`accepted_at` now): out of triage the Needs you
 *   rules judge it (`agentGroup`), its "New" wait counted from here;
 * - decline: to its canceled column (`getCanceledStatus`), the optional reason kept;
 * - duplicate: canceled, linked to the task it duplicates (which must exist here);
 * - snooze: stays in triage, hidden from the Triage view until `until` (in the future).
 *
 * The move is an ordinary task update (`updateTaskOp`: its history, events, pushes),
 * then a `task.triaged` history entry says what triage did and why (the reason, the
 * duplicate's original). A duplicate also keeps its link in `tasks.duplicate_of_id`. Refuses (InvalidTaskUpdateError) a task not in triage,
 * a duplicate of a missing task and a snooze in the past.
 */
export async function triageTaskOp(
  db: SlayzoneDb,
  input: TriageInput,
  deps: OpDeps
): Promise<Task> {
  const task = parseTask(
    await db.get<Record<string, unknown>>(
      'SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL',
      [input.id]
    )
  )
  if (!task)
    throw Object.assign(new Error(`Task not found: ${input.id}`), { code: TRIAGE_TASK_NOT_FOUND })
  const columns = await getProjectColumns(db, task.project_id)
  if (!isTriageStatus(task.status, columns))
    throw new InvalidTaskUpdateError(
      `Task "${task.title}" is not in triage (status ${task.status})`
    )

  let patch: {
    status?: string
    snoozedUntil?: string | null
    duplicateOfId?: string
    acceptedFromTriage?: true
  }
  const extra: Partial<TriagedPayload> = {}
  switch (input.action) {
    case 'accept': {
      const to = input.status ?? getDefaultStatus(columns)
      if (
        input.status &&
        (!getColumnById(to, columns) ||
          isTriageStatus(to, columns) ||
          isTerminalStatus(to, columns))
      )
        throw new InvalidTaskUpdateError(`Can't accept "${task.title}" to ${to}`)
      // New again: untouched, its wait counted from now.
      patch = { status: to, snoozedUntil: null, acceptedFromTriage: true }
      break
    }
    case 'decline':
      patch = { status: getCanceledStatus(columns), snoozedUntil: null }
      if (input.reason) extra.reason = input.reason
      break
    case 'duplicate': {
      const original = await db.get<{ id: string; title: string }>(
        'SELECT id, title FROM tasks WHERE id = ? AND deleted_at IS NULL',
        [input.duplicateOfId]
      )
      if (!original)
        throw new InvalidTaskUpdateError(`No task ${input.duplicateOfId} to be a duplicate of`)
      patch = { status: getCanceledStatus(columns), snoozedUntil: null, duplicateOfId: original.id }
      extra.duplicateOfId = original.id
      extra.duplicateOfTitle = original.title
      break
    }
    case 'snooze':
      if (timeOf(input.until) <= Date.now())
        throw new InvalidTaskUpdateError('Snooze until a time in the future')
      patch = { snoozedUntil: input.until }
      extra.until = input.until
      break
  }

  const updated = await updateTaskOp(db, { id: task.id, ...patch }, deps)
  if (!updated)
    throw Object.assign(new Error(`Task not found: ${input.id}`), { code: TRIAGE_TASK_NOT_FOUND })

  const payload: TriagedPayload = {
    action: input.action,
    from: task.status,
    to: updated.status,
    ...extra
  }
  const event: RecordActivityEventInput = {
    entityType: 'task',
    entityId: task.id,
    projectId: task.project_id,
    taskId: task.id,
    kind: 'task.triaged',
    actorType: 'user',
    source: 'task',
    summary: triageSummary(payload),
    payload: payload as unknown as Record<string, unknown>
  }
  await db.namedTxn('task:record-events', { events: [event] })
  return updated
}
