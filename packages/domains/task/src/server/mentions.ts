import type { SlayzoneDb } from '@slayzone/platform'
import { findRefs } from '@slayzone/refs'

/**
 * Backlinks: where other tasks mention this one (`task:1a2b3c4d`, a `slayzone://task/…`
 * link, its id). Read from what the hub holds: other tasks' descriptions and reports
 * (notes, asks, answers, done summaries). Chats and prompts live on their computer
 * (migration v207) and are not searched here.
 *
 * On demand, no index: a LIKE on the id's first 8 hex digits narrows the rows (any
 * reference to the task carries them), then the reference grammar confirms each one
 * names this task.
 */

export type MentionSource = 'description' | 'report'

export interface TaskMention {
  /** The task whose text mentions it. */
  taskId: string
  source: MentionSource
  /** The mentioning text, around the reference. */
  text: string
  at: string
}

const SNIPPET = 160
const LIMIT = 50

/** The id this text's references name, whole or as a unique-enough prefix (≥ 6 digits). */
export function mentionsTask(text: string, taskId: string): number {
  const id = taskId.toLowerCase()
  for (const m of findRefs(text)) {
    if (m.kind !== 'task') continue
    const ref = m.ref.toLowerCase()
    if (ref.replace(/-/g, '').length >= 6 && id.startsWith(ref)) return m.start
  }
  return -1
}

function snippet(text: string, at: number): string {
  const start = Math.max(0, at - SNIPPET / 2)
  const out = text
    .slice(start, start + SNIPPET)
    .replace(/\s+/g, ' ')
    .trim()
  return `${start > 0 ? '…' : ''}${out}${start + SNIPPET < text.length ? '…' : ''}`
}

export async function findTaskMentions(
  db: SlayzoneDb,
  taskId: string,
  /** The projects the caller may read; null: all. */
  projectIds: readonly string[] | null
): Promise<TaskMention[]> {
  const needle = `%${taskId.slice(0, 8)}%`
  const inProjects = projectIds
    ? `AND t.project_id IN (${projectIds.map(() => '?').join(',') || "''"})`
    : ''
  const scope = projectIds ?? []
  const rows = await db.all<{ taskId: string; source: MentionSource; text: string; at: string }>(
    `SELECT t.id AS taskId, 'description' AS source, t.description AS text, t.updated_at AS at
       FROM tasks t
      WHERE t.id != ? AND t.deleted_at IS NULL AND t.description LIKE ? ${inProjects}
     UNION ALL
     SELECT r.task_id, 'report', r.text, r.created_at
       FROM task_reports r JOIN tasks t ON t.id = r.task_id
      WHERE r.task_id != ? AND t.deleted_at IS NULL AND r.text LIKE ? ${inProjects}
     ORDER BY at DESC
     LIMIT ${LIMIT * 4}`,
    [taskId, needle, ...scope, taskId, needle, ...scope]
  )
  const out: TaskMention[] = []
  for (const row of rows) {
    const at = row.text ? mentionsTask(row.text, taskId) : -1
    if (at < 0) continue
    out.push({ ...row, text: snippet(row.text, at) })
    if (out.length >= LIMIT) break
  }
  return out
}
