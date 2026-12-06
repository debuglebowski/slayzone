/**
 * `useReviewPrs()`: the review inbox's data for every surface (Pull requests view
 * panel, Reviews space block, task PR chip) — review-inbox plan, phase 1.
 *
 * - The PRs: `reviews.list` on this component's hub (its default computer's gh: my
 *   PRs across GitHub). Refetched every 2 min and on window focus; the hub caches 60 s,
 *   `refresh()` skips that cache.
 * - Each PR's section (`sectionOf`), its project (the project whose origin is the PR's
 *   repo; null → the "Other" group) and its task (`mapPrsToTasks` within that project:
 *   a linked `pr_url` wins, else the task whose worktree has the PR's head branch),
 *   across every hub the user is signed in to (`useAcrossHubs`).
 * - "Hide until it changes" applied: hidden PRs are left out of `rows` and counts.
 *
 * A hub without the `reviews` feature answers `unsupported: true` and nothing else.
 *
 * ```tsx
 * const { rows, counts, actionable, syncedAt, computerName, refresh } = useReviewPrs()
 * const needs = rows.filter((r) => r.section === 'needs')
 * ```
 *
 * @module worktrees/client/reviews/useReviewPrs
 */
import { useEffect } from 'react'
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { hubFeatureOrThrow } from '@slayzone/transport/client'
import { useNow } from '@slayzone/ui'
import { useAcrossHubs } from '@slayzone/task/client/acrossHubs'
import { useTaskWorktreePaths } from '@slayzone/task/client/useTaskPath'
import type { ReviewProjectRepo, ReviewTaskLink } from '../../server/review-links'
import type { ReviewSection } from '../../shared/review-prs'
import type { DetectedWorktree } from '../../shared/types'
import { pruneReviewHiddenFor, useReviewHidden } from './hide-store'
import {
  deriveReviewRows,
  indexReviewLinks,
  reviewWorktreeProbes,
  type ReviewPrRow
} from './review-rows'
import { getClientForHub, useTRPC, useTRPCClient, type ReviewsClient } from './trpc'

export type { ReviewPrRow, ReviewPrTask } from './review-rows'

/** How often the PR list is asked for again (the hub serves 60 s from its cache). */
export const REVIEW_PRS_POLL_MS = 2 * 60_000
const LINKS_POLL_MS = 2 * 60_000
const REPOS_POLL_MS = 5 * 60_000

export interface UseReviewPrsOptions {
  /** Only reviews asked of me by name ("Only requests to me"); default off: team ones too. */
  onlyDirect?: boolean
  /** Off: nothing is fetched (a hidden surface). Default on. */
  enabled?: boolean
}

export interface ReviewPrs {
  /** Visible PRs (not hidden), in section order (`REVIEW_SECTIONS`), newest first within one. */
  rows: ReviewPrRow[]
  /** Visible PRs per section. */
  counts: Record<ReviewSection, number>
  /** Needs your review + returned + approved: what asks me to act (the yellow count). */
  actionable: number
  /** How many PRs are hidden until they change. */
  hiddenCount: number
  /** When GitHub answered (ISO); null before the first answer. */
  syncedAt: string | null
  /** The computer whose gh answered ("via golden-comet"); null before the first answer. */
  computerName: string | null
  /** The GitHub account that gh is signed in as; null before the first answer. */
  viewer: string | null
  /** True until the first answer (or error). */
  loading: boolean
  /** The last fetch's error ("Connect a computer…", gh not signed in…); null when fine. */
  error: string | null
  /** This component's hub lacks the `reviews` feature (update it); nothing else is set. */
  unsupported: boolean
  /** Ask GitHub now, bypassing the hub's 60 s cache. */
  refresh: () => Promise<void>
}

export function useReviewPrs(opts: UseReviewPrsOptions = {}): ReviewPrs {
  const onlyDirect = opts.onlyDirect === true
  const enabled = opts.enabled ?? true
  const trpc = useTRPC()
  const client = useTRPCClient()
  const queryClient = useQueryClient()
  const hidden = useReviewHidden()
  // "Merged today" ends at local midnight: re-judged each minute.
  const now = useNow(60_000)

  const supported = useQuery({
    queryKey: ['hub-feature', 'reviews'],
    // Rejects while the hub cannot be asked (retried): an outage is not "too old".
    queryFn: () =>
      hubFeatureOrThrow(client as unknown as Parameters<typeof hubFeatureOrThrow>[0], 'reviews'),
    staleTime: Infinity,
    retry: 3,
    retryDelay: 1_000,
    enabled
  }).data
  const listOptions = trpc.reviews.list.queryOptions(
    { onlyDirect },
    {
      enabled: enabled && supported === true,
      refetchInterval: REVIEW_PRS_POLL_MS,
      refetchOnWindowFocus: true,
      staleTime: 30_000
    }
  )
  const list = useQuery(listOptions)
  const data = list.data

  // A hidden PR that changed shows again: its entry goes.
  useEffect(() => {
    if (data) pruneReviewHiddenFor(data.prs)
  }, [data])

  const repos = useAcrossHubs<ReviewProjectRepo>({
    name: 'reviews.projectRepos',
    feature: 'reviews',
    read: (c) => (c as unknown as ReviewsClient).reviews.projectRepos.query(),
    enabled: enabled && !!data,
    refetchInterval: REPOS_POLL_MS
  }).data
  const links = useAcrossHubs<ReviewTaskLink>({
    name: 'reviews.taskLinks',
    feature: 'reviews',
    read: (c) => (c as unknown as ReviewsClient).reviews.taskLinks.query(),
    enabled: enabled && !!data,
    refetchInterval: LINKS_POLL_MS
  }).data

  const prs = data?.prs ?? []
  const index = indexReviewLinks(prs, repos ?? [], links ?? [])
  // Branch matching: the candidate tasks' worktree paths, then each project's worktree
  // branches (`git worktree list` from one of them, on its hub, in that task's scope).
  const worktreePaths = useTaskWorktreePaths(index.candidates)
  const probes = reviewWorktreeProbes(index, worktreePaths)
  const worktreeAnswers = useQueries({
    queries: probes.map((probe) => ({
      queryKey: ['reviews', 'worktrees', probe.hubId, probe.taskId, probe.path] as const,
      queryFn: (): Promise<DetectedWorktree[]> =>
        getClientForHub(probe.hubId, client).worktrees.detectWorktrees.query({
          repoPath: probe.path,
          target: { taskId: probe.taskId }
        }),
      enabled,
      staleTime: 60_000,
      refetchInterval: LINKS_POLL_MS,
      retry: false
    }))
  })
  const worktreesByProject = new Map<string, DetectedWorktree[]>()
  probes.forEach((probe, i) => {
    const answer = worktreeAnswers[i]?.data
    if (answer) worktreesByProject.set(probe.key, answer)
  })

  const derived = deriveReviewRows({
    prs,
    index,
    worktreePaths,
    worktreesByProject,
    hidden,
    now: new Date(now)
  })

  const refresh = async (): Promise<void> => {
    const fresh = await client.reviews.list.query({ onlyDirect, force: true })
    queryClient.setQueryData(listOptions.queryKey, fresh)
  }

  return {
    ...derived,
    syncedAt: data?.syncedAt ?? null,
    computerName: data?.computer.name ?? null,
    viewer: data?.viewer ?? null,
    loading: enabled && supported !== false && !data && !list.error,
    error: list.error ? list.error.message : null,
    unsupported: supported === false,
    refresh
  }
}
