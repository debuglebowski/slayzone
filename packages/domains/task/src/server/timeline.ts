import type { SlayzoneDb } from '@slayzone/platform'
import { isTerminalStatus, parseColumnsConfig } from '@slayzone/projects-contracts'
import type {
  ReportAuthor,
  TimelineMark,
  TimelineSpan,
  TimelineTask,
  TimelineWait
} from '@slayzone/task-contracts'
import { listAgentStates } from './agent-states'

/**
 * What the Timeline view panel reads (`timeline.lanes`): each live task with agent
 * activity since `since` — the spans of its agents' state history that overlap it, its
 * asks open at any point in it (from ask to answer), and its reports since then as
 * marks. One row per task: the caller's visibility is applied by the owner policy
 * (rows by `taskId`). The panel derives bars, marks and totals (`deriveTimeline`).
 */

/** The furthest back a read goes (history is kept 30 days). */
const MAX_BACK_MS = 31 * 86_400_000
/** Marks per read: the newest. */
const MARK_LIMIT = 5_000
/** A mark's text, as far as a tooltip shows it. */
const MARK_TEXT = 200

const LIVE_TASK = 't.deleted_at IS NULL AND t.archived_at IS NULL'

const clip = (s: string | null): string | null =>
  s && s.length > MARK_TEXT ? `${s.slice(0, MARK_TEXT - 1)}…` : s

const author = (type: string, id: string | null): ReportAuthor => ({
  type: (['agent', 'user', 'hook'].includes(type) ? type : 'agent') as ReportAuthor['type'],
  id
})

export async function readTimeline(
  db: SlayzoneDb,
  opts: { since: string; projectId?: string | null; now?: number }
): Promise<TimelineTask[]> {
  const now = opts.now ?? Date.now()
  const asked = Date.parse(opts.since)
  const since = new Date(
    Number.isFinite(asked) ? Math.max(asked, now - MAX_BACK_MS) : now - MAX_BACK_MS
  ).toISOString()
  const project = opts.projectId ? ' AND t.project_id = ?' : ''
  const withProject = (params: unknown[]): unknown[] =>
    opts.projectId ? [...params, opts.projectId] : params

  const spans = await listAgentStates(db, { since, projectId: opts.projectId })

  const marks = await db.all<{
    id: string
    task_id: string
    type: string
    text: string | null
    state: string | null
    author_type: string
    author_id: string | null
    created_at: string
  }>(
    `SELECT r.id, r.task_id, r.type, r.text, json_extract(r.payload, '$.state') AS state,
            r.author_type, r.author_id, r.created_at
       FROM task_reports r JOIN tasks t ON t.id = r.task_id
      WHERE r.created_at >= ? AND r.type IN ('note', 'ask', 'answer', 'todo')
        AND ${LIVE_TASK}${project}
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT ?`,
    [...withProject([since]), MARK_LIMIT]
  )

  // Asks open at some point since `since`: asked since, still open, or answered since.
  const waits = await db.all<{
    id: string
    task_id: string
    text: string | null
    created_at: string
    answered_at: string | null
  }>(
    `SELECT a.id, a.task_id, a.text, a.created_at, x.created_at AS answered_at
       FROM task_reports a JOIN tasks t ON t.id = a.task_id
       LEFT JOIN task_reports x ON x.ref_id = a.id AND x.type = 'answer'
      WHERE a.type = 'ask' AND ${LIVE_TASK}${project}
        AND (a.created_at >= ? OR x.id IS NULL OR x.created_at >= ?)
      ORDER BY a.created_at`,
    opts.projectId ? [opts.projectId, since, since] : [since, since]
  )

  const ids = [
    ...new Set([
      ...spans.map((s) => s.taskId),
      ...marks.map((m) => m.task_id),
      ...waits.map((w) => w.task_id)
    ])
  ]
  if (ids.length === 0) return []
  const tasks = await db.all<{
    id: string
    title: string
    project_id: string
    status: string
    project_name: string | null
    project_color: string | null
    columns_config: string | null
  }>(
    `SELECT t.id, t.title, t.project_id, t.status, p.name AS project_name,
            p.color AS project_color, p.columns_config
       FROM tasks t LEFT JOIN projects p ON p.id = t.project_id
      WHERE t.id IN (${ids.map(() => '?').join(', ')})`,
    ids
  )

  const byTask = new Map<string, TimelineTask>()
  for (const t of tasks)
    byTask.set(t.id, {
      taskId: t.id,
      title: t.title,
      projectId: t.project_id,
      projectName: t.project_name,
      projectColor: t.project_color,
      done: isTerminalStatus(t.status, parseColumnsConfig(t.columns_config)),
      spans: [],
      waits: [],
      marks: []
    })
  for (const s of spans) {
    const span: TimelineSpan = {
      tabId: s.tabId,
      state: s.state,
      startedAt: s.startedAt,
      endedAt: s.endedAt
    }
    byTask.get(s.taskId)?.spans.push(span)
  }
  for (const w of waits) {
    const wait: TimelineWait = {
      askId: w.id,
      question: clip(w.text) ?? '',
      askedAt: w.created_at,
      answeredAt: w.answered_at
    }
    byTask.get(w.task_id)?.waits.push(wait)
  }
  for (const m of [...marks].reverse()) {
    const mark: TimelineMark = {
      id: m.id,
      type: m.type,
      text: clip(m.text),
      state: typeof m.state === 'string' ? m.state : null,
      author: author(m.author_type, m.author_id),
      createdAt: m.created_at
    }
    byTask.get(m.task_id)?.marks.push(mark)
  }
  return [...byTask.values()]
}
