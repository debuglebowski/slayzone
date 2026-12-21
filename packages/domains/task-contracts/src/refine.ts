/**
 * Refine: picking what to start next among tasks that already have a place. Slay Mode's
 * Refine mode walks the Todo columns, then the Backlog ones, by priority, and moves a
 * task one column up (Backlog → Todo → In progress), snoozes it, sets it aside or marks
 * it done.
 */
import { isTaskSnoozed } from './snooze'
import {
  getColumnById,
  getStatusByCategory,
  type ColumnConfig,
  type WorkflowCategory
} from '@slayzone/workflow'

/** The task fields Refine reads. */
export interface RefineTaskRow {
  id: string
  project_id: string
  status: string
  priority: number
  order: number
  archived_at: string | null
  snoozed_until: string | null
  is_temporary: boolean | number
  is_blocked?: boolean | number
}

/** Refine's columns, in the order it walks them. */
const WALK: readonly WorkflowCategory[] = ['unstarted', 'backlog']

/**
 * The tasks Refine walks: in a Todo-kind (`unstarted`) column, then a backlog one; each
 * by priority (Urgent first), then board order. Not archived, temporary, snoozed at
 * `now` or blocked; of `projectIds` when given (empty: every project). `notNow`: tasks
 * set aside this session, last, in that order.
 */
export function refineTasks<T extends RefineTaskRow>(
  tasks: readonly T[],
  columnsByProjectId: ReadonlyMap<string, ColumnConfig[] | null | undefined>,
  now: Date,
  {
    projectIds = [],
    notNow = []
  }: { projectIds?: readonly string[]; notNow?: readonly string[] } = {}
): T[] {
  const at = now.getTime()
  const rank = (task: T): number => {
    const category = getColumnById(task.status, columnsByProjectId.get(task.project_id))?.category
    return category ? WALK.indexOf(category) : -1
  }
  const walked = tasks
    .filter(
      (t) =>
        (!projectIds.length || projectIds.includes(t.project_id)) &&
        !t.archived_at &&
        !t.is_temporary &&
        !t.is_blocked &&
        !isTaskSnoozed(t, at) &&
        rank(t) >= 0
    )
    .sort((a, b) => rank(a) - rank(b) || a.priority - b.priority || a.order - b.order)
  return notNowLast(walked, notNow)
}

/** `tasks` with those set aside (`notNow`) last, in that order; the rest as they were. */
export function notNowLast<T extends { id: string }>(
  tasks: readonly T[],
  notNow: readonly string[]
): T[] {
  const aside = (t: T): number => notNow.indexOf(t.id)
  return [
    ...tasks.filter((t) => aside(t) < 0),
    ...tasks.filter((t) => aside(t) >= 0).sort((a, b) => aside(a) - aside(b))
  ]
}

/** Where Refine's Move up puts a task, and that column's name. */
export interface RefineTarget {
  status: string
  label: string
}

/**
 * One column up: a backlog task to the project's first Todo-kind column (none: its first
 * started one); a Todo task to its first started column (In progress). Null: the task is
 * neither.
 */
export function refineMoveUp(
  status: string,
  columns: ColumnConfig[] | null | undefined
): RefineTarget | null {
  const category = getColumnById(status, columns)?.category
  const next: readonly WorkflowCategory[] | null =
    category === 'backlog'
      ? ['unstarted', 'started']
      : category === 'unstarted'
        ? ['started']
        : null
  if (!next) return null
  for (const c of next) {
    const target = getStatusByCategory(c, columns)
    if (target) return { status: target, label: getColumnById(target, columns)?.label ?? target }
  }
  return null
}
