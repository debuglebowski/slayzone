import type { Task } from '@slayzone/task-contracts'

/**
 * The tasks a view shows (docs/plans/spaces-and-views.md): its projects' — the ones it
 * picked, or every project's when it picked none — and nothing temporary. The one place
 * a view's Tasks panel chooses its tasks, so whatever else narrows a view (its task
 * filters) applies here and reaches the List, the Board and the Map alike.
 */
export function viewTasksOf(tasks: readonly Task[], projectIds: readonly string[]): Task[] {
  return tasks.filter(
    (t) => (projectIds.length === 0 || projectIds.includes(t.project_id)) && !t.is_temporary
  )
}

/** {@link viewTasksOf} for a panel (stable while the board and the projects are). */
export function useViewTasks(tasks: readonly Task[], projectIds: readonly string[]): Task[] {
  return viewTasksOf(tasks, projectIds)
}
