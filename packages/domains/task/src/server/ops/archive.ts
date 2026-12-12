import type { SlayzoneDb } from '@slayzone/platform'
import type { Task } from '@slayzone/task-contracts'
import { archiveTasksOp, type ArchiveTasksDeps } from './archive-many.js'

/** `archiveTasksOp` for one task: the task as written (null: no such task). */
export async function archiveTaskOp(
  db: SlayzoneDb,
  id: string,
  deps: ArchiveTasksDeps
): Promise<Task | null> {
  const [task] = await archiveTasksOp(db, { ids: [id] }, deps)
  return task ?? null
}
