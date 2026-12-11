import { apiGet } from '../../api'
import { resolveId } from './_shared'

interface TaskDetail extends Record<string, unknown> {
  id: string
  title: string
  status: string
  priority: number
  project_name: string
  created_at: string
  description?: string | null
  due_date?: string | null
  /** The estimate as the project's scale shows it; null without one. */
  estimate_label?: string | null
  has_worktree?: boolean
  has_base_dir?: boolean
  is_blocked?: number | boolean
  blocked_comment?: string | null
  tags: string[]
  blockers: { id: string; title: string }[]
  blocking: { id: string; title: string }[]
}

/** The task's own folders, as its computer holds them (`GET /api/tasks/:id/paths`). */
interface TaskPaths {
  state: 'ok' | 'offline' | 'unanswered'
  worktree_path: string | null
  base_dir: string | null
}

export async function viewAction(
  idPrefix: string | undefined,
  opts: { json?: boolean } = {}
): Promise<void> {
  idPrefix = await resolveId(idPrefix)
  // GET /api/tasks/:id resolves the id prefix and returns the full task row plus
  // project_name, tag names, and dependency blockers/blocking (view.ts parity).
  const { data: t } = await apiGet<{ ok: true; data: TaskDetail }>(
    `/api/tasks/${encodeURIComponent(idPrefix)}`
  )
  // Its worktree / base dir live on its computer: asked only when one is set.
  const paths =
    t.has_worktree || t.has_base_dir
      ? (
          await apiGet<{ ok: true; data: TaskPaths }>(
            `/api/tasks/${encodeURIComponent(t.id)}/paths`
          )
        ).data
      : null
  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          ...t,
          worktree_path: paths?.worktree_path ?? null,
          base_dir: paths?.base_dir ?? null,
          ...(paths && paths.state !== 'ok' ? { paths_state: paths.state } : {})
        },
        null,
        2
      )
    )
    return
  }

  console.log(`ID:       ${t.id}`)
  console.log(`Title:    ${t.title}`)
  console.log(`Status:   ${t.status}`)
  console.log(`Priority: ${t.priority}`)
  console.log(`Project:  ${t.project_name}`)
  if (t.estimate_label) console.log(`Estimate: ${t.estimate_label}`)
  if (t.due_date) console.log(`Due:      ${t.due_date}`)
  const away =
    paths?.state === 'unanswered'
      ? '(its computer did not answer)'
      : '(on a computer that is not connected)'
  if (t.has_worktree) console.log(`Worktree: ${paths?.worktree_path ?? away}`)
  if (t.has_base_dir) console.log(`Base dir: ${paths?.base_dir ?? away}`)
  if (t.tags.length > 0) console.log(`Tags:     ${t.tags.join(', ')}`)
  if (t.is_blocked) {
    const comment = t.blocked_comment
    console.log(`Blocked:  yes${comment ? ` (${comment})` : ''}`)
  }
  if (t.blockers.length > 0)
    console.log(`Blockers: ${t.blockers.map((b) => `${b.id.slice(0, 8)} (${b.title})`).join(', ')}`)
  if (t.blocking.length > 0)
    console.log(`Blocking: ${t.blocking.map((b) => `${b.id.slice(0, 8)} (${b.title})`).join(', ')}`)
  console.log(`Created:  ${t.created_at}`)
  if (t.description) console.log(`\n${t.description}`)
}
