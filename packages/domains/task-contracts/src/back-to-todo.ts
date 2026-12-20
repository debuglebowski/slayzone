import { getColumnById, getTodoStatus, type ColumnConfig } from '@slayzone/workflow'

/** Where Back to Todo moves a task: its project's Todo column, and that column's name. */
export interface BackToTodoTarget {
  status: string
  label: string
}

/**
 * Back to Todo ("not now" for a task in Needs you): offered for a started task (In
 * progress, Review, any started column) — none for one in triage, not started or closed.
 * The target is the project's Todo column (`getTodoStatus`: an unstarted column, else
 * the backlog); the button names it.
 */
export function backToTodoTarget(
  status: string,
  columns: ColumnConfig[] | null | undefined
): BackToTodoTarget | null {
  if (getColumnById(status, columns)?.category !== 'started') return null
  const target = getTodoStatus(columns)
  return { status: target, label: getColumnById(target, columns)?.label ?? target }
}
