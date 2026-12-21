import type { Task, TriageRequest } from '@slayzone/task-contracts'
import type { SlayModeTriageActions } from './SlayModeTriage'
import type { TaskChange } from './taskChange'

/** The task's fields a triage action changes: what undo and redo check first. */
type TriageFields = Pick<Task, 'status' | 'snoozed_until'>

const sameFields = (row: TriageFields | null | undefined, as: TriageFields): boolean =>
  !!row && row.status === as.status && (row.snoozed_until ?? null) === (as.snoozed_until ?? null)

/**
 * A triage action on a task in Slay Mode's queue (its header's In progress, Todo,
 * Backlog, Decline, Duplicate, Snooze): done on the task's hub, quietly (Slay Mode's own
 * toast says it), and returned as a change Slay Mode's history keeps, so Z undoes it.
 * The hub's triage does the writes, so the change carries none of its own (`before`,
 * `after` empty): undo is the triage undo (`actions.undo`), redo the action again, each
 * only while the task is where the other left it. Null: the hub did not do it.
 */
export async function triageFromQueue({
  task,
  request,
  label,
  actions,
  read
}: {
  task: Task
  request: TriageRequest
  /** Accept: the column it goes to, by name. */
  label?: string
  actions: SlayModeTriageActions
  /** The task's row on its hub now (null: gone). */
  read: (taskId: string) => Promise<TriageFields | null | undefined>
}): Promise<TaskChange | null> {
  const landed = await actions.triage(task, request, { quiet: true })
  if (!landed) return null
  return {
    kind: 'triage',
    taskId: task.id,
    before: {},
    after: {},
    payload: {
      action: request.action,
      ...(label ? { to: label } : {}),
      ...(request.action === 'snooze' ? { until: request.until } : {})
    },
    extra: {
      holds: async (which) => sameFields(await read(task.id), which === 'undo' ? landed : task),
      undo: () => actions.undo(task),
      redo: async () => {
        await actions.triage(task, request, { quiet: true })
      }
    }
  }
}
