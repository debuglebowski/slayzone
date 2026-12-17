import { useQuery } from '@slayzone/transport/client/pane-queries'
import { skipToken } from '@tanstack/react-query'
import { childReposOf } from '../shared/child-repos'
import { useTRPC } from './trpc'
import type { DetectedRepo } from '@slayzone/projects-contracts'

const NO_REPOS: DetectedRepo[] = []

/**
 * Child git repos of a project directory, discovered on the machine that owns it.
 *
 * The scope routes the scan to that machine: `taskId` (a task's page) the task's
 * computer, else `projectId` the project's. Without one the hub would scan its own
 * disk, and a multi-repo project on a computer would resolve to the wrong terminal
 * cwd (or to none at all). The hub walks the project's folder on that computer
 * (repo-discovery-root.ts); `projectPath` is read only by hubs before 0.48.
 *
 * Read from the project's repo list (`listProjectRepos`, the same cache entry as
 * `useProjectRepos` with the same scope), not a second scan: the hub's
 * `detectChildRepos` is the same projection of that list (`childReposOf`).
 */
export function useDetectedRepos(
  projectPath: string | null,
  projectId?: string,
  taskId?: string
): DetectedRepo[] {
  const trpc = useTRPC()
  const scope = taskId ? { taskId } : projectId ? { projectId } : null
  const query = useQuery({
    // No project → no scope to name: nothing to scan (the hub would refuse it).
    ...trpc.worktrees.listProjectRepos.queryOptions(
      projectPath && scope ? { projectPath, ...scope } : skipToken
    ),
    select: childReposOf
  })
  return projectPath && scope ? (query.data ?? NO_REPOS) : NO_REPOS
}
