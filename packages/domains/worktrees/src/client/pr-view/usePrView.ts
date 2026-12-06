import {
  keepPreviousData,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient
} from '@tanstack/react-query'
import { toast, useAppearance, useSetAppearanceSetting, useStableCallback } from '@slayzone/ui'
import type { PrViewPrefs } from '@slayzone/ui'
import { parseUnifiedDiff } from '@slayzone/diff-view'
import type { FileDiff } from '@slayzone/diff-view'
import { useGitScope, useTRPC, useTRPCClient } from '../trpc'
import type { GhPullRequest } from '../../shared/types'
import { commitRuns, runLabel, type CommitRun } from './pr-view-model'

const POLL_MS = 30_000

/**
 * The PR panel's data: the PR detail and the activity timeline (polled while
 * visible), and every action, each refreshing the reads it changes.
 */
export function usePrView({
  pr,
  projectPath,
  visible,
  onRefreshPr
}: {
  pr: GhPullRequest
  projectPath: string
  visible: boolean
  onRefreshPr: () => Promise<void>
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const input = { repoPath: projectPath, prNumber: pr.number }

  const detailQuery = useQuery({
    ...trpc.worktrees.getPrDetail.queryOptions(input),
    enabled: visible,
    refetchInterval: visible ? POLL_MS : false,
    placeholderData: keepPreviousData
  })
  const timelineQuery = useQuery({
    ...trpc.worktrees.getPrComments.queryOptions(input),
    enabled: visible,
    refetchInterval: visible ? POLL_MS : false,
    placeholderData: keepPreviousData
  })

  const refresh = useStableCallback(async (opts?: { pr?: boolean }) => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: trpc.worktrees.getPrDetail.queryKey(input) }),
      queryClient.invalidateQueries({ queryKey: trpc.worktrees.getPrComments.queryKey(input) }),
      opts?.pr ? onRefreshPr() : undefined
    ])
  })

  /** Run an action, toast its failure, refresh what it changed. Resolves false on failure. */
  const act = useStableCallback(
    (label: string, run: () => Promise<unknown>, opts?: { pr?: boolean }) =>
      run()
        .then(
          () => true,
          (err: unknown) => {
            toast.error(`${label} failed`, {
              description: err instanceof Error ? err.message : String(err)
            })
            return false
          }
        )
        .then((ok) => {
          void refresh(opts)
          return ok
        })
  )

  const addComment = useMutation(trpc.worktrees.addPrComment.mutationOptions())
  const editComment = useMutation(trpc.worktrees.editPrComment.mutationOptions())
  const submitReview = useMutation(trpc.worktrees.submitPrReview.mutationOptions())
  const setResolved = useMutation(trpc.worktrees.setPrThreadResolved.mutationOptions())
  const replyThread = useMutation(trpc.worktrees.replyToPrThread.mutationOptions())
  const addLineComment = useMutation(trpc.worktrees.addPrLineComment.mutationOptions())
  const updateBranch = useMutation(trpc.worktrees.updatePrBranch.mutationOptions())
  const setAutoMerge = useMutation(trpc.worktrees.setPrAutoMerge.mutationOptions())
  const setViewed = useMutation(trpc.worktrees.setPrFileViewed.mutationOptions())
  const requestReviewers = useMutation(trpc.worktrees.requestPrReviewers.mutationOptions())
  const merge = useMutation(trpc.worktrees.mergePr.mutationOptions())

  const repoPath = projectPath
  const prNumber = pr.number
  const actions = {
    refresh,
    comment: (body: string) =>
      act('Comment', () => addComment.mutateAsync({ repoPath, prNumber, body })),
    editComment: (commentId: string, body: string) =>
      act('Edit comment', () => editComment.mutateAsync({ repoPath, commentId, body })),
    review: (event: 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT', body: string) =>
      act('Review', () => submitReview.mutateAsync({ repoPath, prNumber, event, body }), {
        pr: true
      }),
    resolveThread: (threadId: string, resolved: boolean) =>
      act(resolved ? 'Resolve' : 'Unresolve', () =>
        setResolved.mutateAsync({ repoPath, threadId, resolved })
      ),
    replyThread: (threadId: string, body: string) =>
      act('Reply', () => replyThread.mutateAsync({ repoPath, threadId, body })),
    lineComment: (c: {
      commitId: string
      path: string
      line: number
      side: 'LEFT' | 'RIGHT'
      body: string
    }) => act('Comment', () => addLineComment.mutateAsync({ repoPath, prNumber, ...c })),
    updateBranch: () =>
      act('Update branch', () => updateBranch.mutateAsync({ repoPath, prNumber }), { pr: true }),
    setAutoMerge: (enabled: boolean, strategy: 'merge' | 'squash' | 'rebase') =>
      act(enabled ? 'Enable auto-merge' : 'Disable auto-merge', () =>
        setAutoMerge.mutateAsync({ repoPath, prNumber, enabled, strategy })
      ),
    setViewed: (prId: string, path: string, viewed: boolean) =>
      act('Mark viewed', () => setViewed.mutateAsync({ repoPath, prId, path, viewed })),
    requestReviewers: (logins: string[]) =>
      act('Request review', () => requestReviewers.mutateAsync({ repoPath, prNumber, logins })),
    merge: (strategy: 'merge' | 'squash' | 'rebase', deleteBranch: boolean) =>
      act('Merge', () => merge.mutateAsync({ repoPath, prNumber, strategy, deleteBranch }), {
        pr: true
      })
  }

  return {
    detail: detailQuery.data ?? null,
    detailError: detailQuery.error,
    detailLoading: detailQuery.isPending && visible,
    timeline: timelineQuery.data ?? [],
    actions,
    pending: {
      merge: merge.isPending,
      review: submitReview.isPending,
      updateBranch: updateBranch.isPending,
      autoMerge: setAutoMerge.isPending,
      comment: addComment.isPending
    }
  }
}

export type PrViewActions = ReturnType<typeof usePrView>['actions']

/** The PR panel's remembered view state, and its writer (merges a partial). */
export function usePrViewPrefs(): [PrViewPrefs, (patch: Partial<PrViewPrefs>) => void] {
  const { prView } = useAppearance()
  const setSetting = useSetAppearanceSetting()
  const update = useStableCallback((patch: Partial<PrViewPrefs>) => {
    void setSetting('pr_view', JSON.stringify({ ...prView, ...patch }))
  })
  return [prView, update]
}

export interface PrDiffFile {
  key: string
  diff: FileDiff
  /** The commit run it came from, when the diff is a commit selection of several runs. */
  runLabel?: string
}

/**
 * The diff for the whole PR, or for a commit selection (one compare per
 * contiguous run). Fetched only once `enabled` (the Diff tab was opened).
 */
export function usePrDiff({
  projectPath,
  prNumber,
  headRefOid,
  runs,
  enabled
}: {
  projectPath: string
  prNumber: number
  /** Refetches the whole-PR diff when the head moves. */
  headRefOid: string | null
  runs: CommitRun[] | null
  enabled: boolean
}) {
  const trpc = useTRPC()
  const client = useTRPCClient()
  const scope = useGitScope()
  // Its own key (head oid + scope): a moved head is a different diff. tRPC's
  // queryFn reads its own key shape, so this one fetches through the client.
  // Parsed in `select` (memoized per fetched text), so a re-render never re-parses.
  const whole = useQuery({
    queryKey: ['worktrees.prDiff', projectPath, prNumber, headRefOid, scope],
    queryFn: () => client.worktrees.getPrDiff.query({ repoPath: projectPath, prNumber }),
    enabled: enabled && runs === null,
    staleTime: Number.POSITIVE_INFINITY,
    select: parseUnifiedDiff
  })
  const ranged = useQueries({
    queries: (runs ?? []).map((run) => ({
      ...trpc.worktrees.getPrRangeDiff.queryOptions({
        repoPath: projectPath,
        base: run.base,
        head: run.head
      }),
      enabled,
      staleTime: Number.POSITIVE_INFINITY,
      select: parseUnifiedDiff
    }))
  })

  let files: PrDiffFile[]
  if (runs === null) {
    files = (whole.data ?? []).map((diff) => ({ key: diff.path, diff }))
  } else {
    const many = runs.length > 1
    files = runs.flatMap((run, i) =>
      (ranged[i]?.data ?? []).map((diff) => ({
        key: many ? `${i}:${diff.path}` : diff.path,
        diff,
        runLabel: many ? runLabel(run) : undefined
      }))
    )
  }

  const loading = runs === null ? whole.isPending : ranged.some((q) => q.isPending)
  const error = runs === null ? whole.error : (ranged.find((q) => q.error)?.error ?? null)
  return { files, loading: enabled && loading, error }
}

export { commitRuns }
