import { apiPost, apiPut } from '../../api'
import { resolveId } from './_shared'

export interface SubtaskAddOpts {
  parent?: string
  description?: string
  status?: string
  priority?: string
  /** A hub user: `me`, an email or a user id (the hub resolves it). */
  assignee?: string
  externalId?: string
  externalProvider?: string
  /** false (`--no-control`): do not link the subtask to the agent creating it. */
  control?: boolean
}

export async function subtaskAddAction(title: string, opts: SubtaskAddOpts): Promise<void> {
  const parentId = await resolveId(opts.parent)

  // Client-side priority guard (CLI parity: fail fast with the same message the
  // route would return, but before the network round-trip).
  const priority = parseInt(opts.priority ?? '3', 10)
  if (isNaN(priority) || priority < 1 || priority > 5) {
    console.error('Priority must be 1-5.')
    process.exit(1)
  }

  // POST /api/tasks/:id/subtasks owns parent id-prefix resolution, status-alias
  // resolution against the parent's columns, agent + provider-config
  // snapshotting, and external-id dedupe (returns the existing row with
  // `existing: true` instead of inserting).
  const { data, existing } = await apiPost<{
    ok: true
    data: { id: string; title: string; status: string }
    existing?: boolean
  }>(`/api/tasks/${encodeURIComponent(parentId)}/subtasks`, {
    title,
    description: opts.description,
    status: opts.status,
    priority,
    assigneeUser: opts.assignee,
    externalId: opts.externalId,
    externalProvider: opts.externalProvider
  })

  if (existing) {
    console.log(`Exists: ${data.id.slice(0, 8)}  ${data.title}  [${data.status}]`)
    return
  }
  console.log(`Created subtask: ${data.id.slice(0, 8)}  ${title}`)
  // An agent splitting its own task orchestrates the parts: it controls them
  // (docs/plans/spaces-and-views.md, phase 4). A human shell, or --no-control: no link.
  const own = process.env.SLAYZONE_TASK_ID
  if (opts.control !== false && process.env.SLAYZONE_AGENT_ID && own && own.startsWith(parentId))
    await apiPut(`/api/tasks/${encodeURIComponent(data.id)}/controller`, { controllerId: own })
}
