import type { SlayzoneDb } from '@slayzone/platform'

/** Tasks blocked now: by hand, or by a link not yet met (`blocker-wait.ts`). */
export async function getAllBlockedTaskIdsOp(db: SlayzoneDb): Promise<string[]> {
  const rows = await db.all<{ id: string }>(
    `SELECT DISTINCT blocks_task_id AS id FROM task_dependencies WHERE met_at IS NULL
      UNION
      SELECT id FROM tasks WHERE is_blocked = 1 AND deleted_at IS NULL`
  )
  return rows.map((r) => r.id)
}
