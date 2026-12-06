/**
 * What a hub contributes to the review inbox besides the PRs themselves (review-inbox
 * plan, phase 1): which GitHub repo each of its projects is, and which of its tasks
 * may own a PR. The client reads both from every hub it is signed in to and maps each
 * PR to a project (its repo) and a task (`mapPrsToTasks`: the linked `pr_url`, else
 * the branch of the task's worktree).
 *
 * Repos: a project's `owner/name` comes from its `origin` remote, read on the computer
 * holding its folder (`project.origin`), cached per project ({@link REPO_CACHE_MS};
 * an unreachable computer is asked again sooner). A project with no folder, no origin,
 * or a non-GitHub one maps to null.
 *
 * @module worktrees/server/review-links
 */
import type { SlayzoneDb } from '@slayzone/platform'
import { overlayWorkspaces } from '@slayzone/task/server/workspace-overlay'
import { githubRepoOfRemote } from '../shared/review-prs'

/** One project's GitHub repo (`owner/name`, lower-case), or null: none known. */
export interface ReviewProjectRepo {
  projectId: string
  repo: string | null
}

/**
 * A task that may own a PR: it has a linked `pr_url`, or a worktree whose branch may
 * be a PR's head. Carries what the client needs to read its worktree path
 * (`useTaskWorktreePaths`) — in the caller's own workspace (T-100).
 */
export interface ReviewTaskLink {
  taskId: string
  projectId: string
  title: string
  status: string
  prUrl: string | null
  hasWorktree: boolean
  hasBaseDir: boolean
  computerId: string | null
  worktreeComputerId: string | null
}

/** Reads a project's `origin` url on its computer; null: none. Throws: unreachable. */
export type ProjectOriginReader = (projectId: string) => Promise<string | null>

let readOrigin: ProjectOriginReader | null = null

/** Wired by the hub composition (the computer gateway + placement). */
export function setReviewProjectOriginReader(reader: ProjectOriginReader | null): void {
  readOrigin = reader
}

export const REPO_CACHE_MS = 10 * 60_000
/** An unreachable computer is asked again after this. */
const REPO_RETRY_MS = 60_000

const repoCache = new Map<string, { at: number; ttl: number; repo: string | null }>()

/** Forget cached repos (tests; a project's folder moved). */
export function clearReviewRepoCache(projectId?: string): void {
  if (projectId) repoCache.delete(projectId)
  else repoCache.clear()
}

async function repoOf(projectId: string, now: number): Promise<string | null> {
  const hit = repoCache.get(projectId)
  if (hit && now - hit.at < hit.ttl) return hit.repo
  if (!readOrigin) return null
  try {
    const repo = githubRepoOfRemote(await readOrigin(projectId))
    repoCache.set(projectId, { at: now, ttl: REPO_CACHE_MS, repo })
    return repo
  } catch {
    // Its computer is away: keep the last answer, ask again soon.
    const repo = hit?.repo ?? null
    repoCache.set(projectId, { at: now, ttl: REPO_RETRY_MS, repo })
    return repo
  }
}

/** Every live project of this hub with its GitHub repo. */
export async function readProjectRepos(
  db: SlayzoneDb,
  now: () => number = Date.now
): Promise<ReviewProjectRepo[]> {
  const projects = await db.all<{ id: string }>('SELECT id FROM projects ORDER BY id')
  const at = now()
  return Promise.all(projects.map(async (p) => ({ projectId: p.id, repo: await repoOf(p.id, at) })))
}

/** Open tasks of this hub that may own a PR, as `userId` sees them (their workspace). */
export async function readReviewTaskLinks(
  db: SlayzoneDb,
  userId: string | null
): Promise<ReviewTaskLink[]> {
  const rows = await db.all<{
    id: string
    project_id: string
    title: string
    status: string
    pr_url: string | null
    has_worktree: number | boolean
    has_base_dir: number | boolean
    computer_id: string | null
    worktree_computer_id: string | null
  }>(
    `SELECT t.id, t.project_id, t.title, t.status, t.pr_url, t.has_worktree, t.has_base_dir,
            t.computer_id, t.worktree_computer_id
       FROM tasks t
      WHERE t.archived_at IS NULL AND t.deleted_at IS NULL
        AND COALESCE(t.is_temporary, 0) = 0`
  )
  const tasks = await overlayWorkspaces(
    db,
    rows.map((r) => ({
      ...r,
      has_worktree: r.has_worktree === 1 || r.has_worktree === true,
      has_base_dir: r.has_base_dir === 1 || r.has_base_dir === true
    })),
    userId
  )
  return tasks
    .filter((t) => !!t.pr_url || t.has_worktree)
    .map((t) => ({
      taskId: t.id,
      projectId: t.project_id,
      title: t.title,
      status: t.status,
      prUrl: t.pr_url || null,
      hasWorktree: t.has_worktree,
      hasBaseDir: t.has_base_dir,
      computerId: t.computer_id ?? null,
      worktreeComputerId: t.worktree_computer_id ?? null
    }))
}
