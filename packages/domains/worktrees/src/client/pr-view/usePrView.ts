import { useQueries, useQuery } from '@slayzone/transport/client/pane-queries'
import { keepPreviousData, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast, useAppearance, useSetAppearanceSetting, useStableCallback } from '@slayzone/ui'
import type { PrViewPrefs } from '@slayzone/ui'
import { parseUnifiedDiff } from '@slayzone/diff-view'
import type { FileDiff } from '@slayzone/diff-view'
import { useGitScope, useTRPC, useTRPCClient } from '../trpc'
import type { GhPrDetail, GhPullRequest } from '../../shared/types'
import { commitRuns, runLabel, type CommitRun } from './pr-view-model'
import { PR_VIEW_GC_MS, prViewQueries } from './pr-view-queries'

export { prefetchPrView } from './pr-view-queries'

const POLL_MS = 30_000

/**
 * The PR panel's data: the PR detail and the activity timeline (polled while
 * visible), and every action, each refreshing the reads it changes.
 *
 * Shown as soon as the first-page read lands: the "behind base" count fills in when
 * its compare answers, and a big PR's remaining pages (threads, files, commits,
 * checks past the first hundred) replace it when they land (`partial` until then).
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
  const q = prViewQueries(trpc, projectPath, pr)
  const poll = visible ? POLL_MS : false

  const firstQuery = useQuery({
    ...q.first,
    enabled: visible,
    gcTime: PR_VIEW_GC_MS,
    // Incomplete: the full read polls instead (the first one is a page of it).
    refetchInterval: (query) => (visible && query.state.data?.complete !== false ? POLL_MS : false),
    placeholderData: keepPreviousData
  })
  const incomplete = firstQuery.data?.complete === false
  const allQuery = useQuery({
    ...q.all,
    enabled: visible && incomplete,
    gcTime: PR_VIEW_GC_MS,
    refetchInterval: incomplete ? poll : false,
    placeholderData: keepPreviousData
  })
  const timelineQuery = useQuery({
    ...q.timeline,
    enabled: visible,
    gcTime: PR_VIEW_GC_MS,
    refetchInterval: poll,
    placeholderData: keepPreviousData
  })
  const behindByQuery = useQuery({
    ...q.behindBy,
    enabled: visible,
    gcTime: PR_VIEW_GC_MS,
    refetchInterval: poll
  })

  const read = (incomplete ? allQuery.data : undefined) ?? firstQuery.data
  const detail: GhPrDetail | null = read ? { ...read, behindBy: behindByQuery.data ?? null } : null

  const refresh = useStableCallback(async (opts?: { pr?: boolean }) => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: q.first.queryKey }),
      queryClient.invalidateQueries({ queryKey: q.all.queryKey }),
      queryClient.invalidateQueries({ queryKey: q.timeline.queryKey }),
      queryClient.invalidateQueries({ queryKey: q.behindBy.queryKey }),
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
  const addDraft = useMutation(trpc.worktrees.addPrDraftComment.mutationOptions())
  const discardReview = useMutation(trpc.worktrees.discardPrPendingReview.mutationOptions())
  const deleteDraft = useMutation(trpc.worktrees.deletePrReviewComment.mutationOptions())
  const updateBranch = useMutation(trpc.worktrees.updatePrBranch.mutationOptions())
  const setAutoMerge = useMutation(trpc.worktrees.setPrAutoMerge.mutationOptions())
  const markReady = useMutation(trpc.worktrees.markPrReady.mutationOptions())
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
    /** `commitId`: the head the user reviewed (the review is recorded on it). */
    review: (event: 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT', body: string, commitId?: string) =>
      act('Review', () => submitReview.mutateAsync({ repoPath, prNumber, event, body, commitId }), {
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
    /** A line comment held in the user's pending review until they submit it. */
    draftComment: (c: {
      commitId: string
      path: string
      line: number
      side: 'LEFT' | 'RIGHT'
      body: string
    }) => act('Add to review', () => addDraft.mutateAsync({ repoPath, prNumber, ...c })),
    discardReview: () =>
      act('Discard review', () => discardReview.mutateAsync({ repoPath, prNumber })),
    deleteDraft: (commentId: string) =>
      act('Delete draft', () => deleteDraft.mutateAsync({ repoPath, commentId })),
    updateBranch: () =>
      act('Update branch', () => updateBranch.mutateAsync({ repoPath, prNumber }), { pr: true }),
    setAutoMerge: (enabled: boolean, strategy: 'merge' | 'squash' | 'rebase') =>
      act(enabled ? 'Enable auto-merge' : 'Disable auto-merge', () =>
        setAutoMerge.mutateAsync({ repoPath, prNumber, enabled, strategy })
      ),
    markReady: () =>
      act('Ready for review', () => markReady.mutateAsync({ repoPath, prNumber }), { pr: true }),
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
    detail,
    detailError: firstQuery.error,
    detailLoading: firstQuery.isPending && visible,
    /** Showing a first read of a big PR: its long lists are partial until the full read lands. */
    partial: incomplete && !allQuery.data,
    /** The full read failed: the lists stay partial. */
    partialError: incomplete && !allQuery.data ? allQuery.error : null,
    timeline: timelineQuery.data ?? [],
    actions,
    pending: {
      merge: merge.isPending,
      review: submitReview.isPending,
      updateBranch: updateBranch.isPending,
      autoMerge: setAutoMerge.isPending,
      markReady: markReady.isPending,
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
