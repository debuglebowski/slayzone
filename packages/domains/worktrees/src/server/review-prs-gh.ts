/**
 * "My pull requests across GitHub" for the review inbox (review-inbox plan, phase 1).
 *
 * ONE `gh api graphql` call with three aliased searches (one rate-limit hit, cost ≈5):
 *   needs   `is:pr is:open review-requested:@me archived:false` (or
 *           `user-review-requested:@me`: only requests to me by name)
 *   mine    `is:pr is:open author:@me archived:false`
 *   merged  `is:pr author:@me is:merged merged:>=<day>` — `<day>` is the UTC date a day
 *           back, so local midnight in every time zone is covered; {@link sectionOf}
 *           keeps only what merged since the viewer's local midnight.
 * `gh search prs --json` has no review or check fields, hence GraphQL. Every field
 * below was checked against GitHub's schema (introspection, 2026-12-06).
 *
 * Account-level: it names no checkout, so it runs on the caller's default computer
 * (`spawnGhAccount`, gh-cli.ts) — gh there speaks as that machine's GitHub account.
 * Answers are cached per computer for {@link REVIEW_PRS_CACHE_MS}; `force` asks anew.
 *
 * @module worktrees/server/review-prs-gh
 */
import type {
  ReviewDecision,
  ReviewPr,
  ReviewPrChecks,
  ReviewPrRequest,
  ReviewPrReview,
  ReviewPrsResult
} from '../shared/review-prs'
import { ghAccountComputer, spawnGhAccount } from './gh-cli'
import type { GhAccountPick } from './review-gh-computer'

/** How long one computer's answer is served again without asking GitHub. */
export const REVIEW_PRS_CACHE_MS = 60_000

/** Most PRs per search (GitHub's page maximum is 100; an inbox past 50 is a backlog). */
const PAGE = 50

const GH_TIMEOUT_MS = 30_000

export const REVIEW_PRS_QUERY = `query ReviewPrs($needs: String!, $mine: String!, $merged: String!) {
  viewer { login }
  needs: search(type: ISSUE, query: $needs, first: ${PAGE}) { nodes { ...ReviewPr } }
  mine: search(type: ISSUE, query: $mine, first: ${PAGE}) { nodes { ...ReviewPr } }
  merged: search(type: ISSUE, query: $merged, first: ${PAGE}) { nodes { ...ReviewPr } }
}
fragment ReviewPr on PullRequest {
  number title url body updatedAt mergedAt state isDraft
  headRefName baseRefName isCrossRepository additions deletions changedFiles
  reviewDecision viewerDidAuthor
  repository { nameWithOwner }
  author { login }
  mergeQueueEntry { position }
  latestReviews(first: 20) { nodes { state submittedAt author { login } } }
  reviewRequests(first: 20) { nodes { requestedReviewer { ...Reviewer } } }
  viewerLatestReviewRequest { requestedReviewer { ...Reviewer } }
  statusCheckRollup { state contexts(first: 50) { totalCount nodes {
    __typename
    ... on CheckRun { name status conclusion }
    ... on StatusContext { context state }
  } } }
}
fragment Reviewer on RequestedReviewer {
  __typename
  ... on User { login }
  ... on Bot { login }
  ... on Mannequin { login }
  ... on Team { slug name organization { login } }
}`

export interface ReviewSearchQueries {
  needs: string
  mine: string
  merged: string
}

/** The three searches, for `now` (the merged search's day) and the "only to me" filter. */
export function reviewSearchQueries(opts: { onlyDirect: boolean; now: Date }): ReviewSearchQueries {
  const dayBack = new Date(opts.now.getTime() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  const requested = opts.onlyDirect ? 'user-review-requested:@me' : 'review-requested:@me'
  return {
    needs: `is:pr is:open ${requested} archived:false`,
    mine: 'is:pr is:open author:@me archived:false',
    merged: `is:pr author:@me is:merged merged:>=${dayBack}`
  }
}

/** The `gh` argv of the search (argv, never a shell string). */
export function reviewSearchArgs(queries: ReviewSearchQueries): string[] {
  return [
    'api',
    'graphql',
    '-f',
    `query=${REVIEW_PRS_QUERY}`,
    '-f',
    `needs=${queries.needs}`,
    '-f',
    `mine=${queries.mine}`,
    '-f',
    `merged=${queries.merged}`
  ]
}

// ── parsing ───────────────────────────────────────────────────────────────────

interface RawReviewer {
  __typename?: string
  login?: string
  slug?: string
  name?: string | null
  organization?: { login?: string } | null
}

interface RawContext {
  __typename?: string
  name?: string
  status?: string
  conclusion?: string | null
  context?: string
  state?: string
}

interface RawPr {
  number?: number
  title?: string
  url?: string
  body?: string | null
  updatedAt?: string
  mergedAt?: string | null
  state?: string
  isDraft?: boolean
  headRefName?: string
  baseRefName?: string
  isCrossRepository?: boolean
  additions?: number
  deletions?: number
  changedFiles?: number
  reviewDecision?: string | null
  viewerDidAuthor?: boolean
  repository?: { nameWithOwner?: string } | null
  author?: { login?: string } | null
  mergeQueueEntry?: { position?: number } | null
  latestReviews?: {
    nodes?: Array<{
      state?: string
      submittedAt?: string | null
      author?: { login?: string } | null
    } | null> | null
  } | null
  reviewRequests?: {
    nodes?: Array<{ requestedReviewer?: RawReviewer | null } | null> | null
  } | null
  viewerLatestReviewRequest?: { requestedReviewer?: RawReviewer | null } | null
  statusCheckRollup?: {
    state?: string
    contexts?: { totalCount?: number; nodes?: Array<RawContext | null> | null } | null
  } | null
}

interface RawSearch {
  nodes?: Array<RawPr | null> | null
}

interface RawResponse {
  data?: {
    viewer?: { login?: string } | null
    needs?: RawSearch | null
    mine?: RawSearch | null
    merged?: RawSearch | null
  } | null
  errors?: Array<{ message?: string }>
}

const DECISIONS = new Set<string>(['APPROVED', 'CHANGES_REQUESTED', 'REVIEW_REQUIRED'])
const REVIEW_STATES = new Set<string>([
  'APPROVED',
  'CHANGES_REQUESTED',
  'COMMENTED',
  'DISMISSED',
  'PENDING'
])
/** A finished check run that did not pass. NEUTRAL / SKIPPED / STALE are not failures. */
const FAILED_CONCLUSIONS = new Set([
  'FAILURE',
  'TIMED_OUT',
  'CANCELLED',
  'STARTUP_FAILURE',
  'ACTION_REQUIRED'
])

function requestOf(r: RawReviewer | null | undefined): ReviewPrRequest | null {
  if (!r) return null
  if (r.__typename === 'Team' && r.slug) {
    const org = r.organization?.login
    const login = org ? `${org}/${r.slug}` : r.slug
    return { kind: 'team', login, name: r.name || login }
  }
  if (r.login) return { kind: 'user', login: r.login, name: r.login }
  return null
}

function checksOf(rollup: RawPr['statusCheckRollup']): ReviewPrChecks {
  if (!rollup) return { state: null, failing: [], total: 0 }
  const nodes = (rollup.contexts?.nodes ?? []).filter((n): n is RawContext => !!n)
  const failing: string[] = []
  for (const n of nodes) {
    if (n.__typename === 'CheckRun') {
      if (n.conclusion && FAILED_CONCLUSIONS.has(n.conclusion)) failing.push(n.name ?? 'check')
    } else if (n.state === 'FAILURE' || n.state === 'ERROR') failing.push(n.context ?? 'status')
  }
  const s = (rollup.state ?? '').toUpperCase()
  const state =
    s === 'FAILURE' || s === 'ERROR'
      ? 'FAILURE'
      : s === 'PENDING' || s === 'EXPECTED'
        ? 'PENDING'
        : s === 'SUCCESS'
          ? 'SUCCESS'
          : failing.length > 0
            ? 'FAILURE'
            : null
  return { state, failing, total: rollup.contexts?.totalCount ?? nodes.length }
}

/** Whether, and how, a review is asked of `viewer` on a PR found by the needs search. */
function requestedOfViewer(
  pr: RawPr,
  requests: ReviewPrRequest[],
  viewer: string
): 'direct' | 'team' {
  const latest = requestOf(pr.viewerLatestReviewRequest?.requestedReviewer)
  if (latest) return latest.kind === 'team' ? 'team' : 'direct'
  const me = viewer.toLowerCase()
  return requests.some((r) => r.kind === 'user' && r.login.toLowerCase() === me) ? 'direct' : 'team'
}

function parsePr(raw: RawPr, viewer: string, asked: boolean): ReviewPr | null {
  if (!raw.url || typeof raw.number !== 'number' || !raw.repository?.nameWithOwner) return null
  const reviewRequests = (raw.reviewRequests?.nodes ?? []).flatMap((n) => {
    const r = requestOf(n?.requestedReviewer)
    return r ? [r] : []
  })
  const reviews: ReviewPrReview[] = (raw.latestReviews?.nodes ?? []).flatMap((n) =>
    n?.author?.login && n.state && REVIEW_STATES.has(n.state)
      ? [
          {
            login: n.author.login,
            state: n.state as ReviewPrReview['state'],
            submittedAt: n.submittedAt ?? null
          }
        ]
      : []
  )
  const state = raw.state === 'MERGED' || raw.state === 'CLOSED' ? raw.state : 'OPEN'
  const author = raw.author?.login ?? null
  const viewerIsAuthor =
    raw.viewerDidAuthor ?? (author !== null && author.toLowerCase() === viewer.toLowerCase())
  return {
    url: raw.url,
    number: raw.number,
    title: raw.title ?? '',
    body: raw.body ?? '',
    repository: raw.repository.nameWithOwner,
    author,
    isDraft: raw.isDraft === true,
    state,
    mergedAt: raw.mergedAt ?? null,
    updatedAt: raw.updatedAt ?? '',
    headRefName: raw.headRefName ?? '',
    baseRefName: raw.baseRefName ?? '',
    isCrossRepository: raw.isCrossRepository === true,
    additions: raw.additions ?? 0,
    deletions: raw.deletions ?? 0,
    changedFiles: raw.changedFiles ?? 0,
    reviewDecision:
      raw.reviewDecision && DECISIONS.has(raw.reviewDecision)
        ? (raw.reviewDecision as ReviewDecision)
        : null,
    checks: checksOf(raw.statusCheckRollup),
    mergeQueuePosition:
      typeof raw.mergeQueueEntry?.position === 'number' ? raw.mergeQueueEntry.position : null,
    reviews,
    reviewRequests,
    viewerIsAuthor,
    requestedOfMe: asked && !viewerIsAuthor ? requestedOfViewer(raw, reviewRequests, viewer) : null
  }
}

/**
 * The PRs of one search answer, each once (a PR found by several searches is merged:
 * the needs search says it is asked of me). Order: needs, then mine, then merged, each
 * as GitHub sorted it (best match ≈ recently updated). Throws on a GraphQL error with
 * no data.
 */
export function parseReviewSearch(json: unknown): { viewer: string; prs: ReviewPr[] } {
  const res = (json ?? {}) as RawResponse
  if (!res.data) {
    const why = res.errors
      ?.map((e) => e.message)
      .filter(Boolean)
      .join('; ')
    throw new Error(`GitHub search failed${why ? `: ${why}` : ''}`)
  }
  const viewer = res.data.viewer?.login ?? ''
  const byUrl = new Map<string, ReviewPr>()
  const add = (search: RawSearch | null | undefined, asked: boolean) => {
    for (const node of search?.nodes ?? []) {
      if (!node) continue
      const pr = parsePr(node, viewer, asked)
      if (!pr) continue
      const known = byUrl.get(pr.url)
      if (!known) byUrl.set(pr.url, pr)
      else if (!known.requestedOfMe && pr.requestedOfMe)
        byUrl.set(pr.url, { ...known, requestedOfMe: pr.requestedOfMe })
    }
  }
  add(res.data.needs, true)
  add(res.data.mine, false)
  add(res.data.merged, false)
  return { viewer, prs: [...byUrl.values()] }
}

// ── the call, cached ───────────────────────────────────────────────────────────

const cache = new Map<string, { at: number; result: ReviewPrsResult }>()
const inflight = new Map<string, Promise<ReviewPrsResult>>()

/** Drop every cached answer (tests). */
export function clearReviewPrsCache(): void {
  cache.clear()
  inflight.clear()
}

/**
 * The account's review PRs, from the computer the user chose for GitHub
 * (`chosenComputerId`), else the caller's default, else another of theirs that can
 * answer (review-gh-computer.ts). A cached answer younger than
 * {@link REVIEW_PRS_CACHE_MS} is served as is (its own `syncedAt`) unless `force`;
 * concurrent askers share one gh call. A poll is a background read (gh-health.ts);
 * `force` (the panel's ↻) always asks gh. Automatic, a computer that fails is passed
 * over at once when the next pick differs (it was just learned to lack `gh.account`).
 */
export async function searchReviewPrs(
  opts: {
    onlyDirect?: boolean
    force?: boolean
    now?: () => number
    chosenComputerId?: string | null
  } = {}
): Promise<ReviewPrsResult> {
  const pick = await ghAccountComputer(opts.chosenComputerId ?? null)
  try {
    return await searchOn(pick, opts)
  } catch (err) {
    if (pick.chosen) throw err
    const next = await ghAccountComputer(opts.chosenComputerId ?? null).catch(() => null)
    if (!next || next.computer.id === pick.computer.id) throw err
    return searchOn(next, opts)
  }
}

async function searchOn(
  pick: GhAccountPick,
  opts: { onlyDirect?: boolean; force?: boolean; now?: () => number }
): Promise<ReviewPrsResult> {
  const now = opts.now ?? Date.now
  const onlyDirect = opts.onlyDirect === true
  const computer = { id: pick.computer.id, name: pick.computer.name }
  const said = (result: ReviewPrsResult): ReviewPrsResult => ({
    ...result,
    computer: {
      ...computer,
      fallbackFrom: pick.fallbackFrom
        ? { name: pick.fallbackFrom.name, reason: pick.fallbackFrom.state }
        : null
    }
  })
  const key = `${computer.id}\0${onlyDirect ? 'direct' : 'all'}`
  const hit = cache.get(key)
  if (!opts.force && hit && now() - hit.at < REVIEW_PRS_CACHE_MS) return said(hit.result)
  const running = inflight.get(key)
  if (running) return said(await running)
  const call = (async () => {
    const at = now()
    const args = reviewSearchArgs(reviewSearchQueries({ onlyDirect, now: new Date(at) }))
    const res = await spawnGhAccount(computer, args, {
      timeout: GH_TIMEOUT_MS,
      background: opts.force !== true
    })
    // gh exits 1 on a GraphQL error but still prints the answer: partial data (one
    // search failed) is used, none at all is the error.
    let json: unknown
    try {
      json = JSON.parse(res.stdout)
    } catch {
      json = undefined
    }
    if (res.status !== 0 && !(json as { data?: unknown } | undefined)?.data) {
      const stderr = res.stderr.trim()
      if (res.status === null && !stderr) throw new Error(`gh CLI not found on ${computer.name}`)
      throw new Error(
        `gh api graphql failed on ${computer.name}: ${stderr || `exit ${res.status}`}`
      )
    }
    const { viewer, prs } = parseReviewSearch(json)
    const result: ReviewPrsResult = {
      prs,
      viewer,
      syncedAt: new Date(at).toISOString(),
      computer
    }
    cache.set(key, { at, result })
    return result
  })().finally(() => inflight.delete(key))
  inflight.set(key, call)
  return said(await call)
}
