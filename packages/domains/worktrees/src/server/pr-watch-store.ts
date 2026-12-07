/**
 * The hub's records behind Watch PR (pr-watch.ts): which tasks watch their PR
 * (`task_pr_watch`, v239; a row = on, off by default) and what was already told to
 * each task's agent (the snapshot), so every event wakes it once.
 */
import type { SlayzoneDb } from '@slayzone/platform'
import type { PrWatchSnapshot } from './pr-watch'

export interface PrWatchStore {
  isWatching(taskId: string): Promise<boolean>
  /** On keeps an existing row (and its snapshot); off forgets it, so on again starts afresh. */
  setWatching(taskId: string, enabled: boolean, now: number): Promise<void>
  /** Every watched task, with its snapshot (null before the first look). */
  listWatched(): Promise<Map<string, PrWatchSnapshot | null>>
  /** Only for a task still watched. */
  saveSnapshot(taskId: string, snapshot: PrWatchSnapshot): Promise<void>
}

function parseSnapshot(json: string | null): PrWatchSnapshot | null {
  if (!json) return null
  try {
    const s = JSON.parse(json) as Partial<PrWatchSnapshot> | null
    if (
      !s ||
      typeof s.prUrl !== 'string' ||
      typeof s.state !== 'string' ||
      !Array.isArray(s.failing) ||
      !Array.isArray(s.seen)
    )
      return null
    return {
      prUrl: s.prUrl,
      state: s.state,
      conflicting: s.conflicting === true,
      failing: s.failing.filter((k): k is string => typeof k === 'string'),
      passedOid: typeof s.passedOid === 'string' ? s.passedOid : null,
      seen: s.seen.filter((k): k is string => typeof k === 'string')
    }
  } catch {
    return null
  }
}

export function createPrWatchStore(db: SlayzoneDb): PrWatchStore {
  return {
    async isWatching(taskId) {
      return !!(await db.get('SELECT 1 AS on_ FROM task_pr_watch WHERE task_id = ?', [taskId]))
    },

    async setWatching(taskId, enabled, now) {
      if (enabled)
        await db.run('INSERT OR IGNORE INTO task_pr_watch (task_id, enabled_at) VALUES (?, ?)', [
          taskId,
          new Date(now).toISOString()
        ])
      else await db.run('DELETE FROM task_pr_watch WHERE task_id = ?', [taskId])
    },

    async listWatched() {
      const rows = await db.all<{
        task_id: string
        snapshot_json: string | null
      }>('SELECT task_id, snapshot_json FROM task_pr_watch ORDER BY task_id')
      return new Map(rows.map((r) => [r.task_id, parseSnapshot(r.snapshot_json)]))
    },

    async saveSnapshot(taskId, snapshot) {
      await db.run('UPDATE task_pr_watch SET snapshot_json = ? WHERE task_id = ?', [
        JSON.stringify(snapshot),
        taskId
      ])
    }
  }
}
