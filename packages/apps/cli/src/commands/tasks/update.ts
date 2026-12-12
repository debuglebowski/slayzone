import path from 'path'
import { existsSync } from 'fs'
import { apiGet, apiPatch, apiPut } from '../../api'
import { findSourceRepo, getCurrentBranch, isGitRepo } from '../../git'
import { resolveId } from './_shared'

export interface UpdateOpts {
  project?: string
  title?: string
  description?: string
  appendDescription?: string
  status?: string
  priority?: string
  /**
   * The whole task's size on the project's scale (the hub checks it); false
   * (`--no-task-size-estimate`) clears.
   */
  taskSizeEstimate?: string | false
  /** Like `taskSizeEstimate`, set as the task's agent: dropped while a person's is set. */
  agentTaskSizeEstimate?: string
  /** Share of the whole task done, 0-100. */
  taskProgress?: string
  /** Until the current turn ends (`20`, `20m`, `1.5h`); false clears it. */
  currentTurnTimeEstimate?: string | false
  /** How long the next turn takes once answered (`45`, `90m`, `1.5h`); false clears it. */
  nextTurnTimeEstimate?: string | false
  /** Old name of `taskSizeEstimate` (`--estimate`, `--no-estimate`). */
  estimate?: string | false
  /** Old name of `agentTaskSizeEstimate` (`--agent-estimate`). */
  agentEstimate?: string
  /** Old name of `nextTurnTimeEstimate` (`--next-run`, `--no-next-run`). */
  nextRun?: string | false
  due?: string | false
  parent?: string | false
  /** A hub user (`me`, an email or a user id); false (`--no-assignee`) unassigns. */
  assignee?: string | false
  permanent?: boolean
  agent?: string
  /** false (`--no-worktree-path`) unlinks it; the folder is never touched. */
  worktreePath?: string | false
  /** The task's pull request URL; false (`--no-pr`) unlinks it. */
  pr?: string | false
  /** The issue the task works on; false (`--no-issue`) unlinks it. */
  issue?: string | false
  /** With a terminal --status: complete even while an agent is mid-reply. */
  force?: boolean
  /** The task's orchestrator (id or prefix); false (`--no-controlled-by`) clears it. */
  controlledBy?: string | false
  /**
   * true (`--needs-attention`): unread and not acknowledged, so the task stands in
   * Needs you while its main agent is stopped. false (`--no-needs-attention`): the
   * app's Acknowledge — unread cleared, acknowledged (Idle).
   */
  needsAttention?: boolean
}

export async function updateAction(idPrefix: string | undefined, opts: UpdateOpts): Promise<void> {
  idPrefix = await resolveId(idPrefix)
  // Who controls the task is a link of its own (PUT /api/tasks/:id/controller).
  if (opts.controlledBy !== undefined) {
    const { controlledBy, ...rest } = opts
    const { data } = await apiPut<{ ok: true; data: { controllerId: string | null } }>(
      `/api/tasks/${encodeURIComponent(idPrefix)}/controller`,
      { controllerId: controlledBy === false ? null : controlledBy }
    )
    console.log(
      data.controllerId
        ? `Controlled by ${data.controllerId.slice(0, 8)}`
        : 'Controlled by nobody: its questions go to you'
    )
    if (Object.values(rest).every((v) => v === undefined)) return
    opts = rest
  }
  if (opts.description !== undefined && opts.appendDescription !== undefined) {
    console.error('Cannot use both --description and --append-description.')
    process.exit(1)
  }
  // The old flag names (`--estimate`, `--agent-estimate`, `--next-run`) still work.
  opts = {
    ...opts,
    taskSizeEstimate: opts.taskSizeEstimate ?? opts.estimate,
    agentTaskSizeEstimate: opts.agentTaskSizeEstimate ?? opts.agentEstimate,
    nextTurnTimeEstimate: opts.nextTurnTimeEstimate ?? opts.nextRun,
    estimate: undefined,
    agentEstimate: undefined,
    nextRun: undefined
  }
  if (opts.taskSizeEstimate !== undefined && opts.agentTaskSizeEstimate !== undefined) {
    console.error('Cannot use both --task-size-estimate and --agent-task-size-estimate.')
    process.exit(1)
  }
  const currentTurn = turnMinutesOpt(opts.currentTurnTimeEstimate, '--current-turn-time-estimate')
  const nextTurn = turnMinutesOpt(opts.nextTurnTimeEstimate, '--next-turn-time-estimate')
  let taskProgress: number | undefined
  if (opts.taskProgress !== undefined) {
    taskProgress = Number(opts.taskProgress)
    if (!Number.isInteger(taskProgress) || taskProgress < 0 || taskProgress > 100) {
      console.error('--task-progress must be an integer 0-100.')
      process.exit(1)
    }
  }
  if (
    opts.project === undefined &&
    opts.title === undefined &&
    opts.description === undefined &&
    opts.appendDescription === undefined &&
    opts.status === undefined &&
    opts.priority === undefined &&
    opts.taskSizeEstimate === undefined &&
    opts.agentTaskSizeEstimate === undefined &&
    opts.taskProgress === undefined &&
    opts.currentTurnTimeEstimate === undefined &&
    opts.nextTurnTimeEstimate === undefined &&
    opts.due === undefined &&
    opts.parent === undefined &&
    opts.assignee === undefined &&
    !opts.permanent &&
    opts.agent === undefined &&
    opts.worktreePath === undefined &&
    opts.pr === undefined &&
    opts.issue === undefined &&
    opts.needsAttention === undefined
  ) {
    console.error(
      'Provide at least one of --title, --description, --append-description, --status, --priority, --task-size-estimate, --no-task-size-estimate, --agent-task-size-estimate, --task-progress, --current-turn-time-estimate, --no-current-turn-time-estimate, --next-turn-time-estimate, --no-next-turn-time-estimate, --due, --no-due, --parent, --no-parent, --assignee, --no-assignee, --permanent, --agent, --worktree-path, --no-worktree-path, --pr, --no-pr, --issue, --no-issue, --needs-attention, --no-needs-attention'
    )
    process.exit(1)
  }

  if (opts.priority) {
    const p = parseInt(opts.priority, 10)
    if (isNaN(p) || p < 1 || p > 5) {
      console.error('Priority must be 1-5.')
      process.exit(1)
    }
  }

  // PATCH /api/tasks/:id owns id-prefix resolution for BOTH the task and
  // --parent (404 not-found / 400 ambiguous, same messages), status-alias
  // resolution against the task's project columns, --append-description's read of
  // the stored description, and reparent validation (via updateTaskOp). So the
  // prefix goes straight to the hub — no local DB read, which is what let a
  // remote hub work.
  const body: Record<string, unknown> = {}
  if (opts.project !== undefined) body.project = opts.project
  if (opts.title !== undefined) body.title = opts.title
  if (opts.description !== undefined) body.description = opts.description || null
  if (opts.appendDescription !== undefined) body.appendDescription = opts.appendDescription
  if (opts.status !== undefined) body.status = opts.status
  if (opts.force) body.force = true
  if (opts.priority) body.priority = parseInt(opts.priority, 10)
  if (typeof opts.taskSizeEstimate === 'string') body.taskSizeEstimate = opts.taskSizeEstimate
  else if (opts.taskSizeEstimate === false) body.taskSizeEstimate = null
  if (opts.agentTaskSizeEstimate !== undefined) {
    body.taskSizeEstimate = opts.agentTaskSizeEstimate
    body.taskSizeEstimateBy = 'agent'
  }
  if (taskProgress !== undefined) body.taskProgress = taskProgress
  if (currentTurn !== undefined) body.currentTurnTimeEstimateMinutes = currentTurn
  if (nextTurn !== undefined) body.nextTurnTimeEstimateMinutes = nextTurn
  if (typeof opts.due === 'string') body.dueDate = opts.due
  else if (opts.due === false) body.dueDate = null
  if (opts.parent === false) body.parentId = null
  else if (typeof opts.parent === 'string') body.parentId = opts.parent
  if (typeof opts.assignee === 'string') body.assigneeUser = opts.assignee
  else if (opts.assignee === false) body.assigneeUser = null
  if (opts.permanent) body.isTemporary = false
  // Both flags in one write, the same pair the app's Mark unread / Acknowledge set.
  if (opts.needsAttention !== undefined) {
    body.needsAttention = opts.needsAttention
    body.acknowledged = !opts.needsAttention
  }
  // An agent switch on the hub: stops the live agent, clears conversations (task.switchMode).
  if (opts.agent !== undefined) body.agentId = opts.agent

  const linkUrl = (value: string | false | undefined): string | null | undefined => {
    if (value === undefined || value === false) return value === false ? null : undefined
    const url = value.trim()
    if (!/^https?:\/\/\S+$/.test(url)) {
      console.error(`Not a URL: ${value}`)
      process.exit(1)
    }
    return url
  }
  const prUrl = linkUrl(opts.pr)
  if (prUrl !== undefined) body.prUrl = prUrl
  const issueUrl = linkUrl(opts.issue)
  if (issueUrl !== undefined) body.issueUrl = issueUrl

  if (opts.worktreePath === false) {
    // Unlink only: no git check, so a task whose worktree folder was deleted can be freed.
    body.worktreePath = null
    body.worktreeParentBranch = null
  } else if (opts.worktreePath !== undefined) {
    // Worktree linking stays CLIENT-side: the git checks and the branch read are
    // filesystem-local to the machine that owns the worktree, which is this one —
    // not necessarily the hub's. Only the project PATH comes from the hub.
    const abs = path.resolve(opts.worktreePath)
    if (!existsSync(abs)) {
      console.error(`Worktree path does not exist: ${abs}`)
      process.exit(1)
    }
    if (!isGitRepo(abs)) {
      console.error(`Not a git worktree: ${abs}`)
      process.exit(1)
    }
    // GET /api/tasks/:id resolves the prefix (same 404/400) and carries
    // project_path, so the owning repo is derivable without a DB read.
    const { data: task } = await apiGet<{
      ok: true
      data: { id: string; project_path: string | null }
    }>(`/api/tasks/${encodeURIComponent(idPrefix)}`)
    const projectPath = task.project_path
    if (!projectPath) {
      console.error(`Project path is not set; cannot resolve worktree owner.`)
      process.exit(1)
    }
    const sourceRepo = findSourceRepo(projectPath, abs)
    if (!sourceRepo) {
      console.error(`Worktree ${abs} does not belong to any repo under project ${projectPath}.`)
      process.exit(1)
    }
    const parentBranch = getCurrentBranch(sourceRepo)
    if (!parentBranch) {
      console.error(`Could not determine current branch of source repo: ${sourceRepo}`)
      process.exit(1)
    }
    body.worktreePath = abs
    body.worktreeParentBranch = parentBranch
    body.repoName = sourceRepo === projectPath ? null : path.relative(projectPath, sourceRepo)
  }

  const { data: updated } = await apiPatch<{
    ok: true
    data: { id: string; title: string; task_size_estimate_source?: string | null }
  }>(`/api/tasks/${encodeURIComponent(idPrefix)}`, body)
  console.log(`Updated: ${updated.id.slice(0, 8)}  ${updated.title}`)
  if (opts.agentTaskSizeEstimate !== undefined && updated.task_size_estimate_source === 'user')
    console.log('Kept the task size estimate a person set: an agent never overwrites it.')
}

/** A turn time estimate flag: minutes, null (`--no-…`) or undefined (absent); exits on junk. */
function turnMinutesOpt(raw: string | false | undefined, flag: string): number | null | undefined {
  if (raw === undefined) return undefined
  if (raw === false) return null
  const minutes = parseTurnDuration(raw)
  if (minutes === 'invalid') {
    console.error(`${flag} takes minutes or hours: 45, 90m, 1.5h (up to 24h).`)
    process.exit(1)
  }
  return minutes
}

/**
 * A turn time estimate (`--current-turn-time-estimate`, `--next-turn-time-estimate`):
 * whole minutes (`45`, `90m`, `90 min`) or hours (`1.5h`), 1 min – 24 h; 'invalid'
 * otherwise.
 */
export function parseTurnDuration(raw: string): number | 'invalid' {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(m|min|mins|minutes?|h|hr|hrs|hours?)?\s*$/i.exec(raw)
  if (!m) return 'invalid'
  const n = Number(m[1]) * (m[2] && /^h/i.test(m[2]) ? 60 : 1)
  const minutes = Math.round(n)
  return minutes >= 1 && minutes <= 1440 ? minutes : 'invalid'
}
