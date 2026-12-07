/**
 * The PR panel's reads as query options, apart from the panel itself: its prefetch
 * (the title chip's) imports only this, never the panel's heavier modules.
 */
import { skipToken, type QueryClient } from '@tanstack/react-query'
import type { useTRPC } from '../trpc'
import type { GhPullRequest } from '../../shared/types'

/** Kept long after the panel goes: reopening a PR shows the last read at once while it refreshes. */
export const PR_VIEW_GC_MS = 30 * 60_000
/** A prefetch younger than this is not repeated (switching back and forth between tasks). */
const PREFETCH_FRESH_MS = 60_000

type PrViewTrpc = ReturnType<typeof useTRPC>
type PrViewPr = Pick<GhPullRequest, 'number' | 'headRefName' | 'state' | 'isCrossRepository'>

/**
 * The panel's reads, as options: the panel and its prefetch share every key.
 * All asked at once — none needs another's answer: the head ref the compare names is
 * the PR's own, known before any read.
 */
export function prViewQueries(trpc: PrViewTrpc, repoPath: string, pr: PrViewPr) {
  const input = { repoPath, prNumber: pr.number }
  return {
    /** The one GraphQL read, no cursor pages: what the panel shows first. */
    first: trpc.worktrees.getPrDetail.queryOptions({ ...input, pages: 'first' }),
    /** With every page followed; asked only when `first` came back incomplete. */
    all: trpc.worktrees.getPrDetail.queryOptions({ ...input, pages: 'all' }),
    timeline: trpc.worktrees.getPrComments.queryOptions(input),
    // A fork head is not a ref of the base repo; a closed PR has nothing to update.
    behindBy: trpc.worktrees.getPrBehindBy.queryOptions(
      pr.state === 'OPEN' && !pr.isCrossRepository
        ? { ...input, headRefName: pr.headRefName }
        : skipToken
    )
  }
}

/**
 * Warm the panel's cache for `pr` (its first read, timeline and compare), so opening
 * the panel shows it at once. Skips what is already fresh.
 */
export function prefetchPrView(
  queryClient: QueryClient,
  trpc: PrViewTrpc,
  repoPath: string,
  pr: PrViewPr
): void {
  const q = prViewQueries(trpc, repoPath, pr)
  const opts = { staleTime: PREFETCH_FRESH_MS, gcTime: PR_VIEW_GC_MS }
  void queryClient.prefetchQuery({ ...q.first, ...opts })
  void queryClient.prefetchQuery({ ...q.timeline, ...opts })
  if (q.behindBy.queryFn !== skipToken) void queryClient.prefetchQuery({ ...q.behindBy, ...opts })
}
