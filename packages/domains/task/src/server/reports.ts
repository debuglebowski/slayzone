import type { SlayzoneDb } from '@slayzone/platform'
import {
  checkReportInput,
  deriveReports,
  isStatusReportType,
  STATUS_REPORT_TYPES,
  reportPayload,
  type DerivedReports,
  type ReportAuthor,
  type ReportInput,
  type TaskReport,
  type TaskReportDigest
} from '@slayzone/task-contracts'

/**
 * Store and read agent reports (`task_reports`, migration v232). Writers: `slay report
 * note` (REST), the app (tRPC `reports.add`), and an agent's hooks relayed by its
 * computer (`reply`, `todo`). Who may write what is in `@slayzone/task-contracts`
 * (`checkReportInput`). Rows older releases stored (asks, done, blocked) are read as-is.
 */

interface ReportRow {
  id: string
  task_id: string
  type: string
  text: string | null
  ref_id: string | null
  item: string | null
  payload: string | null
  author_type: string
  author_id: string | null
  created_at: string
}

export class ReportError extends Error {
  constructor(
    readonly status: 400 | 404,
    message: string
  ) {
    super(message)
    this.name = 'ReportError'
  }
}

function toReport(r: ReportRow): TaskReport {
  let payload: Record<string, unknown> | null = null
  if (r.payload) {
    try {
      payload = JSON.parse(r.payload) as Record<string, unknown>
    } catch {
      payload = null
    }
  }
  return {
    id: r.id,
    taskId: r.task_id,
    type: r.type,
    text: r.text,
    ref: r.ref_id,
    item: r.item,
    payload,
    author: {
      type: (['agent', 'user', 'hook'].includes(r.author_type)
        ? r.author_type
        : 'agent') as ReportAuthor['type'],
      id: r.author_id
    },
    createdAt: r.created_at
  }
}

const COLS = 'id, task_id, type, text, ref_id, item, payload, author_type, author_id, created_at'

export async function listReports(
  db: SlayzoneDb,
  taskId: string,
  opts: { type?: string; since?: string } = {}
): Promise<TaskReport[]> {
  const where = ['task_id = ?']
  const params: unknown[] = [taskId]
  if (opts.type) {
    where.push('type = ?')
    params.push(opts.type)
  }
  if (opts.since) {
    where.push('created_at > ?')
    params.push(opts.since)
  }
  const rows = await db.all<ReportRow>(
    `SELECT ${COLS} FROM task_reports WHERE ${where.join(' AND ')} ORDER BY created_at, id`,
    params
  )
  return rows.map(toReport)
}

export async function getReport(db: SlayzoneDb, id: string): Promise<TaskReport | null> {
  const row = await db.get<ReportRow>(`SELECT ${COLS} FROM task_reports WHERE id = ?`, [id])
  return row ? toReport(row) : null
}

/** A task's reports and what they imply. */
export async function readTaskReports(
  db: SlayzoneDb,
  taskId: string
): Promise<{ reports: TaskReport[] } & DerivedReports> {
  const reports = await listReports(db, taskId)
  return { reports, ...deriveReports(reports) }
}

/**
 * Store one report. Throws {@link ReportError} (400) for a report that breaks a rule: a
 * type its author may not write (a removed one names its replacement), or a missing field.
 */
export async function addReport(
  db: SlayzoneDb,
  taskId: string,
  input: ReportInput,
  author: ReportAuthor
): Promise<TaskReport> {
  const bad = checkReportInput(input, author.type)
  if (bad) throw new ReportError(400, bad)
  const id = crypto.randomUUID()
  const payload = reportPayload(input)
  await db.run(
    `INSERT INTO task_reports (id, task_id, type, text, ref_id, item, payload, author_type, author_id)
     VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
    [
      id,
      taskId,
      input.type,
      input.text ?? null,
      input.type === 'todo' ? (input.item ?? null) : null,
      payload ? JSON.stringify(payload) : null,
      author.type,
      author.id
    ]
  )
  return (await getReport(db, id))!
}

/** What a cross-task list shows of each report's task. */
export interface TaskRef {
  taskTitle: string
  projectId: string
  /** The task's orchestrator (`task_controls`), if any. */
  controllerId: string | null
  controllerTitle: string | null
}

async function taskRefs(
  db: SlayzoneDb,
  ids: string[],
  opts: { liveOnly?: boolean } = {}
): Promise<Map<string, TaskRef>> {
  if (ids.length === 0) return new Map()
  const rows = await db.all<{
    id: string
    title: string
    project_id: string
    controller_id: string | null
    controller_title: string | null
  }>(
    `SELECT t.id, t.title, t.project_id, c.controller_id, o.title AS controller_title
       FROM tasks t
       LEFT JOIN task_controls c ON c.task_id = t.id
       LEFT JOIN tasks o ON o.id = c.controller_id AND o.deleted_at IS NULL
      WHERE t.id IN (${ids.map(() => '?').join(', ')})${opts.liveOnly ? ` AND ${LIVE_TASK}` : ''}`,
    ids
  )
  return new Map(
    rows.map((r) => [
      r.id,
      {
        taskTitle: r.title,
        projectId: r.project_id,
        controllerId: r.controller_title === null ? null : r.controller_id,
        controllerTitle: r.controller_title
      }
    ])
  )
}

/** Tasks a cross-task list reads: not deleted, not archived. */
const LIVE_TASK = 't.deleted_at IS NULL AND t.archived_at IS NULL'

/**
 * What a board's cards show of each live task's reports (the view's Tasks panel): its
 * headline (its newest note or reply, or a legacy done / blocked) and its todos done of
 * total, the last stated state of each todo winning as in `deriveReports`. One row per
 * task with either; two grouped queries for every task at once, never one per task.
 */
export async function listReportDigests(db: SlayzoneDb): Promise<TaskReportDigest[]> {
  const live = `JOIN tasks t ON t.id = r.task_id AND ${LIVE_TASK}`
  const [notes, todos] = await Promise.all([
    db.all<{ task_id: string; type: string; text: string | null; created_at: string }>(
      `SELECT task_id, type, text, created_at FROM (
         SELECT r.task_id, r.type, r.text, r.created_at,
                ROW_NUMBER() OVER (PARTITION BY r.task_id ORDER BY r.created_at DESC, r.rowid DESC) AS n
           FROM task_reports r ${live}
          WHERE r.type IN (${STATUS_REPORT_TYPES.map(() => '?').join(', ')})
       ) WHERE n = 1`,
      [...STATUS_REPORT_TYPES]
    ),
    // A todo is keyed like deriveReports keys it (item, else text, else the report id);
    // its state is the newest stated one, 'open' when none was ever stated.
    db.all<{ task_id: string; done: number; total: number }>(
      `WITH todo AS (
         SELECT r.task_id, COALESCE(r.item, r.text, r.id) AS item, r.created_at, r.id,
                CASE WHEN json_extract(r.payload, '$.state') IN ('open', 'doing', 'done')
                     THEN json_extract(r.payload, '$.state') END AS state
           FROM task_reports r ${live}
          WHERE r.type = 'todo'
       ), stated AS (
         SELECT task_id, item, state,
                ROW_NUMBER() OVER (PARTITION BY task_id, item ORDER BY created_at DESC, id DESC) AS n
           FROM todo WHERE state IS NOT NULL
       ), items AS (SELECT DISTINCT task_id, item FROM todo)
       SELECT i.task_id, COUNT(*) AS total,
              SUM(CASE WHEN s.state = 'done' THEN 1 ELSE 0 END) AS done
         FROM items i LEFT JOIN stated s ON s.task_id = i.task_id AND s.item = i.item AND s.n = 1
        GROUP BY i.task_id`
    )
  ])
  const byTask = new Map<string, TaskReportDigest>()
  const of = (taskId: string): TaskReportDigest => {
    let d = byTask.get(taskId)
    if (!d) {
      d = {
        taskId,
        note: null,
        noteAt: null,
        noteType: null,
        todosDone: 0,
        todosTotal: 0
      }
      byTask.set(taskId, d)
    }
    return d
  }
  for (const n of notes)
    Object.assign(of(n.task_id), {
      note: n.text,
      noteAt: n.created_at,
      noteType: isStatusReportType(n.type) ? n.type : null
    })
  for (const t of todos)
    Object.assign(of(t.task_id), { todosDone: Number(t.done), todosTotal: Number(t.total) })
  return [...byTask.values()]
}

/** The newest reports across every live task (the Activity view), newest first. */
export async function listRecentReports(
  db: SlayzoneDb,
  opts: {
    limit?: number
    before?: string
    /** Only these projects' tasks (the caller's, on a hub with login); unset = every one. */
    projectIds?: readonly string[] | null
  } = {}
): Promise<(TaskReport & TaskRef)[]> {
  const limit = Math.min(Math.max(opts.limit ?? 200, 1), 500)
  const params: unknown[] = []
  let where = LIVE_TASK
  if (opts.projectIds) {
    where += ' AND t.project_id IN (SELECT value FROM json_each(?))'
    params.push(JSON.stringify(opts.projectIds))
  }
  if (opts.before) {
    where += ' AND r.created_at < ?'
    params.push(opts.before)
  }
  const rows = await db.all<ReportRow>(
    `SELECT ${COLS.split(', ')
      .map((c) => `r.${c}`)
      .join(', ')}
       FROM task_reports r JOIN tasks t ON t.id = r.task_id
      WHERE ${where}
      ORDER BY r.created_at DESC, r.rowid DESC
      LIMIT ?`,
    [...params, limit]
  )
  const tasks = await taskRefs(db, [...new Set(rows.map((r) => r.task_id))])
  return rows.map((r) => ({
    ...toReport(r),
    ...(tasks.get(r.task_id) ?? {
      taskTitle: '',
      projectId: '',
      controllerId: null,
      controllerTitle: null
    })
  }))
}

/** A page of the newest reports across tasks, and where the next delta starts. */
export interface RecentReportsPage {
  /** Newest first. With `full`, the newest page whole; else only the reports newer
   *  than `after`. */
  reports: (TaskReport & TaskRef)[]
  /** True: `reports` is the newest page whole (no `after`, or more came after it than
   *  a page holds) — replace what is held. False: add `reports` to it. */
  full: boolean
  /** Where the next delta starts (pass as `after`). */
  cursor: number
  /** The asked tasks' current refs (`refsFor`); null: deleted, archived or unknown —
   *  their reports leave the list. */
  refs: Record<string, TaskRef | null>
}

/**
 * The newest reports across tasks as a delta (`reports.recentSince`): without `after`
 * the newest page, with it only the reports stored since (their rowid is past it;
 * reports are only ever inserted), and the current refs of `refsFor` — a held report
 * whose task was renamed, re-controlled, archived or deleted. A client keeps the list
 * fresh with a few rows per change instead of re-reading the whole page (200 rows).
 */
export async function listRecentReportsSince(
  db: SlayzoneDb,
  opts: {
    limit?: number
    after?: number
    refsFor?: readonly string[]
    /** Only these projects' tasks (the caller's, on a hub with login); unset = every one. */
    projectIds?: readonly string[] | null
  } = {}
): Promise<RecentReportsPage> {
  const limit = Math.min(Math.max(opts.limit ?? 200, 1), 500)
  const top = await db.get<{ cursor: number | null }>(
    'SELECT MAX(rowid) AS cursor FROM task_reports'
  )
  const cursor = top?.cursor ?? 0
  const refsFor = [...new Set(opts.refsFor ?? [])]
  const found = await taskRefs(db, refsFor, { liveOnly: true })
  const refs: Record<string, TaskRef | null> = {}
  for (const id of refsFor) refs[id] = found.get(id) ?? null
  const params: unknown[] = []
  let where = `${LIVE_TASK} AND r.rowid <= ?`
  params.push(cursor)
  if (opts.projectIds) {
    where += ' AND t.project_id IN (SELECT value FROM json_each(?))'
    params.push(JSON.stringify(opts.projectIds))
  }
  const after = opts.after
  if (after !== undefined) {
    where += ' AND r.rowid > ?'
    params.push(after)
  }
  // One past the page: more new reports than a page holds answer the newest page whole.
  const rows = await db.all<ReportRow>(
    `SELECT ${COLS.split(', ')
      .map((c) => `r.${c}`)
      .join(', ')}
       FROM task_reports r JOIN tasks t ON t.id = r.task_id
      WHERE ${where}
      ORDER BY r.created_at DESC, r.rowid DESC
      LIMIT ?`,
    [...params, limit + 1]
  )
  const full = after === undefined || rows.length > limit
  const page = full && after !== undefined ? await listRecentReports(db, opts) : null
  const kept = page ?? rows.slice(0, limit)
  if (page) return { reports: page, full: true, cursor, refs }
  const tasks = await taskRefs(db, [...new Set(kept.map((r) => (r as ReportRow).task_id))])
  return {
    reports: (kept as ReportRow[]).map((r) => ({
      ...toReport(r),
      ...(tasks.get(r.task_id) ?? NO_REF)
    })),
    full,
    cursor,
    refs
  }
}

const NO_REF: TaskRef = { taskTitle: '', projectId: '', controllerId: null, controllerTitle: null }
