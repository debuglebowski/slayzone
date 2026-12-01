import type { Task } from '@slayzone/task-contracts'

/**
 * The tasks a view shows (docs/plans/spaces-and-views.md): its scope — one project's,
 * or every project's — and nothing temporary. The one place a view's Tasks panel
 * chooses its tasks, so whatever else narrows a view (its Show filter) applies here and
 * reaches the List, the Board and the Map alike.
 */
export function viewTasksOf(tasks: readonly Task[], scope: string | null): Task[] {
  return tasks.filter((t) => (scope === null || t.project_id === scope) && !t.is_temporary)
}

/** {@link viewTasksOf} for a panel (stable while the board and the scope are). */
export function useViewTasks(tasks: readonly Task[], scope: string | null): Task[] {
  return viewTasksOf(tasks, scope)
}
