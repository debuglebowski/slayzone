/**
 * React hook around the `worktrees.listProjectRepos` tRPC query.
 *
 * Returns the flat list of git repos a task may want to view (project root, child repos,
 * recursive submodules), the entry at `taskBoundPath` flagged `isTaskBound` — so the UI
 * can highlight the repo that owns the task's worktree.
 *
 * The list is fetched by the task when there is one (`taskId`), else by the project,
 * and flagged here. A project has one folder per computer: by the task, the hub walks
 * the project's folder on the TASK's computer (repo-discovery-root.ts); by project
 * only, it routed to the project's computer while the path named the task's, and was
 * refused there whenever the two differed. Not keyed by the task's own path: that
 * arrived later (a worktree task's, from its computer), fetching afresh — no list for
 * one more round trip, and the git panel jumped to the worktree and back meanwhile.
 *
 * A focus re-reads it once it is a minute old (not every 5 s); a hidden task page
 * never does (pane-queries).
 *
 * NOT a viewing-state owner — that lives in the consumer (e.g. TaskDetailPage's
 * `gitViewRepoPath`). This hook is purely a data source.
 */
import { useCallback, useMemo } from 'react'
import { useQuery } from '@slayzone/transport/client/pane-queries'
import { skipToken } from '@tanstack/react-query'
import { useTRPC } from './trpc'
import type { RepoEntry } from '@slayzone/worktrees/shared'

export interface UseProjectReposResult {
  repos: RepoEntry[]
  /** The list has answered (or failed), or there is no project to list. */
  settled: boolean
  refresh: () => void
}

const NO_REPOS: RepoEntry[] = []
/** How old the list may get before a focus or a page mounting reads it again. */
const REPOS_STALE_MS = 60_000

export function useProjectRepos(
  projectPath: string | null,
  taskBoundPath: string | null,
  /** Routes the scan to the machine that owns the project (project-wide views). */
  projectId?: string,
  /** A task's page: the scan runs on the task's computer, on the project's folder there. */
  taskId?: string
): UseProjectReposResult {
  const trpc = useTRPC()
  const scope = taskId ? { taskId } : projectId ? { projectId } : null
  const listed = !!projectPath && !!scope
  const query = useQuery(
    // No project → no scope to name: nothing to scan (the hub would refuse it).
    // `projectPath` is read only by hubs before 0.48 (a newer one resolves the folder
    // itself); the client's is the same computer's folder, so both agree.
    trpc.worktrees.listProjectRepos.queryOptions(
      projectPath && scope ? { projectPath, ...scope } : skipToken,
      // A project's repo layout changes rarely (a child repo cloned by hand): a focus
      // re-reads it once it is a minute old. A computer connecting (`worktrees.*` in
      // computer-connect-refetch) and `refresh` re-read it at once.
      { staleTime: REPOS_STALE_MS }
    )
  )

  // Only `data` and `status` are read from the query: react-query re-renders a
  // component for the result fields it read, and every open task page of a project
  // observes this ONE list. Reading its fetch status (a `loading` flag no one used)
  // re-rendered all of them twice each time one more page mounted and refetched it.
  const { refetch } = query
  const refresh = useCallback(() => {
    void refetch()
  }, [refetch])

  const data = query.data ?? NO_REPOS
  const repos = useMemo(
    () =>
      data.map((r) =>
        r.isTaskBound === (r.path === taskBoundPath)
          ? r
          : { ...r, isTaskBound: r.path === taskBoundPath }
      ),
    [data, taskBoundPath]
  )

  return {
    repos,
    settled: !listed || query.status !== 'pending',
    refresh
  }
}
