/**
 * The review inbox's data: "my pull requests across GitHub" (review-inbox plan, phase 1).
 *
 * One GitHub account's PRs — requested of it, authored by it, merged by it today —
 * fetched by `gh api graphql` on the hub's default computer (`server/review-prs-gh.ts`),
 * parsed into {@link ReviewPr}, and sorted into {@link ReviewSection}s by the one pure
 * rule {@link sectionOf}. Every surface (the Pull requests view panel, the Reviews space
 * block, the task chip) reads the sections from here, so they agree.
 *
 * Pure and client-safe: no Node, no React.
 *
 * @module worktrees/shared/review-prs
 */

/** GitHub's merge-readiness verdict (`PullRequestReviewDecision`); null: none yet. */
export type ReviewDecision = 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED'

/** A PR's checks rolled up: any failure fails, else anything running is pending. */
export type ReviewChecksState = 'SUCCESS' | 'FAILURE' | 'PENDING'

export interface ReviewPrChecks {
  /** Null: the head commit has no checks at all. */
  state: ReviewChecksState | null
  /** Names of the failing checks (check runs and commit statuses), in GitHub's order. */
  failing: string[]
  /** How many checks the head commit has (0 with `state` null). */
  total: number
}

/** One reviewer's latest review (GitHub's `latestReviews`: one per reviewer). */
export interface ReviewPrReview {
  login: string
  state: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED' | 'DISMISSED' | 'PENDING'
  submittedAt: string | null
}

/** A pending review request: a person (or bot), or a team (`org/slug`). */
export interface ReviewPrRequest {
  kind: 'user' | 'team'
  /** A user's login, or a team's `org/slug`. */
  login: string
  /** What to show: the login, or the team's name. */
  name: string
}

/**
 * One PR of the inbox. `url` is GitHub's canonical PR url (the key of the hide store
 * and of a task's `pr_url`); `repository` is `owner/name`.
 */
export interface ReviewPr {
  url: string
  number: number
  title: string
  /** Markdown, as written. */
  body: string
  /** `owner/name`. */
  repository: string
  /** The author's login; null for a deleted account ("ghost"). */
  author: string | null
  isDraft: boolean
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  mergedAt: string | null
  /** Moves on any change (push, review, comment, label): the hide store's version. */
  updatedAt: string
  headRefName: string
  baseRefName: string
  /** From a fork: its head branch says nothing about a local branch. */
  isCrossRepository: boolean
  additions: number
  deletions: number
  changedFiles: number
  reviewDecision: ReviewDecision | null
  checks: ReviewPrChecks
  /** 1-based place in the merge queue; null: not queued. */
  mergeQueuePosition: number | null
  /** Each reviewer's latest review. */
  reviews: ReviewPrReview[]
  /** Pending review requests (people and teams). */
  reviewRequests: ReviewPrRequest[]
  /** The signed-in GitHub account wrote it. */
  viewerIsAuthor: boolean
  /**
   * A review is asked of the signed-in account: of it by name (`direct`), or of a team
   * it is in (`team`). Null: not asked.
   */
  requestedOfMe: 'direct' | 'team' | null
}

/** What `reviews.list` answers. */
/**
 * The computer whose gh reads the review inbox, as the user chose it (per user, on each
 * hub; read by the hub's `reviews.list`). Unset or empty: automatic.
 */
export const REVIEWS_GH_COMPUTER_SETTING = 'reviews_gh_computer_id'

export interface ReviewPrsResult {
  prs: ReviewPr[]
  /** The GitHub account the computer's gh is signed in as. */
  viewer: string
  /** When gh answered (ISO); a cached answer keeps its own time. */
  syncedAt: string
  /** The computer whose gh answered ("via golden-comet"). */
  computer: {
    id: string
    name: string
    /**
     * Automatic choice only: the computer passed over for it — the default, which
     * cannot read GitHub (`reason`), or the user's choice, not connected (`offline`,
     * name unknown). Null/absent (hubs before 0.48): none was.
     */
    fallbackFrom?: {
      name: string | null
      reason: 'needs-update' | 'update-pending' | 'signed-out' | 'offline' | 'ok'
    } | null
  }
}

// ── sections ──────────────────────────────────────────────────────────────────

/**
 * - `needs`   Needs your review: open, a review asked of me (or my team).
 * - `ret`     Returned to you: mine, changes requested.
 * - `ready`   Approved: mine, approved, not queued.
 * - `wait`    Waiting for review: mine, not a draft, no verdict yet.
 * - `drafts`  Drafts: mine, a draft.
 * - `merging` Merging · merged today: in the merge queue, or merged since local midnight.
 */
export type ReviewSection = 'needs' | 'ret' | 'ready' | 'wait' | 'drafts' | 'merging'

/** Every section, in display order. */
export const REVIEW_SECTIONS: readonly ReviewSection[] = [
  'needs',
  'ret',
  'ready',
  'wait',
  'drafts',
  'merging'
]

export const REVIEW_SECTION_LABELS: Readonly<Record<ReviewSection, string>> = {
  needs: 'Needs your review',
  ret: 'Returned to you',
  ready: 'Approved',
  wait: 'Waiting for review',
  drafts: 'Drafts',
  merging: 'Merging · merged today'
}

/** Sections that ask me to act (the yellow count): review it, address it, merge it. */
export const ACTIONABLE_REVIEW_SECTIONS: readonly ReviewSection[] = ['needs', 'ret', 'ready']

export type ReviewTabId = 'review' | 'created'

export interface ReviewTab {
  id: ReviewTabId
  label: string
  sections: readonly ReviewSection[]
}

/** The panel's two tabs and the sections each shows, in order. */
export const REVIEW_TABS: readonly ReviewTab[] = [
  { id: 'review', label: 'To review', sections: ['needs'] },
  { id: 'created', label: 'Created', sections: ['ret', 'ready', 'wait', 'drafts', 'merging'] }
]

/** The tab a section is shown under. */
export function reviewTabOf(section: ReviewSection): ReviewTabId {
  return section === 'needs' ? 'review' : 'created'
}

/** Local midnight of `now`'s day (ms): "merged today" starts here. */
export function localMidnight(now: Date): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
}

/**
 * The section `pr` belongs in, or null when it belongs in none (closed, merged before
 * today, neither mine nor asked of me). First match wins:
 *
 * 1. needs   — open, not mine, a review asked of me (me or my team)
 * 2. merging — mine, open in the merge queue; or mine, merged since local midnight
 * 3. ret     — mine, open, changes requested
 * 4. ready   — mine, open, approved (a queued one matched 1)
 * 5. drafts  — mine, open, a draft
 * 6. wait    — mine, open, not a draft, review required or no verdict yet
 */
export function sectionOf(pr: ReviewPr, now: Date = new Date()): ReviewSection | null {
  if (pr.state === 'MERGED') {
    if (!pr.viewerIsAuthor || !pr.mergedAt) return null
    const merged = Date.parse(pr.mergedAt)
    return Number.isFinite(merged) && merged >= localMidnight(now) ? 'merging' : null
  }
  if (pr.state !== 'OPEN') return null
  if (!pr.viewerIsAuthor) return pr.requestedOfMe ? 'needs' : null
  if (pr.mergeQueuePosition !== null) return 'merging'
  if (pr.reviewDecision === 'CHANGES_REQUESTED') return 'ret'
  if (pr.reviewDecision === 'APPROVED') return 'ready'
  if (pr.isDraft) return 'drafts'
  return 'wait'
}

// ── hide until it changes ───────────────────────────────────────────────────────

/** PR url → its `updatedAt` when it was hidden. */
export type ReviewHidden = Readonly<Record<string, string>>

/** Hidden while it has not changed since it was hidden. */
export function isReviewPrHidden(
  hidden: ReviewHidden,
  pr: Pick<ReviewPr, 'url' | 'updatedAt'>
): boolean {
  return hidden[pr.url] === pr.updatedAt
}

/**
 * The hide entries still worth keeping, given the PRs just fetched: one whose PR
 * changed (it shows again) is dropped. One whose PR is not in this answer is kept — it
 * may only be filtered out ("Only requests to me") — up to the newest
 * {@link REVIEW_HIDDEN_MAX}. Null: nothing to drop (keep the same object).
 */
export function pruneReviewHidden(
  hidden: ReviewHidden,
  prs: readonly Pick<ReviewPr, 'url' | 'updatedAt'>[]
): Record<string, string> | null {
  const live = new Map(prs.map((p) => [p.url, p.updatedAt]))
  const entries = Object.entries(hidden)
  const kept = entries.filter(([url, at]) => {
    const now = live.get(url)
    return now === undefined || now === at
  })
  const capped = kept.length > REVIEW_HIDDEN_MAX ? kept.slice(-REVIEW_HIDDEN_MAX) : kept
  return capped.length === entries.length ? null : Object.fromEntries(capped)
}

/** Most hide entries kept (the oldest go first). */
export const REVIEW_HIDDEN_MAX = 500

// ── repo → project ────────────────────────────────────────────────────────────

/**
 * `owner/name` of a GitHub remote url (https, ssh, `git@` scp form; `.git` optional),
 * lower-cased, or null for anything else (another host, a local path).
 */
export function githubRepoOfRemote(url: string | null | undefined): string | null {
  if (!url) return null
  const m = url
    .trim()
    .match(
      /^(?:(?:https?|ssh|git):\/\/(?:[^@/]+@)?github\.com(?::\d+)?\/|git@github\.com:)([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i
    )
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : null
}
