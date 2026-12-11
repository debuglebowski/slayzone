import type { SlayzoneDb } from '@slayzone/platform'
import {
  blockerStateOf,
  snoozeWatchMet,
  timeOf,
  type TaskUnblockedBy
} from '@slayzone/task-contracts'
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
 * it stays met); for a task unblocked by the first one there (`blocker_match` 'any'),
 * its other links with it. A task whose last link just cleared, and that is not blocked by hand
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
      // Unblocked by the first one there (`blocker_match` 'any'): the rest count as cleared.
      await db.run(
        `UPDATE task_dependencies SET met_at = ?
          WHERE blocks_task_id = ? AND met_at IS NULL
            AND (SELECT blocker_match FROM tasks WHERE id = ?) = 'any'`,
        [now, taskId, taskId]
      )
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
      await unblocked(db, taskId, by)
    } catch (err) {
      onError?.(err)
    }
  }
  return changed
}

/**
 * The task is no longer blocked (the hub saw to it): unread and unacknowledged, why
 * (`unblocked_by`), and the note and fallback time of what blocked it gone with the block.
 */
async function unblocked(db: SlayzoneDb, taskId: string, by: TaskUnblockedBy): Promise<void> {
  await updateTask(db, { id: taskId, needsAttention: true, acknowledged: false })
  await db.run(
    'UPDATE tasks SET unblocked_by = ?, blocked_comment = NULL, blocked_until = NULL WHERE id = ?',
    [JSON.stringify(by), taskId]
  )
}

/** Unblocked links and remote blockers still blocking `taskId`. */
async function stillBlockedByLinks(db: SlayzoneDb, taskId: string): Promise<boolean> {
  const row = await db.get<{ n: number }>(
    `SELECT (SELECT COUNT(*) FROM task_dependencies WHERE blocks_task_id = ? AND met_at IS NULL)
          + (SELECT COUNT(*) FROM task_remote_blockers WHERE task_id = ? AND role = 'blocked_by') AS n`,
    [taskId, taskId]
  )
  return (row?.n ?? 0) > 0
}

/**
 * Blocks that reach the time they were set to end (`tasks.blocked_until`), run with every
 * look of the waker. Blocked by hand (a reason): the flag, its note and its time cleared;
 * links it has stay. Blocked on tasks (no flag): the time is their fallback — the links
 * still waiting are dropped. Either way a task nothing local or remote still blocks is
 * unblocked as a link clearing makes it (unread, `unblocked_by`: time). A time left on a
 * task nothing blocks is just dropped. Returns the tasks whose row changed, and the
 * nearest time still ahead (epoch ms; null: none).
 */
export async function liftLapsedBlocks(
  db: SlayzoneDb,
  now: number,
  onError?: (err: unknown) => void
): Promise<{ changed: string[]; nextAt: number | null }> {
  const rows = await db.all<{ id: string; blocked_until: string; is_blocked: number }>(
    `SELECT id, blocked_until, is_blocked FROM tasks
      WHERE blocked_until IS NOT NULL AND deleted_at IS NULL AND archived_at IS NULL`
  )
  const changed: string[] = []
  let nextAt: number | null = null
  for (const row of rows) {
    const at = timeOf(row.blocked_until)
    if (at > now) {
      nextAt = nextAt === null ? at : Math.min(nextAt, at)
      continue
    }
    try {
      // Still the block looked at (not changed or lifted since)?
      const lifted = await db.run(
        `UPDATE tasks SET is_blocked = 0, blocked_comment = NULL, blocked_until = NULL
          WHERE id = ? AND blocked_until = ?`,
        [row.id, row.blocked_until]
      )
      if (lifted.changes === 0) continue
      changed.push(row.id)
      if (!row.is_blocked) {
        // Blocked on tasks: the fallback ends the waits still open.
        const dropped = await db.run(
          'DELETE FROM task_dependencies WHERE blocks_task_id = ? AND met_at IS NULL',
          [row.id]
        )
        if (dropped.changes === 0) continue
      }
      if (await stillBlockedByLinks(db, row.id)) continue
      await unblocked(db, row.id, { at: now, reason: 'time', taskIds: [] })
    } catch (err) {
      onError?.(err)
    }
  }
  return { changed, nextAt }
}
