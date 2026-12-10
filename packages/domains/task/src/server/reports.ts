import type { SlayzoneDb } from '@slayzone/platform'
import {
  answerMessage,
  checkReportInput,
  deriveReports,
  isStatusReportType,
  STATUS_REPORT_TYPES,
  type DerivedAsk,
  reportPayload,
  TURN_CLOSING_REPORT_TYPES,
  type DerivedReports,
  type ReportAuthor,
  type ReportInput,
  type TaskReport,
  type TaskReportDigest
} from '@slayzone/task-contracts'

/**
 * Store and read agent reports (`task_reports`, migration v232). Writers: `slay report`
 * (REST), the app (tRPC `reports.*`), and hooks on the computer. The rules a report must
 * follow are in `@slayzone/task-contracts` (`checkReportInput`); here are the ones that
 * need the database: an answer/forward names an ask of the same task, and the first
 * answer wins.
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
    readonly status: 400 | 404 | 409,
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
 * Whether the task's agent closed its turn: an agent-authored report of a
 * {@link TURN_CLOSING_REPORT_TYPES} type created at or after `since` (ISO, this
 * database's clock). Hook-derived reports (the agent's own tool prompts) and the
 * user's do not count — the Stop gate asks for the agent's own `slay report`.
 */
export async function hasTurnClosingReportSince(
  db: SlayzoneDb,
  taskId: string,
  since: string
): Promise<boolean> {
  const row = await db.get<{ id: string }>(
    `SELECT id FROM task_reports
      WHERE task_id = ? AND author_type = 'agent' AND created_at >= ?
        AND type IN (${TURN_CLOSING_REPORT_TYPES.map(() => '?').join(', ')})
      LIMIT 1`,
    [taskId, since, ...TURN_CLOSING_REPORT_TYPES]
  )
  return row !== undefined && row !== null
}

/**
 * When the task's agent last reported (any type, agent-authored), as the ISO
 * `created_at` on this database's clock, or null when it never has. The mid-turn
 * report nudge counts quiet time from it.
 */
export async function latestAgentReportAt(db: SlayzoneDb, taskId: string): Promise<string | null> {
  const row = await db.get<{ at: string | null }>(
    `SELECT MAX(created_at) AS at FROM task_reports WHERE task_id = ? AND author_type = 'agent'`,
    [taskId]
  )
  return row?.at ?? null
}

/** The ask a hook created for one question of a tool call (`payload.hookKey`), if any. */
export async function askIdByHookKey(
  db: SlayzoneDb,
  taskId: string,
  hookKey: string
): Promise<string | null> {
  const row = await db.get<{ id: string }>(
    `SELECT id FROM task_reports
      WHERE task_id = ? AND type = 'ask' AND json_extract(payload, '$.hookKey') = ?
      ORDER BY created_at DESC LIMIT 1`,
    [taskId, hookKey]
  )
  return row?.id ?? null
}

/**
 * Close what a hook asked in an agent's session once that agent is gone (its tab's
 * agent exited): nothing can answer it there any more. Each open hook ask of the tab
 * asked before `at` gets an answer by `hook`. An ask that names no tab (from an older
 * computer) goes with the task's main tab. Returns how many it closed.
 */
export async function closeHookAsksOfTab(
  db: SlayzoneDb,
  taskId: string,
  tabId: string,
  at: string,
  text = 'Agent stopped'
): Promise<number> {
  const open = await db.all<{ id: string }>(
    `SELECT a.id FROM task_reports a
      WHERE a.task_id = ? AND a.type = 'ask' AND a.created_at <= ?
        AND json_extract(a.payload, '$.source') = 'hook'
        AND (json_extract(a.payload, '$.tabId') = ?
             OR (json_extract(a.payload, '$.tabId') IS NULL AND a.task_id = ?))
        AND NOT EXISTS (SELECT 1 FROM task_reports x WHERE x.ref_id = a.id AND x.type = 'answer')`,
    [taskId, at, tabId, tabId]
  )
  let closed = 0
  for (const { id } of open) {
    try {
      await addReport(
        db,
        taskId,
        { type: 'answer', ref: id, text, payload: { source: 'hook' } },
        { type: 'hook', id: null }
      )
      closed++
    } catch (err) {
      // Answered meanwhile: nothing left to close.
      if (!(err instanceof ReportError)) throw err
    }
  }
  return closed
}

/** Resolve an ask id or a unique prefix of one, within a task. */
async function resolveAsk(db: SlayzoneDb, taskId: string, ref: string): Promise<TaskReport> {
  const rows = await db.all<ReportRow>(
    `SELECT ${COLS} FROM task_reports WHERE task_id = ? AND type = 'ask' AND id LIKE ? LIMIT 2`,
    [taskId, `${ref.replace(/[%_]/g, '')}%`]
  )
  if (rows.length === 0) throw new ReportError(404, `No ask ${ref} on this task`)
  if (rows.length > 1) throw new ReportError(400, `Ask id ${ref} is ambiguous; give more of it`)
  return toReport(rows[0])
}

export interface AddedReport {
  report: TaskReport
  /** For an answer: the ask it answered (deliver `answerMessage` to the asking agent). */
  answered?: { ask: TaskReport; message: string }
}

/**
 * Store one report. Throws {@link ReportError} for a report that breaks a rule: a
 * missing field, an answer/forward naming no ask of this task, or a second answer.
 */
export async function addReport(
  db: SlayzoneDb,
  taskId: string,
  input: ReportInput,
  author: ReportAuthor
): Promise<AddedReport> {
  const bad = checkReportInput(input)
  if (bad) throw new ReportError(400, bad)
  let ref: string | null = null
  let ask: TaskReport | null = null
  if (input.type === 'answer' || input.type === 'forward' || input.type === 'handoff') {
    ask = await resolveAsk(db, taskId, input.ref!)
    ref = ask.id
    const answered = await db.get<{ id: string }>(
      `SELECT id FROM task_reports WHERE ref_id = ? AND type = 'answer'`,
      [ask.id]
    )
    if (answered) throw new ReportError(409, 'This ask is already answered')
  }
  const id = crypto.randomUUID()
  const payload = reportPayload(input)
  try {
    await db.run(
      `INSERT INTO task_reports (id, task_id, type, text, ref_id, item, payload, author_type, author_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        taskId,
        input.type,
        input.text ?? null,
        ref,
        input.type === 'todo' ? (input.item ?? null) : null,
        payload ? JSON.stringify(payload) : null,
        author.type,
        author.id
      ]
    )
  } catch (err) {
    // Two answers racing: the unique index lets exactly one in.
    if (input.type === 'answer' && /UNIQUE/i.test(String(err)))
      throw new ReportError(409, 'This ask is already answered')
    throw err
  }
  const report = (await getReport(db, id))!
  if (input.type === 'answer' && ask)
    return {
      report,
      answered: {
        ask,
        message: answerMessage({ id: ask.id, question: ask.text ?? '' }, input.text!)
      }
    }
  return { report }
}

/** What a cross-task list shows of each report's task. */
export interface TaskRef {
  taskTitle: string
  projectId: string
  /** The task's orchestrator (`task_controls`), if any. */
  controllerId: string | null
  controllerTitle: string | null
}

async function taskRefs(db: SlayzoneDb, ids: string[]): Promise<Map<string, TaskRef>> {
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
      WHERE t.id IN (${ids.map(() => '?').join(', ')})`,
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
 * The live tasks with an open ask (no answer yet) — a blocker of the agent group
 * (`taskAgentGroup`): the same rule as the board's digest (`listReportDigests`).
 * `taskIds`: only these (none given: every live task).
 */
export async function listOpenAskTaskIds(
  db: SlayzoneDb,
  taskIds?: readonly string[]
): Promise<Set<string>> {
  if (taskIds && taskIds.length === 0) return new Set()
  const only = taskIds ? `AND r.task_id IN (${taskIds.map(() => '?').join(', ')})` : ''
  const rows = await db.all<{ task_id: string }>(
    `SELECT DISTINCT r.task_id FROM task_reports r JOIN tasks t ON t.id = r.task_id AND ${LIVE_TASK}
      WHERE r.type = 'ask' ${only}
        AND NOT EXISTS (SELECT 1 FROM task_reports a WHERE a.ref_id = r.id AND a.type = 'answer')`,
    taskIds ? [...taskIds] : []
  )
  return new Set(rows.map((r) => r.task_id))
}

/**
 * Asks across every live task, for the Inbox: `open` (no answer yet, oldest first: the
 * agent that has waited longest comes first) or `answered` (newest answer first). The
 * caller's visibility is applied by the owner policy (rows by `taskId`).
 */
export async function listAsks(
  db: SlayzoneDb,
  opts: { state: 'open' | 'answered'; limit?: number }
): Promise<(DerivedAsk & TaskRef & { handedToTitle?: string | null })[]> {
  const limit = Math.min(Math.max(opts.limit ?? 200, 1), 500)
  const answered = `EXISTS (SELECT 1 FROM task_reports a WHERE a.ref_id = r.id AND a.type = 'answer')`
  const asks = await db.all<ReportRow>(
    `SELECT ${COLS.split(', ')
      .map((c) => `r.${c}`)
      .join(', ')}
       FROM task_reports r JOIN tasks t ON t.id = r.task_id
      WHERE r.type = 'ask' AND ${LIVE_TASK} AND ${opts.state === 'open' ? 'NOT ' : ''}${answered}
      ORDER BY r.created_at ${opts.state === 'open' ? 'ASC' : 'DESC'}
      LIMIT ?`,
    [limit]
  )
  if (asks.length === 0) return []
  const ids = asks.map((a) => a.id)
  const related = await db.all<ReportRow>(
    `SELECT ${COLS} FROM task_reports
      WHERE ref_id IN (${ids.map(() => '?').join(', ')}) AND type IN ('answer', 'forward', 'handoff')`,
    ids
  )
  const tasks = await taskRefs(db, [...new Set(asks.map((a) => a.task_id))])
  const derived = deriveReports([...asks, ...related].map(toReport)).asks.map((a) => ({
    ...a,
    ...(tasks.get(a.taskId) ?? {
      taskTitle: '',
      projectId: '',
      controllerId: null,
      controllerTitle: null
    })
  }))
  // Whom the user handed an ask to: shown as "with <task>".
  const handed = [...new Set(derived.flatMap((a) => (a.handedTo ? [a.handedTo] : [])))]
  const handedRefs = await taskRefs(db, handed)
  for (const a of derived as (DerivedAsk & TaskRef & { handedToTitle?: string | null })[])
    a.handedToTitle = a.handedTo ? (handedRefs.get(a.handedTo)?.taskTitle ?? null) : null
  const order = new Map(ids.map((id, i) => [id, i]))
  if (opts.state === 'answered')
    derived.sort((a, b) => (b.answer?.createdAt ?? '').localeCompare(a.answer?.createdAt ?? ''))
  else derived.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
  return derived
}

/**
 * What a board's cards show of each live task's reports (the view's Tasks panel): its
 * newest status report (note, done or blocked), how many asks wait for an answer, and its todos done of total, the
 * last stated state of each todo winning as in `deriveReports`. One row per task with
 * any of them; a few grouped queries for every task at once, never one per task.
 */
export async function listReportDigests(db: SlayzoneDb): Promise<TaskReportDigest[]> {
  const live = `JOIN tasks t ON t.id = r.task_id AND ${LIVE_TASK}`
  const [notes, asks, todos] = await Promise.all([
    db.all<{ task_id: string; type: string; text: string | null; created_at: string }>(
      `SELECT task_id, type, text, created_at FROM (
         SELECT r.task_id, r.type, r.text, r.created_at,
                ROW_NUMBER() OVER (PARTITION BY r.task_id ORDER BY r.created_at DESC, r.id DESC) AS n
           FROM task_reports r ${live}
          WHERE r.type IN (${STATUS_REPORT_TYPES.map(() => '?').join(', ')})
       ) WHERE n = 1`,
      [...STATUS_REPORT_TYPES]
    ),
    db.all<{ task_id: string; n: number }>(
      `SELECT r.task_id, COUNT(*) AS n
         FROM task_reports r ${live}
        WHERE r.type = 'ask'
          AND NOT EXISTS (SELECT 1 FROM task_reports a WHERE a.ref_id = r.id AND a.type = 'answer')
        GROUP BY r.task_id`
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
        openAsks: 0,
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
  for (const a of asks) of(a.task_id).openAsks = Number(a.n)
  for (const t of todos)
    Object.assign(of(t.task_id), { todosDone: Number(t.done), todosTotal: Number(t.total) })
  return [...byTask.values()]
}

/** The newest reports across every live task (the Activity view), newest first. */
export async function listRecentReports(
  db: SlayzoneDb,
  opts: { limit?: number; before?: string } = {}
): Promise<(TaskReport & TaskRef)[]> {
  const limit = Math.min(Math.max(opts.limit ?? 200, 1), 500)
  const rows = await db.all<ReportRow>(
    `SELECT ${COLS.split(', ')
      .map((c) => `r.${c}`)
      .join(', ')}
       FROM task_reports r JOIN tasks t ON t.id = r.task_id
      WHERE ${LIVE_TASK}${opts.before ? ' AND r.created_at < ?' : ''}
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT ?`,
    opts.before ? [opts.before, limit] : [limit]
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
