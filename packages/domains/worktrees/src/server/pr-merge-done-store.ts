/**
 * The hub's records behind "mark a task done when its PR merges"
 * (pr-merge-done-watcher.ts): which projects have it on and since when, which open tasks
 * have a PR, when each was opened, and which (task, PR) merges already completed it
 * (`task_pr_merge_completions`, v237).
 */
import type { SlayzoneDb } from '@slayzone/platform'
import {
  getDoneStatus,
  isTerminalStatus,
  parseColumnsConfig,
  type ColumnConfig
} from '@slayzone/projects-contracts'
import { readEffectiveSettingValue } from '@slayzone/settings-core/server'
import {
  PR_MERGE_MARKS_DONE_SETTING,
  canonicalPrUrl,
  parsePrMergeMarksDone
} from '@slayzone/task-contracts'
import {
  completionKey,
  parseHubTime,
  type MergeDoneAction,
  type PrWatchTask
} from './pr-merge-done'

/** A whole sweep, one project's tasks (a project-wide merge), or one task. */
export type PrCheckScope = { taskId: string } | { projectId: string }

export interface PrMergeDoneStore {
  /**
   * The projects that have the setting on (their own value, else the hub's), each with
   * when it turned on (ms; `now` the first time seen on). A project seen off forgets
   * its start, so switching it on again starts afresh.
   */
  syncWatching(now: number): Promise<Map<string, number>>
  /** Open tasks (not in a completed or canceled column, archived, deleted or temporary) with a PR. */
  listCandidates(scope?: PrCheckScope): Promise<PrWatchTask[]>
  /** When each task was created or last reopened from a terminal status (ms). */
  openSince(taskIds: readonly string[]): Promise<Map<string, number>>
  /** {@link completionKey}s already completed for these tasks. */
  completedPairs(taskIds: readonly string[]): Promise<Set<string>>
  recordCompleted(action: MergeDoneAction, now: number): Promise<void>
}

const placeholders = (n: number): string => Array.from({ length: n }, () => '?').join(', ')

export function createPrMergeDoneStore(db: SlayzoneDb): PrMergeDoneStore {
  /** A memoized column parser: each distinct project config parsed once per call. */
  const columnsParser = () => {
    const cache = new Map<string | null, ColumnConfig[] | null>()
    return (raw: string | null): ColumnConfig[] | null => {
      if (!cache.has(raw)) cache.set(raw, parseColumnsConfig(raw))
      return cache.get(raw) ?? null
    }
  }

  return {
    async syncWatching(now) {
      const projects = await db.all<{ id: string }>('SELECT id FROM projects ORDER BY id')
      const on: string[] = []
      const off: string[] = []
      for (const p of projects) {
        const value = await readEffectiveSettingValue(db, PR_MERGE_MARKS_DONE_SETTING, p.id)
        ;(parsePrMergeMarksDone(value) ? on : off).push(p.id)
      }
      if (off.length > 0)
        await db.run(
          `DELETE FROM project_pr_merge_watch WHERE project_id IN (${placeholders(off.length)})`,
          off
        )
      const since = new Date(now).toISOString()
      for (const id of on)
        await db.run(
          'INSERT OR IGNORE INTO project_pr_merge_watch (project_id, since) VALUES (?, ?)',
          [id, since]
        )
      const rows = await db.all<{ project_id: string; since: string }>(
        'SELECT project_id, since FROM project_pr_merge_watch'
      )
      const watching = new Map<string, number>()
      for (const r of rows) watching.set(r.project_id, parseHubTime(r.since) ?? now)
      return watching
    },

    async listCandidates(scope) {
      const where: string[] = []
      const params: unknown[] = []
      if (scope && 'taskId' in scope) {
        where.push('t.id = ?')
        params.push(scope.taskId)
      } else if (scope) {
        where.push('t.project_id = ?')
        params.push(scope.projectId)
      }
      const rows = await db.all<{
        id: string
        project_id: string
        status: string
        pr_url: string | null
        has_worktree: number | null
        has_base_dir: number | null
        columns_config: string | null
      }>(
        `SELECT t.id, t.project_id, t.status, t.pr_url, t.has_worktree, t.has_base_dir,
                p.columns_config
           FROM tasks t JOIN projects p ON p.id = t.project_id
          WHERE t.archived_at IS NULL AND t.deleted_at IS NULL
            AND COALESCE(t.is_temporary, 0) = 0
            AND ((t.pr_url IS NOT NULL AND t.pr_url != '')
                 OR t.has_worktree = 1 OR t.has_base_dir = 1)
            ${where.map((w) => `AND ${w}`).join(' ')}
          ORDER BY t.id`,
        params
      )
      const columns = columnsParser()
      return rows
        .filter((r) => !isTerminalStatus(r.status, columns(r.columns_config)))
        .map((r) => ({
          id: r.id,
          projectId: r.project_id,
          prUrl: r.pr_url ? r.pr_url : null,
          hasOwnCheckout: r.has_worktree === 1 || r.has_base_dir === 1
        }))
    },

    async openSince(taskIds) {
      const since = new Map<string, number>()
      if (taskIds.length === 0) return since
      const ph = placeholders(taskIds.length)
      const tasks = await db.all<{ id: string; created_at: string; columns_config: string | null }>(
        `SELECT t.id, t.created_at, p.columns_config
           FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.id IN (${ph})`,
        [...taskIds]
      )
      const columns = columnsParser()
      const columnsByTask = new Map(tasks.map((t) => [t.id, columns(t.columns_config)]))
      for (const t of tasks) {
        const created = parseHubTime(t.created_at)
        if (created !== null) since.set(t.id, created)
      }
      const changes = await db.all<{
        task_id: string
        payload_json: string | null
        created_at: string
      }>(
        `SELECT task_id, payload_json, created_at FROM activity_events
          WHERE kind = 'task.status_changed' AND task_id IN (${ph})`,
        [...taskIds]
      )
      for (const c of changes) {
        const at = parseHubTime(c.created_at)
        if (at === null) continue
        let from: unknown
        try {
          from = (JSON.parse(c.payload_json ?? 'null') as { from?: unknown } | null)?.from
        } catch {
          continue
        }
        // A reopen: leaving a completed or canceled column.
        if (typeof from !== 'string' || !isTerminalStatus(from, columnsByTask.get(c.task_id)))
          continue
        if (at > (since.get(c.task_id) ?? Number.NEGATIVE_INFINITY)) since.set(c.task_id, at)
      }
      return since
    },

    async completedPairs(taskIds) {
      if (taskIds.length === 0) return new Set()
      const rows = await db.all<{ task_id: string; pr_url: string }>(
        `SELECT task_id, pr_url FROM task_pr_merge_completions
          WHERE task_id IN (${placeholders(taskIds.length)})`,
        [...taskIds]
      )
      return new Set(rows.map((r) => completionKey(r.task_id, r.pr_url)))
    },

    async recordCompleted(action, now) {
      await db.run(
        `INSERT OR IGNORE INTO task_pr_merge_completions (task_id, pr_url, merged_at, completed_at)
         VALUES (?, ?, ?, ?)`,
        [
          action.taskId,
          canonicalPrUrl(action.prUrl) ?? action.prUrl.trim().toLowerCase(),
          action.mergedAt,
          new Date(now).toISOString()
        ]
      )
    }
  }
}

/**
 * Move a task to its project's completed column — the same "done" the app's done
 * buttons and `slay tasks done` mean (`getDoneStatus`, by column category, never a
 * hard-coded name). `updateStatus` is the hub's task update (all its side effects:
 * events, board push, integration push). False, writing nothing, when the task is
 * gone, archived, deleted, or already completed or canceled.
 */
export async function completeTaskForMergedPr(
  db: SlayzoneDb,
  taskId: string,
  updateStatus: (taskId: string, status: string) => Promise<unknown>
): Promise<boolean> {
  const row = await db.get<{
    status: string
    archived_at: string | null
    deleted_at: string | null
    columns_config: string | null
  }>(
    `SELECT t.status, t.archived_at, t.deleted_at, p.columns_config
       FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.id = ?`,
    [taskId]
  )
  if (!row || row.archived_at || row.deleted_at) return false
  const columns = parseColumnsConfig(row.columns_config)
  if (isTerminalStatus(row.status, columns)) return false
  await updateStatus(taskId, getDoneStatus(columns))
  return true
}
