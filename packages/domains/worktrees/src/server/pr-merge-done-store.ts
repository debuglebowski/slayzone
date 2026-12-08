/**
 * The hub's records behind "mark a task done when its PR merges"
 * (pr-merge-done-watcher.ts): which projects have it on and since when, which open tasks
 * have a PR, when each was opened, and which (task, PR) merges already completed it
 * (`task_pr_merge_completions`, v237).
 */
import type { SlayzoneDb } from '@slayzone/platform'
import { forEachIsolated } from '@slayzone/platform/isolation'
import {
  isTerminalStatus,
  parseColumnsConfig,
  type ColumnConfig
} from '@slayzone/projects-contracts'
import { readEffectiveSettingValue } from '@slayzone/settings-core/server'
import {
  PR_MERGE_MARKS_DONE_SETTING,
  PR_STATUS_MAPPING_SETTING,
  canonicalPrUrl,
  parsePrMergeMarksDone,
  parsePrStatusMapping,
  parseTaskPrState,
  type PrPhase,
  type PrStatusCause,
  type PrStatusMapping,
  type PrStatusTarget,
  type UpdateTaskInput
} from '@slayzone/task-contracts'
import {
  completionKey,
  parseHubTime,
  type MergeDoneAction,
  type PrWatchTask
} from './pr-merge-done'
import { resolvePrStatusTarget, type PrPhaseChange, type PrSeen } from './pr-status-sync'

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
  /**
   * Since when each watching project's statuses are watched (ms). Read after
   * {@link syncWatching}: the same projects.
   */
  statusWatching(): Promise<Map<string, number>>
  /** The phase last recorded per task, and of which PR (canonical url). */
  lastSeenPhases(taskIds: readonly string[]): Promise<Map<string, PrSeen>>
  recordPhase(change: PrPhaseChange, now: number): Promise<void>
  /** Each project's PR → status mapping: its own value, else the hub's, else defaults. */
  statusMappings(projectIds: readonly string[]): Promise<Map<string, PrStatusMapping>>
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
      // A project whose setting can't be read keeps its watch row as it is.
      await forEachIsolated(
        projects,
        { pass: 'pr-watch.read-setting', key: (p) => p.id },
        async (p) => {
          const value = await readEffectiveSettingValue(db, PR_MERGE_MARKS_DONE_SETTING, p.id)
          ;(parsePrMergeMarksDone(value) ? on : off).push(p.id)
        }
      )
      if (off.length > 0)
        await db.run(
          `DELETE FROM project_pr_merge_watch WHERE project_id IN (${placeholders(off.length)})`,
          off
        )
      const since = new Date(now).toISOString()
      await forEachIsolated(on, { pass: 'pr-watch.start', key: (id) => id }, (id) =>
        db.run(
          `INSERT OR IGNORE INTO project_pr_merge_watch (project_id, since, status_since)
           VALUES (?, ?, ?)`,
          [id, since, since]
        )
      )
      // Watching merges from before status moves existed: statuses start now.
      await db.run(
        'UPDATE project_pr_merge_watch SET status_since = ? WHERE status_since IS NULL',
        [since]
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
    },

    async statusWatching() {
      const rows = await db.all<{ project_id: string; status_since: string | null }>(
        'SELECT project_id, status_since FROM project_pr_merge_watch'
      )
      const watching = new Map<string, number>()
      for (const r of rows) {
        const since = parseHubTime(r.status_since)
        if (since !== null) watching.set(r.project_id, since)
      }
      return watching
    },

    async lastSeenPhases(taskIds) {
      const seen = new Map<string, PrSeen>()
      if (taskIds.length === 0) return seen
      const rows = await db.all<{ task_id: string; pr_url: string; phase: string }>(
        `SELECT task_id, pr_url, phase FROM task_pr_phase
          WHERE task_id IN (${placeholders(taskIds.length)})`,
        [...taskIds]
      )
      for (const r of rows) {
        const phase = parseTaskPrState(r.phase)
        if (phase) seen.set(r.task_id, { prUrl: r.pr_url, phase })
      }
      return seen
    },

    async recordPhase(change, now) {
      await db.run(
        `INSERT INTO task_pr_phase (task_id, pr_url, phase, observed_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (task_id) DO UPDATE SET
           pr_url = excluded.pr_url, phase = excluded.phase, observed_at = excluded.observed_at`,
        [
          change.taskId,
          canonicalPrUrl(change.prUrl) ?? change.prUrl.trim().toLowerCase(),
          change.phase,
          new Date(now).toISOString()
        ]
      )
    },

    async statusMappings(projectIds) {
      const mappings = new Map<string, PrStatusMapping>()
      for (const id of new Set(projectIds))
        mappings.set(
          id,
          parsePrStatusMapping(await readEffectiveSettingValue(db, PR_STATUS_MAPPING_SETTING, id))
        )
      return mappings
    }
  }
}

interface TaskForPr {
  status: string
  pr_state: string | null
  archived_at: string | null
  deleted_at: string | null
  columns_config: string | null
}

const readTaskForPr = (db: SlayzoneDb, taskId: string) =>
  db.get<TaskForPr>(
    `SELECT t.status, t.pr_state, t.archived_at, t.deleted_at, p.columns_config
       FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.id = ?`,
    [taskId]
  )

const causeOf = (c: { prNumber: number; prUrl: string }): PrStatusCause => ({
  kind: 'pr',
  prNumber: c.prNumber,
  prUrl: c.prUrl
})

/**
 * Move a task whose PR merged to where its project's mapping sends merges — by
 * default its completed column, the same "done" the app's done buttons and
 * `slay tasks done` mean (`getDoneStatus`, by column category, never a hard-coded
 * name). `update` is the hub's task update (all its side effects: events, board push,
 * integration push); the history entry reads "Moved by PR #N". False, writing
 * nothing, when the task is gone, archived, deleted, already completed or canceled,
 * or its project has no such column.
 */
export async function completeTaskForMergedPr(
  db: SlayzoneDb,
  merged: { taskId: string; prNumber: number; prUrl: string },
  target: PrStatusTarget,
  update: (input: UpdateTaskInput) => Promise<unknown>
): Promise<boolean> {
  const row = await readTaskForPr(db, merged.taskId)
  if (!row || row.archived_at || row.deleted_at) return false
  const columns = parseColumnsConfig(row.columns_config)
  if (isTerminalStatus(row.status, columns)) return false
  const status = resolvePrStatusTarget(target, columns)
  if (!status) return false
  await update({ id: merged.taskId, status, prState: 'merged', statusCause: causeOf(merged) })
  return true
}

export type PrPhaseApplyResult = 'moved' | 'state' | 'unchanged' | 'deferred' | 'gone'

/**
 * Apply one PR phase change to its task: record the phase on the row (the card shows
 * it) and, when `target` is set (an event the project maps to a column), move the
 * task there — one task update, logged "Moved by PR #N". Never moves a task out of a
 * completed or canceled column, and defers (writes nothing) a move into one while an
 * agent of the task is mid-reply (completing stops agents). `gone` = archived,
 * deleted or missing.
 */
export async function applyPrPhaseToTask(
  db: SlayzoneDb,
  change: {
    taskId: string
    prNumber: number
    prUrl: string
    phase: PrPhase
    target: PrStatusTarget | null
  },
  deps: {
    update: (input: UpdateTaskInput) => Promise<unknown>
    isMidReply: (taskId: string) => Promise<boolean>
  }
): Promise<PrPhaseApplyResult> {
  const row = await readTaskForPr(db, change.taskId)
  if (!row || row.archived_at || row.deleted_at) return 'gone'
  const columns = parseColumnsConfig(row.columns_config)
  let status = change.target === null ? null : resolvePrStatusTarget(change.target, columns)
  if (status === row.status || isTerminalStatus(row.status, columns)) status = null
  if (status && isTerminalStatus(status, columns) && (await deps.isMidReply(change.taskId)))
    return 'deferred'
  const input: UpdateTaskInput = { id: change.taskId }
  if (status) {
    input.status = status
    input.statusCause = causeOf(change)
  }
  if (parseTaskPrState(row.pr_state) !== change.phase) input.prState = change.phase
  if (input.status === undefined && input.prState === undefined) return 'unchanged'
  await deps.update(input)
  return status ? 'moved' : 'state'
}
