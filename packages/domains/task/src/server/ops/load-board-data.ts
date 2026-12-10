import { projectNotInTransitSql } from '@slayzone/projects/server'
import type { SlayzoneDb } from '@slayzone/platform'
import { encodeTaskColumns, toCardRow, type Task, type TaskColumns } from '@slayzone/task-contracts'
import type { Project } from '@slayzone/projects-contracts'
import { attachPlacements, parseProject } from '@slayzone/projects/server'
import { NOT_IN_TRANSIT, parseTasks, TASK_ORDER_BY } from './shared.js'

export interface BoardData {
  /** Empty when the rows came as {@link BoardData.taskColumns}. */
  tasks: Task[]
  /** The rows as columns (`encoding: 'columns'`); absent: they are in `tasks`. */
  taskColumns?: TaskColumns
  projects: Project[]
  tags: unknown[]
  taskTags: Record<string, string[]>
  blockedTaskIds: string[]
  /** Archived tasks were left out (`archived: 'exclude'`); absent: they are in. */
  archivedExcluded?: true
}

/**
 * Which rows a board answers with: `full` (every field — the default, what older
 * clients read) or `card` (without `TASK_CARD_OMITTED_FIELDS`, the page-only
 * fields; a client reads those from the task's own row).
 */
export interface BoardRowsOptions {
  rows?: 'full' | 'card'
  /**
   * `exclude`: leave archived tasks out of the board (a client loads them per project
   * on demand, `loadArchivedRowsOp`). Default `include` — what older clients read.
   * On `loadBoardRowsOp` it only changes the successor rows are placed by (the
   * requested rows themselves come back archived or not).
   */
  archived?: 'include' | 'exclude'
}

const LIVE = 't.archived_at IS NULL'

/**
 * `board` with its rows as columns (`taskColumns`, `tasks` empty) — each key once
 * instead of per row. Rows whose key sets differ stay as they are.
 */
export function boardAsColumns(board: BoardData): BoardData {
  const taskColumns = encodeTaskColumns(board.tasks)
  return taskColumns ? { ...board, tasks: [], taskColumns } : board
}

const shapeRows = (tasks: Task[], opts: BoardRowsOptions): Task[] =>
  opts.rows === 'card' ? tasks.map((t) => toCardRow(t)) : tasks

export async function loadBoardDataOp(
  db: SlayzoneDb,
  opts: BoardRowsOptions = {}
): Promise<BoardData> {
  const excludeArchived = opts.archived === 'exclude'
  const taskRows = await db.all<Record<string, unknown>>(
    `SELECT t.*, el.external_url AS linear_url
      FROM tasks t
      LEFT JOIN external_links el ON el.task_id = t.id AND el.provider = 'linear'
      WHERE t.deleted_at IS NULL AND ${NOT_IN_TRANSIT}${excludeArchived ? ` AND ${LIVE}` : ''}
      ${TASK_ORDER_BY}`
  )

  // A project moving between hubs shows on one of them only.
  const projectRows = await db.all<Record<string, unknown>>(
    `SELECT * FROM projects p WHERE ${projectNotInTransitSql('p')} ORDER BY sort_order`
  )

  const tagRows = await db.all('SELECT * FROM tags ORDER BY sort_order, name')

  const taskTagRows = await db.all<{ task_id: string; tag_id: string }>(
    'SELECT task_id, tag_id FROM task_tags'
  )
  const taskTagMap: Record<string, string[]> = {}
  for (const row of taskTagRows) {
    if (!taskTagMap[row.task_id]) taskTagMap[row.task_id] = []
    taskTagMap[row.task_id].push(row.tag_id)
  }

  const blockedRows = await db.all<{ id: string }>(
    `SELECT DISTINCT blocks_task_id AS id FROM task_dependencies WHERE met_at IS NULL
      UNION
      SELECT id FROM tasks WHERE is_blocked = 1 AND deleted_at IS NULL
      UNION
      SELECT task_id AS id FROM task_remote_blockers WHERE role = 'blocked_by'`
  )

  // As getAllTasksOp. No paths (§9 Phase 7d: a client reads them from the computer)
  // and no conversation ids:
  // the session ledger is on the agents' computers (robustness plan §9), which
  // resolve every resume at spawn.
  const tasks = shapeRows(parseTasks(taskRows), opts)
  if (excludeArchived) {
    // Only the rows sent: an archived task's tags come with its own row.
    const sent = new Set(tasks.map((t) => t.id))
    for (const id of Object.keys(taskTagMap)) if (!sent.has(id)) delete taskTagMap[id]
  }

  return {
    ...(excludeArchived ? { archivedExcluded: true as const } : {}),
    tasks,
    projects: await attachPlacements(
      db,
      projectRows.map((row) => parseProject(row)!)
    ),
    tags: tagRows,
    taskTags: taskTagMap,
    blockedTaskIds: blockedRows.map((r) => r.id)
  }
}

/** The board rows of specific tasks — `loadBoardRowsOp`'s answer. */
export interface BoardRows {
  /** Current rows of the requested tasks that are still on the board. A
   *  requested id absent here was deleted (or never existed). */
  tasks: Task[]
  /** Tag ids per requested task; a requested task without tags is absent. */
  taskTags: Record<string, string[]>
  /** The requested tasks that are blocked (same rule as the board). */
  blockedTaskIds: string[]
  /** Per returned task, the id of the row right after it in the board's order
   *  (`TASK_ORDER_BY`; null = last), so a created or moved row can be patched in
   *  where a full reload would put it. */
  nextTaskIds: Record<string, string | null>
}

/**
 * Just the given tasks' slice of `loadBoardDataOp` — same row SQL, same
 * hydration, same blocked rule — so the renderer can patch a few changed rows
 * into its board instead of reloading every task (multi-MB) on each
 * `tasks-changed` that names its rows.
 */
export async function loadBoardRowsOp(
  db: SlayzoneDb,
  ids: readonly string[],
  opts: BoardRowsOptions = {}
): Promise<BoardRows> {
  const unique = [...new Set(ids)]
  if (unique.length === 0) return { tasks: [], taskTags: {}, blockedTaskIds: [], nextTaskIds: {} }
  const ph = unique.map(() => '?').join(',')
  const taskRows = await db.all<Record<string, unknown>>(
    `SELECT t.*, el.external_url AS linear_url
      FROM tasks t
      LEFT JOIN external_links el ON el.task_id = t.id AND el.provider = 'linear'
      WHERE t.deleted_at IS NULL AND ${NOT_IN_TRANSIT} AND t.id IN (${ph})
      ${TASK_ORDER_BY}`,
    unique
  )
  const taskTagRows = await db.all<{ task_id: string; tag_id: string }>(
    `SELECT task_id, tag_id FROM task_tags WHERE task_id IN (${ph})`,
    unique
  )
  const taskTags: Record<string, string[]> = {}
  for (const row of taskTagRows) (taskTags[row.task_id] ??= []).push(row.tag_id)
  const blockedRows = await db.all<{ id: string }>(
    `SELECT DISTINCT blocks_task_id AS id FROM task_dependencies WHERE met_at IS NULL AND blocks_task_id IN (${ph})
      UNION
      SELECT id FROM tasks WHERE is_blocked = 1 AND deleted_at IS NULL AND id IN (${ph})
      UNION
      SELECT task_id AS id FROM task_remote_blockers WHERE role = 'blocked_by' AND task_id IN (${ph})`,
    [...unique, ...unique, ...unique]
  )
  // LEAD over the board's own ORDER BY, so the successor is exactly the row a
  // full load lists next — including the rowid tie-break SQL alone can see.
  const nextRows = await db.all<{ id: string; next_id: string | null }>(
    `SELECT id, next_id FROM (
       SELECT t.id, LEAD(t.id) OVER (${TASK_ORDER_BY}) AS next_id
       FROM tasks t WHERE t.deleted_at IS NULL AND ${NOT_IN_TRANSIT}${
         opts.archived === 'exclude' ? ` AND (${LIVE} OR t.id IN (${ph}))` : ''
       }
     ) WHERE id IN (${ph})`,
    opts.archived === 'exclude' ? [...unique, ...unique] : unique
  )
  const nextTaskIds: Record<string, string | null> = {}
  for (const row of nextRows) nextTaskIds[row.id] = row.next_id
  return {
    tasks: shapeRows(parseTasks(taskRows), opts),
    taskTags,
    blockedTaskIds: blockedRows.map((r) => r.id),
    nextTaskIds
  }
}

/**
 * A project's archived tasks, as a board slice (rows, their tags, which are blocked) —
 * what a board loaded with `archived: 'exclude'` leaves out, for the views that show
 * them (the board's "Show archived", a project's pull requests).
 */
export async function loadArchivedRowsOp(
  db: SlayzoneDb,
  projectId: string,
  opts: Pick<BoardRowsOptions, 'rows'> = {}
): Promise<Omit<BoardRows, 'nextTaskIds'>> {
  const ids = (
    await db.all<{ id: string }>(
      `SELECT t.id FROM tasks t
        WHERE t.project_id = ? AND t.archived_at IS NOT NULL AND t.deleted_at IS NULL AND ${NOT_IN_TRANSIT}`,
      [projectId]
    )
  ).map((r) => r.id)
  const { nextTaskIds: _next, ...rows } = await loadBoardRowsOp(db, ids, opts)
  return rows
}
