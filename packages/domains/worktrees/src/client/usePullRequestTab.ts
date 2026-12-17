import { useState, useCallback } from 'react'
import { useQuery } from '@slayzone/transport/client/pane-queries'
import { useQueryClient } from '@tanstack/react-query'
import { useTRPC } from './trpc'
import type { Task, UpdateTaskInput } from '@slayzone/task-contracts'
import type { GhPullRequest } from '../shared/types'
import { useBranchPr } from './useBranchPr'

/** A linked PR's re-read: faster while its checks run. */
const linkedPrPollMs = (pr: GhPullRequest | null | undefined) =>
  pr?.statusCheckRollup === 'PENDING' ? 10_000 : 30_000

/**
 * The PR tab's state. Nothing waits on gh's install check: the PR reads start at
 * once (a linked PR the title chip already read is there on the first render), and
 * only a "not installed" answer replaces the panel.
 */
export function usePullRequestTab({
  task,
  projectPath,
  visible,
  onUpdateTask,
  onTaskUpdated
}: {
  task: Task
  projectPath: string | null
  visible: boolean
  onUpdateTask: (data: UpdateTaskInput) => Promise<Task>
  onTaskUpdated: (task: Task) => void
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const [createOpen, setCreateOpen] = useState(false)
  const [linkOpen, setLinkOpen] = useState(false)

  const [error, setError] = useState<string | null>(null)

  // No manual link → the PR gh resolves for the task's branch. A manual link
  // (Link / Create) overrides it; unlinking falls back to it again.
  const branchPr = useBranchPr({ task, projectPath, enabled: visible })

  // gh is asked of the machine that runs it for this checkout (a computer, if any).
  const ghCheckPath = branchPr.checkoutPath ?? projectPath ?? ''
  const ghQuery = useQuery(
    trpc.worktrees.checkGhInstalled.queryOptions(
      { repoPath: ghCheckPath },
      {
        enabled: visible && !!projectPath,
        // Installed stays installed; "not installed" is asked again (they may install it).
        staleTime: (q) => (q.state.data === true ? Number.POSITIVE_INFINITY : 0)
      }
    )
  )
  const ghInstalled = ghQuery.data ?? null

  // The linked PR: the title chip's read (same key), so usually already cached.
  const linkedQuery = useQuery(
    trpc.worktrees.getPrByUrl.queryOptions(
      { repoPath: projectPath ?? '', url: task.pr_url ?? '' },
      {
        enabled: visible && !!projectPath && !!task.pr_url,
        staleTime: 15_000,
        refetchInterval: (q) => linkedPrPollMs(q.state.data)
      }
    )
  )
  // A re-read that answers null (gh failed) keeps the last PR shown (remembered
  // during render, React's "previous value" pattern — no effect, no extra render).
  const [linkedPr, setLinkedPr] = useState<GhPullRequest | null>(linkedQuery.data ?? null)
  if (linkedQuery.data && linkedQuery.data !== linkedPr) setLinkedPr(linkedQuery.data)
  const pr = task.pr_url ? (linkedQuery.data ?? linkedPr) : null

  // Single refresh function — refresh button and post-merge.
  const refetchLinked = linkedQuery.refetch
  const refreshPr = useCallback(async () => {
    if (!projectPath || !task.pr_url) return
    await refetchLinked()
  }, [projectPath, task.pr_url, refetchLinked])

  const handleUnlink = useCallback(async () => {
    const updated = await onUpdateTask({ id: task.id, prUrl: null })
    onTaskUpdated(updated)
    setLinkedPr(null)
  }, [task.id, onUpdateTask, onTaskUpdated])

  const handleLinkPr = useCallback(
    async (url: string) => {
      setError(null)
      try {
        const updated = await onUpdateTask({ id: task.id, prUrl: url })
        onTaskUpdated(updated)
        if (projectPath) {
          const data = await queryClient.fetchQuery(
            trpc.worktrees.getPrByUrl.queryOptions({ repoPath: projectPath, url })
          )
          setLinkedPr(data)
        }
        setLinkOpen(false)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    },
    [task.id, projectPath, onUpdateTask, onTaskUpdated, queryClient, trpc]
  )

  const handleCreated = useCallback(
    async (url: string) => {
      const updated = await onUpdateTask({ id: task.id, prUrl: url })
      onTaskUpdated(updated)
      if (projectPath) {
        const data = await queryClient.fetchQuery(
          trpc.worktrees.getPrByUrl.queryOptions({ repoPath: projectPath, url })
        )
        setLinkedPr(data)
      }
      setCreateOpen(false)
    },
    [task.id, projectPath, onUpdateTask, onTaskUpdated, queryClient, trpc]
  )

  const autoDetected = !task.pr_url && !!branchPr.pr

  return {
    ghInstalled,
    pr: task.pr_url ? pr : branchPr.pr,
    autoDetected,
    refreshBranchPr: branchPr.refetch,
    loading: task.pr_url ? !pr && linkedQuery.isLoading : branchPr.loading,
    createOpen,
    setCreateOpen,
    linkOpen,
    setLinkOpen,
    error,
    refreshPr,
    handleUnlink,
    handleLinkPr,
    handleCreated
  }
}
