/**
 * Triage: new work that has not been looked at yet, kept off the board until someone
 * accepts, declines, marks it a duplicate or snoozes it (Linear-style, SlayZone-native).
 *
 * A task is in triage when its status is a `triage` column of its project (the default
 * columns' Triage, id `inbox`). Nothing else marks it: accepting moves it to the column asked for, else
 * the project's default column (`getDefaultStatus`), declining and duplicates to its canceled one
 * (`getCanceledStatus`), snoozing hides it until a date (`snoozed_until`).
 *
 * Shared by the hub's triage op (`task.triage`, REST `POST /api/tasks/:id/triage`, the
 * CLI's `slay tasks triage`), its intake (`createTaskOp`) and the Triage view.
 */
import { z } from 'zod'
import { isTaskSnoozed } from './snooze'
import { timeOf } from './time'
import {
  getColumnById,
  getDefaultStatus,
  getStatusByCategory,
  getTriageStatus,
  resolveColumns,
  type ColumnConfig
} from '@slayzone/workflow'

// ── Intake ───────────────────────────────────────────────────────────────────────

/**
 * Hub setting a project may override: '1' = tasks made from outside the board (the
 * CLI, agents over MCP, a teammate on a shared hub) without a status land in triage.
 * Unset = off.
 */
export const TRIAGE_EXTERNAL_SETTING = 'triage_external_tasks'

/** The setting's value: off unless switched on. */
export function parseTriageExternal(value: string | null | undefined): boolean {
  if (value === null || value === undefined) return false
  return value === '1' || value.toLowerCase() === 'true'
}

/**
 * Where a create comes from, for where it lands when it names no status:
 * - `board`: the app's own board and dialogs: the project's default column, never triage;
 * - `external`: from outside the board: triage when the project says so
 *   ({@link TRIAGE_EXTERNAL_SETTING});
 * - `triage`: asked for triage outright (`slay tasks create --triage`).
 */
export const TASK_INTAKES = ['board', 'external', 'triage'] as const
export type TaskIntake = (typeof TASK_INTAKES)[number]

/**
 * A new task's status: the one it names, else its template's, else triage (asked for,
 * or from outside the board in a project that triages such tasks, when the project has a
 * triage column), else the project's default. `explicit` and `template` are already
 * checked against the project's columns (null: none, or unknown).
 */
export function intakeStatus(input: {
  columns: ColumnConfig[] | null | undefined
  explicit: string | null
  template: string | null
  intake: TaskIntake | undefined
  externalToTriage: boolean
}): string {
  if (input.explicit) return input.explicit
  if (input.template) return input.template
  const wantsTriage =
    input.intake === 'triage' || (input.intake === 'external' && input.externalToTriage)
  return (wantsTriage ? getTriageStatus(input.columns) : null) ?? getDefaultStatus(input.columns)
}

// ── Actions ──────────────────────────────────────────────────────────────────────

/** What one key does to a triage item. */
export const TRIAGE_ACTIONS = ['accept', 'decline', 'duplicate', 'snooze'] as const
export type TriageAction = (typeof TRIAGE_ACTIONS)[number]

/** The longest decline reason kept. */
export const TRIAGE_REASON_MAX = 2000

const id = z.string().min(1).max(200)

export const TriageInputSchema = z
  .discriminatedUnion('action', [
    // `status`: the column to accept it to (Slay Mode's In progress / Todo / Backlog);
    // absent: the project's default column. Never triage, Done or Canceled.
    z.object({ id, action: z.literal('accept'), status: id.optional() }),
    z.object({
      id,
      action: z.literal('decline'),
      reason: z.string().max(TRIAGE_REASON_MAX).optional()
    }),
    z.object({ id, action: z.literal('duplicate'), duplicateOfId: id }),
    z.object({
      id,
      action: z.literal('snooze'),
      until: z.string().refine((v) => !Number.isNaN(Date.parse(v)), 'until must be a date')
    })
  ])
  .refine((v) => v.action !== 'duplicate' || v.duplicateOfId !== v.id, {
    message: 'A task cannot be a duplicate of itself'
  })
  .transform((v) => {
    if (v.action !== 'decline') return v
    const reason = v.reason?.trim()
    return reason ? { id: v.id, action: v.action, reason } : { id: v.id, action: v.action }
  })

/** A column Accept can put a task in: the first of its kind, by name. */
export interface TriageAcceptTarget {
  kind: 'started' | 'unstarted' | 'backlog'
  status: string
  label: string
}

/**
 * Where Accept can put a task in triage (Slay Mode's queue offers each as a button): the
 * project's first In progress-kind column (`started`), Todo-kind (`unstarted`) and
 * backlog, in that order. A kind the project has no column of is left out.
 */
export function triageAcceptTargets(
  columns: ColumnConfig[] | null | undefined
): TriageAcceptTarget[] {
  const kinds = ['started', 'unstarted', 'backlog'] as const
  return kinds.flatMap((kind) => {
    const status = getStatusByCategory(kind, columns)
    if (!status) return []
    return [{ kind, status, label: getColumnById(status, columns)?.label ?? status }]
  })
}

export type TriageInput = z.output<typeof TriageInputSchema>

/** A triage action, without the task (a surface adds the task it shows). */
export type TriageRequest = DistributiveOmit<TriageInput, 'id'>
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

/** A triage request, checked (throws on anything else). */
export function parseTriageInput(raw: unknown): TriageInput {
  return TriageInputSchema.parse(raw)
}

/** What a triage action did, kept in the task's history (`task.triaged`). */
export interface TriagedPayload {
  action: TriageAction
  from: string
  to: string
  reason?: string
  duplicateOfId?: string
  duplicateOfTitle?: string
  until?: string
}

/** The history line for a triage action. */
export function triageSummary(p: TriagedPayload): string {
  switch (p.action) {
    case 'accept':
      return 'Accepted from triage'
    case 'decline':
      return p.reason ? `Declined: ${p.reason}` : 'Declined'
    case 'duplicate':
      return p.duplicateOfTitle ? `Marked duplicate of “${p.duplicateOfTitle}”` : 'Marked duplicate'
    case 'snooze':
      return `Snoozed in triage until ${p.until ?? ''}`.trim()
  }
}

// ── The Triage view ──────────────────────────────────────────────────────────────

/** The task fields the Triage view reads. */
export interface TriageTaskRow {
  id: string
  project_id: string
  status: string
  created_at: string
  archived_at: string | null
  snoozed_until: string | null
  is_temporary: boolean | number
}

export { timeOf } from './time'

/** "now", "5m", "3h", "2d", "4w": how long a task has waited in triage. */
export function triageAge(createdAt: string, now: number): string {
  const minutes = Math.floor(Math.max(0, now - timeOf(createdAt)) / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  return days < 7 ? `${days}d` : `${Math.floor(days / 7)}w`
}

/**
 * The tasks the Triage view lists: in a triage column of their project, not archived,
 * not temporary, not snoozed at `now`; of `projectIds` when given (empty: every
 * project). Newest first.
 */
export function triageTasks<T extends TriageTaskRow>(
  tasks: readonly T[],
  columnsByProjectId: ReadonlyMap<string, ColumnConfig[] | null | undefined>,
  now: Date,
  projectIds: readonly string[] = []
): T[] {
  const triageOf = new Map<string, Set<string>>()
  const triageIds = (projectId: string): Set<string> => {
    let ids = triageOf.get(projectId)
    if (!ids) {
      ids = new Set(
        resolveColumns(columnsByProjectId.get(projectId) ?? null)
          .filter((c) => c.category === 'triage')
          .map((c) => c.id)
      )
      triageOf.set(projectId, ids)
    }
    return ids
  }
  const only = projectIds.length ? new Set(projectIds) : null
  return tasks
    .filter(
      (t) =>
        (!only || only.has(t.project_id)) &&
        !t.archived_at &&
        !t.is_temporary &&
        !isTaskSnoozed(t, now.getTime()) &&
        triageIds(t.project_id).has(t.status)
    )
    .sort((a, b) => timeOf(b.created_at) - timeOf(a.created_at) || a.id.localeCompare(b.id))
}

/** What a task was before a triage action, as Undo needs it. */
export interface TriageUndoSource {
  id: string
  status: string
  snoozed_until: string | null
  /** Absent: an older hub with no column; the link is then left alone. */
  duplicate_of_id?: string | null
}

/** The task update that puts a triaged task back as it was (status, snooze, duplicate link). */
export function triageUndoPatch(task: TriageUndoSource): {
  id: string
  status: string
  snoozedUntil: string | null
  duplicateOfId?: string | null
} {
  return {
    id: task.id,
    status: task.status,
    snoozedUntil: task.snoozed_until,
    ...(task.duplicate_of_id !== undefined ? { duplicateOfId: task.duplicate_of_id } : {})
  }
}

/**
 * A task's duplicate links on a board (`tasks.duplicate_of_id`): the task it duplicates
 * (`original` null when that task is not on this board, e.g. purged or another hub's)
 * and the tasks marked duplicates of it, in board order.
 */
export function duplicateLinks<T extends { id: string; duplicate_of_id?: string | null }>(
  task: T,
  tasks: readonly T[]
): { originalId: string | null; original: T | null; duplicates: T[] } {
  const originalId = task.duplicate_of_id ?? null
  return {
    originalId,
    original: originalId ? (tasks.find((t) => t.id === originalId) ?? null) : null,
    duplicates: tasks.filter((t) => t.duplicate_of_id === task.id)
  }
}
