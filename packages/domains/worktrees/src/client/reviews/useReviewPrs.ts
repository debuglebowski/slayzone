/**
 * `useReviewPrs()`: the review inbox's data for every surface (Pull requests view
 * panel, Reviews space block, task PR chip) — review-inbox plan, phase 1.
 *
 * - The PRs: `reviews.list` on every hub signed in (`hubIds`: only those) — each its
 *   default computer's gh: my PRs across GitHub. Merged once each by url, the default
 *   hub's answer first; each row says where it was found (`source`: hub + GitHub
 *   login, which may differ per hub). Refetched every 2 min and on window focus; a hub
 *   caches 60 s, `refresh()` skips that cache on every hub.
 * - A hub older than the `reviews` feature is listed in `tooOld`, one whose read fails
 *   in `hubErrors`: the other hubs' PRs still show. Only when every asked hub is too
 *   old is it `unsupported`; only when none answered and one failed is it `error`.
 * - Each PR's section (`sectionOf`), its project (the project whose origin is the PR's
 *   repo; null → the "Other" group) and its task (`mapPrsToTasks` within that project:
 *   a linked `pr_url` wins, else the task whose worktree has the PR's head branch),
 *   across every hub the user is signed in to (`useAcrossHubs`).
 * - "Hide until it changes" applied: hidden PRs are left out of `rows` and counts.
 *
 * ```tsx
 * const { rows, counts, actionable, syncedAt, computerName, refresh } = useReviewPrs()
 * const needs = rows.filter((r) => r.section === 'needs')
 * ```
 *
 * @module worktrees/client/reviews/useReviewPrs
 */
import { useEffect, useRef } from 'react'
import { useQueries } from '@slayzone/transport/client/pane-queries'
import { useQueryClient } from '@tanstack/react-query'
import { useFederationOrNull } from '@slayzone/transport/client'
import { canonicalPrUrl } from '@slayzone/task-contracts'
import { useNow } from '@slayzone/ui'
import { useAcrossHubs } from '@slayzone/task/client/acrossHubs'
import { useTaskWorktreePaths } from '@slayzone/task/client/useTaskPath'
import type { ReviewProjectRepo, ReviewTaskLink } from '../../server/review-links'
import type { ReviewPr, ReviewPrsResult, ReviewSection } from '../../shared/review-prs'
import type { DetectedWorktree } from '../../shared/types'
import { pruneReviewHiddenFor, useReviewHidden } from './hide-store'
import {
  deriveReviewRows,
  indexReviewLinks,
  reviewWorktreeProbes,
  type ReviewPrRow,
  type ReviewPrSource
} from './review-rows'
import { getClientForHub, useTRPCClient, type ReviewsClient } from './trpc'

export type { ReviewPrRow, ReviewPrSource, ReviewPrTask } from './review-rows'

/** How often the PR list is asked for again (a hub serves 60 s from its cache). */
export const REVIEW_PRS_POLL_MS = 2 * 60_000
const LINKS_POLL_MS = 2 * 60_000
const REPOS_POLL_MS = 5 * 60_000

export interface UseReviewPrsOptions {
  /** Only reviews asked of me by name ("Only requests to me"); default off: team ones too. */
  onlyDirect?: boolean
  /** Ask only these hubs (a view's projects' hubs); absent: every hub signed in. */
  hubIds?: readonly string[]
  /** Off: nothing is fetched (a hidden surface). Default on. */
  enabled?: boolean
}

/** One hub's computer for GitHub, as its last answer says (see `ReviewPrs.ghComputers`). */
export interface ReviewGhComputer {
  hubId: string
  name: string
  fallbackFrom: ReviewPrsResult['computer']['fallbackFrom']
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
  /** The oldest answer's time (ISO) among the hubs that answered; null before one did. */
  syncedAt: string | null
  /** The computers whose gh answered ("via golden-comet, work-pc"); null before one did. */
  computerName: string | null
  /**
   * Per hub that answered: the computer whose gh it used and the one it passed over
   * (`fallbackFrom`: the default could not read GitHub, or the chosen one is offline).
   * `fallbackFrom` undefined: a hub before 0.48, which has no choice of computer.
   */
  ghComputers: ReviewGhComputer[]
  /** The hubs that answered (their list may be empty), the default hub first. */
  answeredHubIds: string[]
  /** True until the first hub answers (or every hub failed or is too old). */
  loading: boolean
  /** No hub answered and one failed: its error ("Connect a computer…"); else null. */
  error: string | null
  /** Asked hubs whose last read failed (their last PRs, if any, still show). */
  hubErrors: { hubId: string; error: string }[]
  /** Asked hubs older than the `reviews` feature (update them): nothing from them. */
  tooOld: string[]
  /** Every asked hub is too old: there is nothing to show. */
  unsupported: boolean
  /** Ask GitHub now on every asked hub, bypassing their 60 s caches. */
  refresh: () => Promise<void>
}

export function useReviewPrs(opts: UseReviewPrsOptions = {}): ReviewPrs {
  const onlyDirect = opts.onlyDirect === true
  const enabled = opts.enabled ?? true
  const client = useTRPCClient()
  const queryClient = useQueryClient()
  const fed = useFederationOrNull()
  // Each probe's last version (see the probes below).
  const probeVersionsSeen = useRef(new Map<string, string>())
  const hidden = useReviewHidden()
  // "Merged today" ends at local midnight: re-judged each minute.
  const now = useNow(60_000)

  const readList =
    (force: boolean) =>
    (c: unknown): Promise<ReviewPrsResult[]> =>
      (c as ReviewsClient).reviews.list.query({ onlyDirect, force }).then((r) => [r])
  const lists = useAcrossHubs<ReviewPrsResult>({
    name: 'reviews.list',
    input: { onlyDirect },
    feature: 'reviews',
    hubIds: opts.hubIds,
    read: readList(false),
    // Pull requests are GitHub's: a task change does not change them.
    refreshOn: [],
    enabled,
    refetchInterval: REVIEW_PRS_POLL_MS,
    refetchOnWindowFocus: true,
    staleTime: 30_000
  })

  // The default hub first, then the others in sign-in order: a PR two hubs found
  // keeps the first one's answer, the same on every surface.
  const order = hubOrder(fed?.defaultHubId ?? 'local', fed?.hubs.map((h) => h.id) ?? [])
  const byHub = [...lists.byHub].sort((a, b) => order(a.hubId) - order(b.hubId))
  const tooOld = new Set(lists.tooOld)
  const answered = byHub.flatMap((h) => {
    const result = h.rows?.[0]
    return result ? [{ hubId: h.hubId, result }] : []
  })
  const merged = mergeReviewAnswers(answered)
  const hubErrors = byHub.flatMap((h) =>
    h.error && !tooOld.has(h.hubId) ? [{ hubId: h.hubId, error: h.error }] : []
  )
  const pending = byHub.filter((h) => h.rows === undefined && h.error === null).length

  // A hidden PR that changed shows again: its entry goes.
  const answeredPrs = merged?.prs
  useEffect(() => {
    if (answeredPrs) pruneReviewHiddenFor(answeredPrs)
  }, [answeredPrs])

  const repos = useAcrossHubs<ReviewProjectRepo>({
    name: 'reviews.projectRepos',
    feature: 'reviews',
    read: (c) => (c as unknown as ReviewsClient).reviews.projectRepos.query(),
    enabled: enabled && !!merged,
    refetchInterval: REPOS_POLL_MS
  }).data
  const links = useAcrossHubs<ReviewTaskLink>({
    name: 'reviews.taskLinks',
    feature: 'reviews',
    read: (c) => (c as unknown as ReviewsClient).reviews.taskLinks.query(),
    // A task's PR link and branch are on its row.
    refreshOn: ['row'],
    enabled: enabled && !!merged,
    refetchInterval: LINKS_POLL_MS
  }).data

  const prs = merged?.prs ?? NO_PRS
  const index = indexReviewLinks(prs, repos ?? [], links ?? [])
  // Branch matching: the candidate tasks' worktree paths, then each project's worktree
  // branches (`git worktree list` from one of them, on its hub, in that task's scope).
  const worktreePaths = useTaskWorktreePaths(index.candidates)
  const probes = reviewWorktreeProbes(index, worktreePaths, prs)
  // Read again on a new `version` (a branch PR came or went, a worktree path changed),
  // and on focus once a minute old (a branch checked out by hand) — never on a timer.
  const probeVersions = JSON.stringify(probes)
  useEffect(() => {
    const seen = probeVersionsSeen.current
    for (const probe of JSON.parse(probeVersions) as typeof probes) {
      const before = seen.get(probe.key)
      seen.set(probe.key, probe.version)
      if (before === undefined || before === probe.version) continue
      void queryClient.invalidateQueries({ queryKey: probeKey(probe), exact: true })
    }
  }, [probeVersions, queryClient])
  const worktreeAnswers = useQueries({
    queries: probes.map((probe) => ({
      queryKey: probeKey(probe),
      queryFn: (): Promise<DetectedWorktree[]> =>
        getClientForHub(probe.hubId, client).worktrees.detectWorktrees.query({
          repoPath: probe.path,
          target: { taskId: probe.taskId }
        }),
      enabled,
      staleTime: 60_000,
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
    sources: merged?.sources,
    index,
    worktreePaths,
    worktreesByProject,
    hidden,
    now: new Date(now)
  })

  return {
    ...derived,
    syncedAt: merged?.syncedAt ?? null,
    computerName: merged?.computerName ?? null,
    ghComputers: answered.map((a) => ({
      hubId: a.hubId,
      name: a.result.computer.name,
      fallbackFrom: a.result.computer.fallbackFrom
    })),
    answeredHubIds: answered.map((a) => a.hubId),
    loading: enabled && !merged && pending > 0,
    error: !merged && pending === 0 ? (hubErrors[0]?.error ?? null) : null,
    hubErrors,
    tooOld: [...tooOld],
    unsupported: byHub.length > 0 && byHub.every((h) => tooOld.has(h.hubId)),
    refresh: () => lists.refresh(readList(true))
  }
}

const NO_PRS: ReviewPr[] = []

/** A worktree probe's query key (its version is not part of it: a new one refetches). */
function probeKey(probe: { hubId: string; taskId: string; path: string }) {
  return ['reviews', 'worktrees', probe.hubId, probe.taskId, probe.path] as const
}

/** Sort key: the default hub first, then the hubs in `ids` order, unknown ones last. */
function hubOrder(defaultHubId: string, ids: readonly string[]): (hubId: string) => number {
  return (hubId) => {
    if (hubId === defaultHubId) return -1
    const at = ids.indexOf(hubId)
    return at === -1 ? ids.length : at
  }
}

/**
 * Every hub's answer as one: each PR once by canonical url (the first hub's), where
 * each was found, the oldest sync time and every computer that answered. Undefined
 * when no hub answered.
 */
export function mergeReviewAnswers(answered: readonly { hubId: string; result: ReviewPrsResult }[]):
  | {
      prs: ReviewPr[]
      sources: Map<string, ReviewPrSource>
      syncedAt: string
      computerName: string
    }
  | undefined {
  if (answered.length === 0) return undefined
  const prs: ReviewPr[] = []
  const sources = new Map<string, ReviewPrSource>()
  for (const { hubId, result } of answered) {
    for (const pr of result.prs) {
      const key = canonicalPrUrl(pr.url) ?? pr.url
      if (sources.has(key)) continue
      sources.set(key, { hubId, viewer: result.viewer })
      prs.push(pr)
    }
  }
  const syncedAt = answered
    .map((a) => a.result.syncedAt)
    .reduce((oldest, at) => (Date.parse(at) < Date.parse(oldest) ? at : oldest))
  const computerName = [...new Set(answered.map((a) => a.result.computer.name))].join(', ')
  return { prs, sources, syncedAt, computerName }
}
