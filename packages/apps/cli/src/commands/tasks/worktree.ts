import { apiPost } from '../../api'
import { resolveId } from './_shared'

export interface WorktreeOpts {
  branch?: string
  existing?: string
  json?: boolean
}

interface WorktreeResult {
  taskId: string
  worktreePath: string
  branch: string
  existingBranch: boolean
  parentBranch: string | null
  recovered: boolean
}

/**
 * `slay tasks worktree [id]` — create a worktree for the task and link it, the way
 * the git panel's "Branch to worktree" does. The hub runs it (POST
 * /api/tasks/:id/worktree) on the task's computer, so it lands in the configured
 * worktree folder with the project's copy policy and setup script.
 */
export async function worktreeAction(
  idPrefix: string | undefined,
  opts: WorktreeOpts
): Promise<void> {
  if (opts.branch !== undefined && opts.existing !== undefined) {
    console.error('Use --branch (new branch) or --existing (existing branch), not both.')
    process.exit(1)
  }
  idPrefix = await resolveId(idPrefix)
  const body: Record<string, unknown> = {}
  if (opts.branch !== undefined) body.branch = opts.branch
  if (opts.existing !== undefined) body.existingBranch = opts.existing

  const { data } = await apiPost<{ ok: true; data: WorktreeResult }>(
    `/api/tasks/${encodeURIComponent(idPrefix)}/worktree`,
    body
  )
  if (opts.json) {
    console.log(JSON.stringify(data, null, 2))
    return
  }
  const how = data.existingBranch ? 'existing branch' : 'new branch'
  console.log(`Worktree linked: ${data.taskId.slice(0, 8)}  ${data.worktreePath}`)
  console.log(`  ${how} ${data.branch}${data.parentBranch ? ` (parent ${data.parentBranch})` : ''}`)
  if (data.recovered)
    console.log('  git reported an error, but the folder exists, so it was linked anyway')
}
