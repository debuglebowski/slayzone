import type { SlayzoneDb } from '@slayzone/platform'
import { blockerStateOf, snoozeWatchMet, type TaskUnblockedBy } from '@slayzone/task-contracts'
import { updateTask } from './ops/shared.js'
import { readSnoozeWatchFacts } from './snooze-condition.js'

interface LinkRow {
  blocker: string
  blocked: string
  wait_state: string | null
  added_at: number | null
}

/**
 * The hub's pass over "blocked by" links not yet met (`blocker-wait.ts` in
 * @slayzone/task-contracts), run with every look of its waker (`snooze-wake.ts`): a
 * link whose blocker got there — or was deleted or archived — is marked met (`met_at`;
 * it stays met). A task whose last link just cleared, and that is not blocked by hand
 * or by a task on another hub, is unblocked: unread and unacknowledged, with why
 * (`unblocked_by`) — unless every link that cleared predates self-clearing links
 * (`added_at` null), which clear quietly. Returns the tasks whose row changed.
 */
export async function clearMetBlockers(
  db: SlayzoneDb,
  now: number,
  onError?: (err: unknown) => void
): Promise<string[]> {
  const links = await db.all<LinkRow>(
    `SELECT d.task_id AS blocker, d.blocks_task_id AS blocked, d.wait_state, d.added_at
       FROM task_dependencies d JOIN tasks t ON t.id = d.blocks_task_id
      WHERE d.met_at IS NULL AND t.deleted_at IS NULL AND t.archived_at IS NULL`
  )
  if (links.length === 0) return []
  const facts = await readSnoozeWatchFacts(
    db,
    links.map((l) => l.blocker),
    now
  )
  // Per blocked task: the links that cleared just now.
  const cleared = new Map<string, Array<{ blocker: string; gone: boolean; quiet: boolean }>>()
  for (const link of links) {
    try {
      const blocker = facts.get(link.blocker)
      const gone = !blocker
      if (!gone && !snoozeWatchMet(blockerStateOf(link.wait_state), blocker)) continue
      // Still the link looked at (not re-armed or removed since)?
      const marked = await db.run(
        `UPDATE task_dependencies SET met_at = ?
          WHERE task_id = ? AND blocks_task_id = ? AND met_at IS NULL AND wait_state IS ?`,
        [now, link.blocker, link.blocked, link.wait_state]
      )
      if (marked.changes === 0) continue
      const list = cleared.get(link.blocked) ?? []
      list.push({ blocker: link.blocker, gone, quiet: link.added_at === null })
      cleared.set(link.blocked, list)
    } catch (err) {
      onError?.(err)
    }
  }
  const changed: string[] = []
  for (const [taskId, list] of cleared) {
    try {
      changed.push(taskId)
      const still = await db.get<{ n: number }>(
        `SELECT (SELECT COUNT(*) FROM task_dependencies WHERE blocks_task_id = ? AND met_at IS NULL)
              + (SELECT COUNT(*) FROM task_remote_blockers WHERE task_id = ? AND role = 'blocked_by')
              + (SELECT COUNT(*) FROM tasks WHERE id = ? AND is_blocked = 1) AS n`,
        [taskId, taskId, taskId]
      )
      if ((still?.n ?? 0) > 0 || list.every((c) => c.quiet)) continue
      const by: TaskUnblockedBy = {
        at: now,
        reason: list.every((c) => c.gone) ? 'gone' : 'met',
        taskIds: list.map((c) => c.blocker)
      }
      await updateTask(db, { id: taskId, needsAttention: true, acknowledged: false })
      await db.run('UPDATE tasks SET unblocked_by = ? WHERE id = ?', [JSON.stringify(by), taskId])
    } catch (err) {
      onError?.(err)
    }
  }
  return changed
}
