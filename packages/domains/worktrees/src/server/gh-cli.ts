import type {
  GhPullRequest,
  GhPrComment,
  GhPrTimelineEvent,
  CreatePrInput,
  CreatePrResult,
  MergePrInput,
  EditPrCommentInput,
  GhPrDetail,
  GhPrDetailRead,
  GhPrCheck,
  GhPrCheckState,
  GhPrReviewer,
  GhPrViewerReview,
  GhPrPendingReview,
  GhPrDetailCommit,
  GhPrReviewThread,
  GhPrFileState,
  GhPrReviewEvent,
  SubmitPrReviewInput,
  PrThreadInput,
  AddPrLineCommentInput,
  MergeStrategy
} from '../shared/types'
import { refuseNoComputer } from '@slayzone/platform/hub-switch-refusal'
import { recordDiagnosticEvent } from '@slayzone/diagnostics/server'
import { isGhSignedOut, runGhChecked } from './gh-health'
import {
  pickGhAccountComputer,
  type GhAccountCandidate,
  type GhAccountPick,
  type GhComputerState
} from './review-gh-computer'

const GH_PR_JSON_FIELDS =
  'number,title,body,url,state,headRefName,baseRefName,isCrossRepository,isDraft,author,createdAt,reviewDecision,statusCheckRollup'

/**
 * Where `gh` actually runs.
 *
 * Injectable because `gh` authenticates as whoever owns the machine it runs on:
 * executing it here meant the PR panel spoke as the HUB while the agent pushed as
 * the COMPUTER — two identities for one repository, only one of them holding
 * credentials. The hub injects a routed executor so the process lands on the
 * computer; the eleven typed functions below, and all their JSON parsing, are
 * untouched.
 *
 * ONE seam rather than eleven routed functions: this is already the single
 * chokepoint every one of them goes through.
 */
export interface GhExecutor {
  (
    args: string[],
    opts: GhExecOpts
  ): Promise<{ status: number | null; stdout: string; stderr: string }>
}

export interface GhExecOpts {
  cwd?: string
  timeout?: number
  stdin?: string
  /**
   * A read nobody clicked for (a poll, the hub's PR watcher): refused at once while
   * that computer's gh is known not signed in, and refused (typed) when gh says so
   * (gh-health.ts). Explicit actions leave it unset: they always run gh.
   */
  background?: boolean
}

/** This machine has no `gh` on its login-shell PATH. */
export class GhNotFoundError extends Error {
  constructor() {
    super('gh CLI not found')
    this.name = 'GhNotFoundError'
  }
}

/** No executor wired: `gh` has nowhere to run — the hub never runs it itself. */
const noComputer: GhExecutor = async () => refuseNoComputer({ op: 'gh' })

let ghExecutor: GhExecutor = noComputer

/**
 * Point every gh call at a computer. Called by the hub composition once the computer
 * gateway exists; null = none ("connect a computer").
 */
export function setGhExecutor(executor: GhExecutor | null): void {
  ghExecutor = executor ?? noComputer
}

/** A computer an account-level `gh` call runs on. */
export interface GhAccountComputer {
  id: string
  /** Its display name ("via golden-comet"). */
  name: string
}

/** What transport knows of a candidate's gh.account; gh-health adds `signed-out`. */
export type GhAccountTransportState = Exclude<GhComputerState, 'signed-out'>

/**
 * Where an ACCOUNT-LEVEL `gh` call runs: one about the GitHub account, not a checkout
 * (`gh api graphql` search across every repo — the review inbox). It names no task or
 * project, so it has no path scope: it runs on one of the caller's computers (the
 * user's choice, else their default, else another that can — review-gh-computer.ts),
 * in that computer's home folder. The computer admits only `gh api` there
 * (`gh.account`), never a repo command.
 *
 * Two steps, so a caller can key a cache by the computer (its gh is its account)
 * before it spends a call.
 */
export interface GhAccountRoute {
  /**
   * The caller's connected computers (with login: their own), the default flagged,
   * each with what the hub knows of its `gh.account`: `needs-update` (its SlayZone
   * predates it), `update-pending` (only maintenance is served until it reconnects).
   */
  candidates(): Promise<
    Array<{ id: string; name: string; isDefault: boolean; state: GhAccountTransportState }>
  >
  /** Run `gh api …` on `computerId`, in its home folder. */
  exec(
    computerId: string,
    args: string[],
    opts: { timeout?: number; background?: boolean }
  ): Promise<{ status: number | null; stdout: string; stderr: string }>
}

const noAccountRoute: GhAccountRoute = {
  candidates: async () => [],
  exec: async () => refuseNoComputer({ op: 'gh' })
}

let ghAccountRoute: GhAccountRoute = noAccountRoute

/** Point account-level gh calls at the caller's computers; null = none. */
export function setGhAccountRoute(route: GhAccountRoute | null): void {
  ghAccountRoute = route ?? noAccountRoute
}

/** The caller's computers for account-level gh, with what is known of each one's gh. */
export async function ghAccountCandidates(): Promise<GhAccountCandidate[]> {
  return (await ghAccountRoute.candidates()).map((c) =>
    c.state === 'ok' && isGhSignedOut(c.id) ? { ...c, state: 'signed-out' } : c
  )
}

/**
 * The computer account-level gh calls of this request run on: `chosenId` when it is one
 * of the caller's connected computers, else automatic (review-gh-computer.ts). Refuses
 * with "connect a computer" when there is none — the hub never runs gh itself — and
 * with {@link GhComputerUnavailableError} when none can answer.
 */
export async function ghAccountComputer(chosenId: string | null = null): Promise<GhAccountPick> {
  const pick = pickGhAccountComputer(await ghAccountCandidates(), chosenId)
  if (!pick) refuseNoComputer({ op: 'gh' })
  return pick
}

/**
 * Run an account-level `gh api …` (no checkout) on `computer`. A `background` read (a
 * poll) is refused at once while its gh is known signed out (gh-health.ts).
 */
export async function spawnGhAccount(
  computer: GhAccountComputer,
  args: string[],
  opts: { timeout?: number; background?: boolean } = {}
) {
  const background = opts.background === true
  return runGhChecked({ id: computer.id, name: async () => computer.name }, background, () =>
    ghAccountRoute.exec(computer.id, args, { ...opts, background })
  )
}

/** Run `gh` through the executor. Exported for gh-backed modules beside this one (pr-merge-done-gh). */
export async function spawnGh(args: string[], opts: GhExecOpts = {}) {
  return ghExecutor(args, opts)
}

interface RawGhPr {
  number: number
  title: string
  body: string
  url: string
  state: string
  headRefName: string
  baseRefName: string
  isCrossRepository?: boolean
  isDraft: boolean
  author: { login: string }
  createdAt: string
  reviewDecision?: string
  statusCheckRollup?: Array<{ state: string }> | string
}

function parseGhPr(pr: RawGhPr): GhPullRequest {
  // statusCheckRollup from gh can be an array of check objects or a string
  let checkStatus: GhPullRequest['statusCheckRollup'] = ''
  if (Array.isArray(pr.statusCheckRollup)) {
    const states = pr.statusCheckRollup.map((c) => c.state)
    if (states.some((s) => s === 'FAILURE' || s === 'ERROR')) checkStatus = 'FAILURE'
    else if (states.some((s) => s === 'PENDING' || s === 'EXPECTED')) checkStatus = 'PENDING'
    else if (states.length > 0) checkStatus = 'SUCCESS'
  } else if (typeof pr.statusCheckRollup === 'string' && pr.statusCheckRollup) {
    const s = pr.statusCheckRollup.toUpperCase()
    if (s === 'FAILURE' || s === 'ERROR') checkStatus = 'FAILURE'
    else if (s === 'PENDING' || s === 'EXPECTED') checkStatus = 'PENDING'
    else if (s === 'SUCCESS') checkStatus = 'SUCCESS'
  }

  return {
    number: pr.number,
    title: pr.title,
    body: pr.body ?? '',
    url: pr.url,
    state: pr.state as GhPullRequest['state'],
    headRefName: pr.headRefName,
    baseRefName: pr.baseRefName,
    isCrossRepository: pr.isCrossRepository ?? false,
    isDraft: pr.isDraft,
    author: pr.author.login,
    createdAt: pr.createdAt,
    reviewDecision: (pr.reviewDecision as GhPullRequest['reviewDecision']) || '',
    statusCheckRollup: checkStatus
  }
}

/**
 * Whether `gh` exists on the machine that would run it for `repoPath` — through the
 * same executor every other gh call takes, so a checkout on a computer is answered by
 * that computer, not by the hub. A computer without gh reports a spawn failure
 * (status null); this machine without gh throws {@link GhNotFoundError}. A refused
 * local exec (processes off, no computer) still propagates.
 */
export async function checkGhInstalled(repoPath: string): Promise<boolean> {
  try {
    const result = await spawnGh(['--version'], { cwd: repoPath })
    return result.status === 0
  } catch (err) {
    if (err instanceof GhNotFoundError) return false
    throw err
  }
}

export async function listOpenPrs(repoPath: string): Promise<GhPullRequest[]> {
  const result = await spawnGh(
    ['pr', 'list', '--json', GH_PR_JSON_FIELDS, '--state', 'open', '--limit', '50'],
    { cwd: repoPath }
  )

  if (result.status !== 0) {
    const stderr = result.stderr?.trim() || ''
    if (stderr.includes('no git remotes found')) return []
    throw new Error(`gh pr list failed: ${stderr}`)
  }
  const parsed = JSON.parse(result.stdout) as RawGhPr[]
  return parsed.map(parseGhPr)
}

export async function getPrByUrl(repoPath: string, url: string): Promise<GhPullRequest | null> {
  const match = url.match(/\/pull\/(\d+)/)
  if (!match) return null

  // A full URL names its own repo (a chip may point at another repo than `repoPath`'s);
  // a bare `/pull/N` is the checkout's.
  const which = /^https?:\/\//.test(url) ? url : match[1]
  const result = await spawnGh(['pr', 'view', which, '--json', GH_PR_JSON_FIELDS], {
    cwd: repoPath
  })

  if (result.status !== 0) return null
  return parseGhPr(JSON.parse(result.stdout))
}

/**
 * gh's answers that mean "this checkout has no PR" — as opposed to "gh couldn't
 * find out" (auth, network, rate limit), which must throw so the client keeps the
 * last PR it showed instead of blinking it away.
 */
const NO_PR_FOR_CHECKOUT = [
  /no pull requests found/i,
  // Detached HEAD / not on a branch.
  /could not determine current branch/i,
  /not on any branch/i,
  // Not a GitHub repo at all.
  /no git remotes found/i,
  /none of the git remotes .* point to a known GitHub host/i
]

/**
 * The PR for whatever branch is checked out at `checkoutPath`, resolved by gh itself
 * (`gh pr view` with no argument). gh derives the head from the branch's push
 * target (`@{push}`), so a PR opened from a fork resolves to `owner:branch`
 * rather than matching any same-named branch, and when one branch has several PRs
 * it prefers the open one. A manually linked `pr_url` always overrides this.
 *
 * `branch` is not passed to gh (that would lose the fork resolution above); it
 * keys the client cache so a branch switch can never be served the old PR.
 *
 * Null = no PR. Throws when gh failed for any other reason.
 */
export async function getPrForCheckout(
  checkoutPath: string,
  _branch: string
): Promise<GhPullRequest | null> {
  // A poll (useBranchPr): a background read — refused at once while this computer's
  // gh is known not signed in (gh-health.ts), rather than a `gh pr view` per tick.
  const result = await spawnGh(['pr', 'view', '--json', GH_PR_JSON_FIELDS], {
    cwd: checkoutPath,
    background: true
  })
  if (result.status === 0) return parseGhPr(JSON.parse(result.stdout))
  const stderr = result.stderr?.trim() ?? ''
  if (NO_PR_FOR_CHECKOUT.some((re) => re.test(stderr))) return null
  // Logged on its own event so a gh release that rewords a "no PR" answer shows up
  // here (one line to add above) rather than as a PR that silently never appears.
  recordDiagnosticEvent({
    level: 'warn',
    source: 'gh',
    event: 'gh.pr_for_checkout_unrecognized',
    message: stderr || `gh pr view exited ${result.status ?? 'without starting'}`,
    payload: { cwd: checkoutPath, exitCode: result.status }
  })
  throw new Error(`gh pr view failed: ${stderr || `exit ${result.status ?? 'spawn failure'}`}`)
}

/**
 * `ensurePushed`: publish the branch first — the routed `ensureBranchPushed` op (it
 * runs on the checkout's computer).
 */
export async function createPr(
  input: CreatePrInput,
  ensurePushed: (repoPath: string) => Promise<void>
): Promise<CreatePrResult> {
  await ensurePushed(input.repoPath)

  const args = [
    'pr',
    'create',
    '--title',
    input.title,
    '--body',
    input.body,
    '--base',
    input.baseBranch
  ]
  if (input.draft) args.push('--draft')

  const result = await spawnGh(args, { cwd: input.repoPath, timeout: 30000 })

  if (result.status !== 0) {
    const stderr = result.stderr?.trim() || 'Unknown error'
    throw new Error(`gh pr create failed: ${stderr}`)
  }

  const url = result.stdout.trim()
  const match = url.match(/\/pull\/(\d+)/)
  const number = match ? parseInt(match[1], 10) : 0

  return { url, number }
}

export async function getPrComments(
  repoPath: string,
  prNumber: number
): Promise<GhPrTimelineEvent[]> {
  // All three at once. The REST paths name the repo by gh's `{owner}/{repo}`
  // placeholders (filled from the checkout, as `gh pr view` resolves it) — no
  // `gh repo view` round trip before them.
  const apiCalls = [
    spawnGh(['pr', 'view', String(prNumber), '--json', 'comments,reviews,commits'], {
      cwd: repoPath
    }),
    // Review file comments + review numeric IDs (for matching)
    spawnGh(
      [
        'api',
        `repos/{owner}/{repo}/pulls/${prNumber}/comments`,
        '--jq',
        '[.[] | {path, review_id: .pull_request_review_id}]'
      ],
      { cwd: repoPath }
    ),
    spawnGh(
      [
        'api',
        `repos/{owner}/{repo}/pulls/${prNumber}/reviews`,
        '--jq',
        '[.[] | {id, submitted_at}]'
      ],
      { cwd: repoPath }
    )
  ] as const

  const [result, reviewFilesResult, restReviewsResult] = await Promise.all(apiCalls)

  if (result.status !== 0) return []

  const data = JSON.parse(result.stdout) as {
    comments: Array<{
      id: string
      author: { login: string }
      body: string
      createdAt: string
    }>
    reviews: Array<{
      id: string
      author: { login: string }
      body: string
      state: string
      submittedAt: string
    }>
    commits: Array<{
      oid: string
      messageHeadline: string
      committedDate: string
      authors: Array<{ login?: string; name?: string }>
    }>
  }

  // Build review_id → unique file paths map
  const reviewFileMap = new Map<number, string[]>()
  if (reviewFilesResult.status === 0 && reviewFilesResult.stdout) {
    try {
      const fileComments = JSON.parse(reviewFilesResult.stdout) as Array<{
        path: string
        review_id: number
      }>
      for (const fc of fileComments) {
        const files = reviewFileMap.get(fc.review_id) ?? []
        if (!files.includes(fc.path)) files.push(fc.path)
        reviewFileMap.set(fc.review_id, files)
      }
    } catch {
      /* ignore parse errors */
    }
  }

  // Map review submittedAt → numeric REST ID for matching with file comments
  let reviewIdBySubmittedAt = new Map<string, number>()
  if (restReviewsResult.status === 0 && restReviewsResult.stdout) {
    try {
      const parsed = JSON.parse(restReviewsResult.stdout) as Array<{
        id: number
        submitted_at: string
      }>
      reviewIdBySubmittedAt = new Map(parsed.map((r) => [r.submitted_at, r.id]))
    } catch {
      /* ignore */
    }
  }

  const events: GhPrTimelineEvent[] = []

  for (const c of data.comments ?? []) {
    events.push({
      id: c.id,
      author: c.author.login,
      body: c.body,
      createdAt: c.createdAt,
      type: 'comment'
    })
  }

  for (const r of data.reviews ?? []) {
    const numericId = reviewIdBySubmittedAt.get(r.submittedAt)
    const reviewFiles = numericId ? reviewFileMap.get(numericId) : undefined

    if (!r.body?.trim()) {
      events.push({
        id: r.id,
        author: r.author.login,
        body: '',
        createdAt: r.submittedAt,
        type: 'review',
        reviewState: r.state as GhPrComment['reviewState'],
        reviewFiles
      })
      continue
    }
    events.push({
      id: r.id,
      author: r.author.login,
      body: r.body,
      createdAt: r.submittedAt,
      type: 'review',
      reviewState: r.state as GhPrComment['reviewState'],
      reviewFiles
    })
  }

  for (const c of data.commits ?? []) {
    const author = c.authors?.[0]
    events.push({
      type: 'commit',
      oid: c.oid,
      messageHeadline: c.messageHeadline,
      author: author?.login || author?.name || 'unknown',
      createdAt: c.committedDate
    })
  }

  // Sort chronologically
  events.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
  return events
}

export async function addPrComment(
  repoPath: string,
  prNumber: number,
  body: string
): Promise<void> {
  const result = await spawnGh(['pr', 'comment', String(prNumber), '--body', body], {
    cwd: repoPath,
    timeout: 15000
  })

  if (result.status !== 0) {
    const stderr = result.stderr?.trim() || 'Unknown error'
    throw new Error(`gh pr comment failed: ${stderr}`)
  }
}

export async function mergePr(input: MergePrInput): Promise<void> {
  const args = ['pr', 'merge', String(input.prNumber), `--${input.strategy}`]
  if (input.deleteBranch) args.push('--delete-branch')
  if (input.auto) args.push('--auto')

  const result = await spawnGh(args, { cwd: input.repoPath, timeout: 30000 })

  if (result.status !== 0) {
    const stderr = result.stderr?.trim() || 'Unknown error'
    throw new Error(`gh pr merge failed: ${stderr}`)
  }
}

export async function getPrDiff(repoPath: string, prNumber: number): Promise<string> {
  const result = await spawnGh(['pr', 'diff', String(prNumber)], { cwd: repoPath, timeout: 30000 })

  if (result.status !== 0) {
    const stderr = result.stderr?.trim() || 'Unknown error'
    throw new Error(`gh pr diff failed: ${stderr}`)
  }
  return result.stdout
}

// Cache gh user per session
let cachedGhUser: string | null = null

export async function getGhUser(repoPath: string): Promise<string> {
  if (cachedGhUser) return cachedGhUser
  const result = await spawnGh(['api', 'user', '--jq', '.login'], { cwd: repoPath })
  if (result.status !== 0) {
    const stderr = result.stderr?.trim() || 'Unknown error'
    throw new Error(`gh api user failed: ${stderr}`)
  }
  cachedGhUser = result.stdout.trim()
  return cachedGhUser
}

async function getRepoOwnerAndName(repoPath: string): Promise<{ owner: string; repo: string }> {
  const result = await spawnGh(['repo', 'view', '--json', 'owner,name'], { cwd: repoPath })
  if (result.status !== 0) {
    const stderr = result.stderr?.trim() || 'Unknown error'
    throw new Error(`gh repo view failed: ${stderr}`)
  }
  const data = JSON.parse(result.stdout) as { owner: { login: string }; name: string }
  return { owner: data.owner.login, repo: data.name }
}

export async function editPrComment(input: EditPrCommentInput): Promise<void> {
  const { owner, repo } = await getRepoOwnerAndName(input.repoPath)
  const result = await spawnGh(
    [
      'api',
      `repos/${owner}/${repo}/issues/comments/${input.commentId}`,
      '-X',
      'PATCH',
      '-f',
      `body=${input.body}`
    ],
    { cwd: input.repoPath, timeout: 15000 }
  )

  if (result.status !== 0) {
    const stderr = result.stderr?.trim() || 'Unknown error'
    throw new Error(`Edit comment failed: ${stderr}`)
  }
}

// --- PR detail: the PR panel's one rich read, and its mutations ---

/** gh's own diff calls get the same allowance: a large PR is a large payload. */
const GH_LONG_TIMEOUT = 30000
/** GitHub lists at most 250 commits for a PR (REST and GraphQL alike). */
const MAX_PR_COMMITS = 250

type GraphqlVar = string | number | boolean

/**
 * `gh api graphql`. String variables go as `-f` (a literal string: a body that starts
 * with `@` or looks like a number stays text); numbers and booleans as `-F` (typed).
 * `repo` adds `-F owner={owner} -F name={repo}`: gh fills those placeholders from the
 * checkout's repository, the same one `gh pr view` resolves.
 *
 * GraphQL reports some failures with exit 0 and an `errors` array (and partial
 * `data`): that is a failure here too, never a half-answer.
 */
async function ghGraphql<T>(
  repoPath: string,
  query: string,
  vars: Record<string, GraphqlVar>,
  opts: { repo?: boolean } = {}
): Promise<T> {
  const args = ['api', 'graphql', '-f', `query=${query}`]
  if (opts.repo) args.push('-F', 'owner={owner}', '-F', 'name={repo}')
  for (const [key, value] of Object.entries(vars)) {
    args.push(typeof value === 'string' ? '-f' : '-F', `${key}=${value}`)
  }
  const result = await spawnGh(args, { cwd: repoPath, timeout: GH_LONG_TIMEOUT })

  let parsed: { data?: T | null; errors?: Array<{ message?: string }> } | null = null
  try {
    parsed = JSON.parse(result.stdout)
  } catch {
    /* not JSON: stderr says why */
  }
  const errors = (parsed?.errors ?? []).map((e) => e.message || 'unknown error')
  if (result.status !== 0 || errors.length > 0) {
    const why =
      errors.length > 0
        ? errors.join('; ')
        : result.stderr?.trim() || `exit ${result.status ?? 'spawn failure'}`
    throw new Error(`gh api graphql failed: ${why}`)
  }
  if (!parsed?.data) throw new Error('gh api graphql failed: no data in the response')
  return parsed.data
}

/** A PR number as gh's positional argument: never a flag, never a path segment. */
function assertPrNumber(prNumber: number): void {
  if (!Number.isInteger(prNumber) || prNumber <= 0) {
    throw new Error(`invalid PR number: ${String(prNumber)}`)
  }
}

interface RawPageInfo {
  hasNextPage: boolean
  endCursor: string | null
}
interface RawConnection<T> {
  pageInfo?: RawPageInfo
  nodes?: Array<T | null> | null
}

interface RawCheckRun {
  __typename: 'CheckRun'
  name: string
  status: string
  conclusion: string | null
  startedAt: string | null
  completedAt: string | null
  detailsUrl: string | null
  checkSuite?: { workflowRun?: { workflow?: { name?: string | null } | null } | null } | null
}
interface RawStatusContext {
  __typename: 'StatusContext'
  context: string
  state: string
  targetUrl: string | null
  createdAt: string | null
}
type RawCheckContext = RawCheckRun | RawStatusContext | { __typename: string }

interface RawRollup {
  state: string | null
  contexts?: RawConnection<RawCheckContext>
}

interface RawDetailCommit {
  commit: {
    oid: string
    abbreviatedOid: string
    messageHeadline: string
    messageBody: string
    committedDate: string
    additions: number
    deletions: number
    parents?: { nodes?: Array<{ oid: string } | null> | null } | null
    author?: { name?: string | null; user?: { login: string } | null } | null
  }
}

interface RawThreadComment {
  id: string
  databaseId: number
  author: { login: string } | null
  body: string
  createdAt: string
  /** PENDING = a draft in the viewer's unsent review. */
  state?: string | null
}

interface RawThread {
  id: string
  isResolved: boolean
  isOutdated: boolean
  path: string
  line: number | null
  originalLine: number | null
  startLine: number | null
  diffSide: 'LEFT' | 'RIGHT'
  comments?: { nodes?: Array<RawThreadComment | null> | null } | null
}

interface RawFile {
  path: string
  additions: number
  deletions: number
  viewerViewedState: GhPrFileState['viewed']
}

type RawRequestedReviewer =
  | { __typename: 'Team'; name: string; slug?: string; combinedSlug?: string }
  | { __typename: 'User' | 'Bot' | 'Mannequin'; login: string }

interface RawPrDetailNode {
  id: string
  number: number
  title: string
  body: string | null
  url: string
  state: string
  headRefName: string
  headRefOid: string
  baseRefName: string
  isCrossRepository: boolean
  isDraft: boolean
  author: { login: string } | null
  createdAt: string
  reviewDecision: string | null
  additions: number
  deletions: number
  changedFiles: number
  mergeable: GhPrDetail['mergeable']
  mergeStateStatus: GhPrDetail['mergeStateStatus']
  autoMergeRequest: { mergeMethod: string; enabledBy: { login: string } | null } | null
  labels?: { nodes?: Array<{ name: string } | null> | null } | null
  reviewRequests?: {
    nodes?: Array<{ requestedReviewer: RawRequestedReviewer | null } | null> | null
  } | null
  latestReviews?: {
    nodes?: Array<{
      author: { login: string } | null
      state: string
      /** The head the review was submitted on. */
      commit?: { oid: string } | null
      submittedAt?: string | null
    } | null> | null
  } | null
  /** `reviews(states: PENDING)`: only the viewer's own is ever visible. */
  pendingReview?: {
    nodes?: Array<{
      id: string
      author: { login: string } | null
      commit?: { oid: string } | null
      comments?: { totalCount: number } | null
    } | null> | null
  } | null
  /** `commits(last: 1)`: the head commit, whose checks the PR shows. */
  headCommit?: {
    nodes?: Array<{ commit: { statusCheckRollup: RawRollup | null } } | null> | null
  } | null
  commits?: RawConnection<RawDetailCommit>
  reviewThreads?: RawConnection<RawThread>
  files?: RawConnection<RawFile>
}

/** `data` of the PrDetail query, follow-up pages already folded in. */
export interface RawGhPrDetailData {
  viewer?: { login: string } | null
  repository?: { pullRequest?: RawPrDetailNode | null } | null
}

const PAGE_INFO = 'pageInfo { hasNextPage endCursor }'
const CHECK_FIELDS = `__typename
  ... on CheckRun {
    name status conclusion startedAt completedAt detailsUrl
    checkSuite { workflowRun { workflow { name } } }
  }
  ... on StatusContext { context state targetUrl createdAt }`
const COMMIT_FIELDS = `commit {
  oid abbreviatedOid messageHeadline messageBody committedDate additions deletions
  parents(first: 1) { nodes { oid } }
  author { name user { login } }
}`
const THREAD_FIELDS = `id isResolved isOutdated path line originalLine startLine diffSide
  comments(first: 100) { nodes { id databaseId author { login } body createdAt state } }`
const FILE_FIELDS = 'path additions deletions viewerViewedState'

const PR_DETAIL_QUERY = `query PrDetail($owner: String!, $name: String!, $number: Int!) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      id number title body url state headRefName headRefOid baseRefName
      isCrossRepository isDraft author { login } createdAt reviewDecision
      additions deletions changedFiles mergeable mergeStateStatus
      autoMergeRequest { mergeMethod enabledBy { login } }
      labels(first: 100) { nodes { name } }
      reviewRequests(first: 100) {
        nodes {
          requestedReviewer {
            __typename
            ... on User { login }
            ... on Bot { login }
            ... on Mannequin { login }
            ... on Team { name slug combinedSlug }
          }
        }
      }
      latestReviews(first: 100) { nodes { author { login } state commit { oid } submittedAt } }
      pendingReview: reviews(states: [PENDING], first: 5) {
        nodes { id author { login } commit { oid } comments { totalCount } }
      }
      headCommit: commits(last: 1) {
        nodes { commit { statusCheckRollup { state contexts(first: 100) { ${PAGE_INFO} nodes { ${CHECK_FIELDS} } } } } }
      }
      commits(first: 100) { ${PAGE_INFO} nodes { ${COMMIT_FIELDS} } }
      reviewThreads(first: 100) { ${PAGE_INFO} nodes { ${THREAD_FIELDS} } }
      files(first: 100) { ${PAGE_INFO} nodes { ${FILE_FIELDS} } }
    }
  }
}`

/** A follow-up page of one of the PR's connections, after `$cursor`. */
const prPageQuery = (name: string, connection: string) =>
  `query ${name}($owner: String!, $name: String!, $number: Int!, $cursor: String!) {
  repository(owner: $owner, name: $name) { pullRequest(number: $number) { ${connection} } }
}`

interface PageSpec<T> {
  query: string
  pick: (pr: RawPrDetailNode) => RawConnection<T> | undefined
}
const THREADS_PAGE: PageSpec<RawThread> = {
  query: prPageQuery(
    'PrReviewThreadsPage',
    `reviewThreads(first: 100, after: $cursor) { ${PAGE_INFO} nodes { ${THREAD_FIELDS} } }`
  ),
  pick: (pr) => pr.reviewThreads
}
const FILES_PAGE: PageSpec<RawFile> = {
  query: prPageQuery(
    'PrFilesPage',
    `files(first: 100, after: $cursor) { ${PAGE_INFO} nodes { ${FILE_FIELDS} } }`
  ),
  pick: (pr) => pr.files
}
const COMMITS_PAGE: PageSpec<RawDetailCommit> = {
  query: prPageQuery(
    'PrCommitsPage',
    `commits(first: 100, after: $cursor) { ${PAGE_INFO} nodes { ${COMMIT_FIELDS} } }`
  ),
  pick: (pr) => pr.commits
}
const CHECK_CONTEXTS_PAGE: PageSpec<RawCheckContext> = {
  query: prPageQuery(
    'PrCheckContextsPage',
    `headCommit: commits(last: 1) { nodes { commit { statusCheckRollup {
      contexts(first: 100, after: $cursor) { ${PAGE_INFO} nodes { ${CHECK_FIELDS} } }
    } } } }`
  ),
  pick: (pr) => pr.headCommit?.nodes?.[0]?.commit.statusCheckRollup?.contexts
}

const BEHIND_BY_QUERY = `query PrBehindBy($owner: String!, $name: String!, $number: Int!, $head: String!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) { baseRef { compare(headRef: $head) { behindBy } } }
  }
}`

/**
 * Every node of a connection: the first page as read, then `after` cursors until
 * the last page (or `cap` nodes). A failing page fails the read — a silently short
 * thread or file list would look complete.
 */
async function followPages<T>(
  repoPath: string,
  prNumber: number,
  first: RawConnection<T> | undefined,
  spec: PageSpec<T>,
  cap = Number.POSITIVE_INFINITY
): Promise<RawConnection<T>> {
  const nodes = [...(first?.nodes ?? [])]
  let info = first?.pageInfo
  while (info?.hasNextPage && info.endCursor && nodes.length < cap) {
    const data = await ghGraphql<RawGhPrDetailData>(
      repoPath,
      spec.query,
      { number: prNumber, cursor: info.endCursor },
      { repo: true }
    )
    const pr = data.repository?.pullRequest
    const next = pr ? spec.pick(pr) : undefined
    if (!next || next.pageInfo?.endCursor === info.endCursor) break
    nodes.push(...(next.nodes ?? []))
    info = next.pageInfo
  }
  return { pageInfo: { hasNextPage: false, endCursor: null }, nodes: nodes.slice(0, cap) }
}

/**
 * Commits the head is behind its base, by the base repo's compare of the head ref.
 * Its own read, so the panel never waits on it. Not for a fork head (its branch is
 * not a ref of the base repo; a same-named one would answer wrongly) — the caller
 * skips those. Best-effort: a missing head ref (deleted branch) or any other failure
 * is "unknown" (null), never a failed panel.
 */
export async function getPrBehindBy(
  repoPath: string,
  prNumber: number,
  headRefName: string
): Promise<number | null> {
  assertPrNumber(prNumber)
  try {
    const data = await ghGraphql<{
      repository?: {
        pullRequest?: { baseRef?: { compare?: { behindBy?: number } | null } | null } | null
      } | null
    }>(repoPath, BEHIND_BY_QUERY, { number: prNumber, head: headRefName }, { repo: true })
    const behindBy = data.repository?.pullRequest?.baseRef?.compare?.behindBy
    return typeof behindBy === 'number' ? behindBy : null
  } catch {
    return null
  }
}

/** CheckRun conclusion and StatusContext state → one vocabulary. */
const CHECK_STATE: Record<string, GhPrCheckState> = {
  SUCCESS: 'SUCCESS',
  FAILURE: 'FAILURE',
  ERROR: 'FAILURE',
  TIMED_OUT: 'FAILURE',
  ACTION_REQUIRED: 'FAILURE',
  STARTUP_FAILURE: 'FAILURE',
  SKIPPED: 'SKIPPED',
  NEUTRAL: 'NEUTRAL',
  CANCELLED: 'CANCELLED',
  STALE: 'CANCELLED',
  PENDING: 'PENDING',
  EXPECTED: 'PENDING'
}

function parseCheck(node: RawCheckContext | null): GhPrCheck | null {
  if (!node) return null
  if (node.__typename === 'CheckRun') {
    const run = node as RawCheckRun
    // Not completed (queued, in progress, waiting, …) = still to come.
    const state =
      run.status === 'COMPLETED' ? (CHECK_STATE[run.conclusion ?? ''] ?? 'NEUTRAL') : 'PENDING'
    return {
      name: run.name,
      workflow: run.checkSuite?.workflowRun?.workflow?.name ?? undefined,
      state,
      startedAt: run.startedAt ?? null,
      completedAt: run.completedAt ?? null,
      url: run.detailsUrl ?? null
    }
  }
  if (node.__typename === 'StatusContext') {
    const status = node as RawStatusContext
    const state = CHECK_STATE[status.state] ?? 'PENDING'
    // A status carries one timestamp: when its current state was posted.
    return {
      name: status.context,
      workflow: undefined,
      state,
      startedAt: status.createdAt ?? null,
      completedAt: state === 'PENDING' ? null : (status.createdAt ?? null),
      url: status.targetUrl ?? null
    }
  }
  return null
}

const REVIEW_STATES = new Set<string>(['APPROVED', 'CHANGES_REQUESTED', 'COMMENTED', 'DISMISSED'])

/**
 * Reviewers: everyone with a submitted latest review (that review's state), then every
 * requested reviewer with none yet (REQUESTED). A reviewer requested again after
 * reviewing is awaited again: REQUESTED, in their place in the list (as on GitHub). The
 * PR author's own "review" is their thread replies, not a review of their PR; a
 * PENDING review is an unsent draft.
 */
function parseReviewers(pr: RawPrDetailNode): GhPrReviewer[] {
  const out: GhPrReviewer[] = []
  const reviewed = new Set<string>()
  const requested = new Set<string>()
  const author = pr.author?.login
  const requestedUsers = new Set(
    (pr.reviewRequests?.nodes ?? []).flatMap((r) => {
      const who = r?.requestedReviewer
      return who && who.__typename !== 'Team' && who.login ? [who.login] : []
    })
  )
  for (const review of pr.latestReviews?.nodes ?? []) {
    const login = review?.author?.login
    if (!review || !login || login === author || !REVIEW_STATES.has(review.state)) continue
    if (reviewed.has(login)) continue
    reviewed.add(login)
    const state = requestedUsers.has(login) ? 'REQUESTED' : (review.state as GhPrReviewer['state'])
    out.push({ login, requestAs: login, isTeam: false, state })
  }
  for (const request of pr.reviewRequests?.nodes ?? []) {
    const who = request?.requestedReviewer
    if (!who) continue
    const isTeam = who.__typename === 'Team'
    const login = who.__typename === 'Team' ? who.name : who.login
    const key = `${isTeam ? 'team' : 'user'}:${login}`
    if (!login || (!isTeam && reviewed.has(login)) || requested.has(key)) continue
    requested.add(key)
    const requestAs = who.__typename === 'Team' ? (who.combinedSlug ?? who.slug ?? login) : login
    out.push({ login, requestAs, isTeam, state: 'REQUESTED' })
  }
  return out
}

function parseCommit(node: RawDetailCommit | null): GhPrDetailCommit | null {
  if (!node?.commit) return null
  const c = node.commit
  return {
    oid: c.oid,
    abbreviatedOid: c.abbreviatedOid,
    parentOid: c.parents?.nodes?.[0]?.oid ?? null,
    messageHeadline: c.messageHeadline,
    messageBody: c.messageBody ?? '',
    author: c.author?.user?.login || c.author?.name || 'unknown',
    committedDate: c.committedDate,
    additions: c.additions,
    deletions: c.deletions
  }
}

function parseThread(t: RawThread | null): GhPrReviewThread | null {
  if (!t) return null
  return {
    id: t.id,
    isResolved: t.isResolved,
    isOutdated: t.isOutdated,
    path: t.path,
    line: t.line ?? null,
    originalLine: t.originalLine ?? null,
    startLine: t.startLine ?? null,
    diffSide: t.diffSide,
    comments: (t.comments?.nodes ?? []).filter(isPresent).map((c) => ({
      id: c.id,
      databaseId: c.databaseId,
      author: c.author?.login ?? 'ghost',
      body: c.body,
      createdAt: c.createdAt,
      pending: c.state === 'PENDING'
    }))
  }
}

function isPresent<T>(v: T | null | undefined): v is T {
  return v != null
}

const AUTO_MERGE_METHOD: Record<string, MergeStrategy> = {
  MERGE: 'merge',
  SQUASH: 'squash',
  REBASE: 'rebase'
}

/**
 * The PR panel's detail from a PrDetail query payload (pages folded in). Pure.
 * No `behindBy`: that is its own read ({@link getPrBehindBy}).
 */
export function parseGhPrDetail(raw: RawGhPrDetailData): Omit<GhPrDetailRead, 'complete'> {
  const pr = raw.repository?.pullRequest
  if (!pr) throw new Error('gh api graphql failed: pull request not found')
  const rollup = pr.headCommit?.nodes?.[0]?.commit.statusCheckRollup ?? null

  const base = parseGhPr({
    number: pr.number,
    title: pr.title,
    body: pr.body ?? '',
    url: pr.url,
    state: pr.state,
    headRefName: pr.headRefName,
    baseRefName: pr.baseRefName,
    isCrossRepository: pr.isCrossRepository,
    isDraft: pr.isDraft,
    // A deleted account reads as null; GitHub shows it as "ghost".
    author: { login: pr.author?.login ?? 'ghost' },
    createdAt: pr.createdAt,
    reviewDecision: pr.reviewDecision ?? '',
    // The rollup's own state, through parseGhPr's string branch.
    statusCheckRollup: rollup?.state ?? ''
  })

  const autoMerge = pr.autoMergeRequest
    ? {
        method: AUTO_MERGE_METHOD[pr.autoMergeRequest.mergeMethod] ?? 'merge',
        enabledBy: pr.autoMergeRequest.enabledBy?.login ?? 'ghost'
      }
    : null

  return {
    ...base,
    id: pr.id,
    headRefOid: pr.headRefOid,
    additions: pr.additions,
    deletions: pr.deletions,
    changedFiles: pr.changedFiles,
    mergeable: pr.mergeable,
    mergeStateStatus: pr.mergeStateStatus,
    autoMerge,
    labels: (pr.labels?.nodes ?? []).filter(isPresent).map((l) => l.name),
    reviewers: parseReviewers(pr),
    checks: (rollup?.contexts?.nodes ?? []).map(parseCheck).filter(isPresent),
    commits: (pr.commits?.nodes ?? []).map(parseCommit).filter(isPresent).slice(0, MAX_PR_COMMITS),
    threads: (pr.reviewThreads?.nodes ?? []).map(parseThread).filter(isPresent),
    files: (pr.files?.nodes ?? []).filter(isPresent).map((f) => ({
      path: f.path,
      additions: f.additions,
      deletions: f.deletions,
      viewed: f.viewerViewedState
    })),
    viewerLogin: raw.viewer?.login ?? '',
    viewerLastReview: parseViewerLastReview(pr, raw.viewer?.login ?? ''),
    pendingReview: parsePendingReview(pr, raw.viewer?.login ?? '')
  }
}

/** The viewer's unsent review holding their draft line comments; null = none. */
function parsePendingReview(pr: RawPrDetailNode, viewer: string): GhPrPendingReview | null {
  if (!viewer) return null
  const review = (pr.pendingReview?.nodes ?? []).find((r) => r?.author?.login === viewer)
  if (!review) return null
  return {
    id: review.id,
    commitOid: review.commit?.oid ?? null,
    comments: review.comments?.totalCount ?? 0
  }
}

/**
 * The viewer's latest submitted review (GitHub keeps one latest per reviewer) and the
 * head commit it was submitted on — the base of the PR panel's "Since my last
 * review". Null: no submitted review (a PENDING one is an unsent draft), or GitHub
 * gave no commit.
 */
function parseViewerLastReview(
  pr: RawPrDetailNode,
  viewer: string
): GhPrDetail['viewerLastReview'] {
  if (!viewer) return null
  const review = (pr.latestReviews?.nodes ?? []).find((r) => r?.author?.login === viewer)
  if (!review || !REVIEW_STATES.has(review.state) || !review.commit?.oid) return null
  return {
    commitOid: review.commit.oid,
    state: review.state as GhPrViewerReview['state'],
    submittedAt: review.submittedAt ?? null
  }
}

/**
 * Everything the PR panel shows, in one GraphQL read. Connections longer than a page
 * (threads, files, commits up to 250, check contexts) are followed by cursor,
 * concurrently, all through the routed executor.
 *
 * `pages: 'first'` stops after the one read: the panel shows that at once and asks
 * for `'all'` only when it came back incomplete — on a big PR the cursor pages are
 * one request after another (seconds), and they must not hold the whole panel.
 */
export async function getPrDetail(
  repoPath: string,
  prNumber: number,
  opts: { pages?: 'first' | 'all' } = {}
): Promise<GhPrDetailRead> {
  assertPrNumber(prNumber)
  const data = await ghGraphql<RawGhPrDetailData>(
    repoPath,
    PR_DETAIL_QUERY,
    { number: prNumber },
    { repo: true }
  )
  const pr = data.repository?.pullRequest
  if (!pr) throw new Error(`gh api graphql failed: pull request #${prNumber} not found`)

  const rollup = pr.headCommit?.nodes?.[0]?.commit.statusCheckRollup
  if (opts.pages === 'first') {
    const more = [
      pr.reviewThreads,
      pr.files,
      // Commits past the cap are never read: not "more" to wait for.
      (pr.commits?.nodes?.length ?? 0) < MAX_PR_COMMITS ? pr.commits : undefined,
      rollup?.contexts
    ].some((c) => c?.pageInfo?.hasNextPage)
    return { ...parseGhPrDetail(data), complete: !more }
  }
  const [reviewThreads, files, commits, contexts] = await Promise.all([
    followPages(repoPath, prNumber, pr.reviewThreads, THREADS_PAGE),
    followPages(repoPath, prNumber, pr.files, FILES_PAGE),
    followPages(repoPath, prNumber, pr.commits, COMMITS_PAGE, MAX_PR_COMMITS),
    rollup ? followPages(repoPath, prNumber, rollup.contexts, CHECK_CONTEXTS_PAGE) : undefined
  ])

  const headCommit =
    rollup && contexts
      ? { nodes: [{ commit: { statusCheckRollup: { ...rollup, contexts } } }] }
      : pr.headCommit
  return {
    ...parseGhPrDetail({
      ...data,
      repository: { pullRequest: { ...pr, headCommit, reviewThreads, files, commits } }
    }),
    complete: true
  }
}

const REVIEW_EVENTS: ReadonlySet<string> = new Set<GhPrReviewEvent>([
  'APPROVE',
  'REQUEST_CHANGES',
  'COMMENT'
])
/** A full or abbreviated commit oid. */
const COMMIT_OID = /^[0-9a-f]{7,40}$/i

const PENDING_REVIEW_QUERY = `query PendingReview($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      id
      reviews(states: [PENDING], first: 5) {
        nodes { id viewerDidAuthor comments { totalCount } }
      }
    }
  }
}`

interface RawPendingReviewData {
  repository?: {
    pullRequest?: {
      id: string
      reviews?: {
        nodes?: Array<{
          id: string
          viewerDidAuthor: boolean
          comments?: { totalCount: number } | null
        } | null> | null
      } | null
    } | null
  } | null
}

/**
 * The gh user's pending (unsent) review of the PR, asked fresh: GitHub allows one per
 * user per PR, and while it exists a plain review submit fails — so every review
 * mutation goes through it when there is one.
 */
async function getPendingReview(
  repoPath: string,
  prNumber: number
): Promise<{ id: string; comments: number } | null> {
  const data = await ghGraphql<RawPendingReviewData>(
    repoPath,
    PENDING_REVIEW_QUERY,
    { number: prNumber },
    { repo: true }
  )
  const pr = data.repository?.pullRequest
  if (!pr) throw new Error(`gh api graphql failed: pull request #${prNumber} not found`)
  const own = (pr.reviews?.nodes ?? []).find((r) => r?.viewerDidAuthor)
  return own ? { id: own.id, comments: own.comments?.totalCount ?? 0 } : null
}

/**
 * `POST pulls/N/reviews` with a JSON body on stdin (no `-f` coercion: a body starting
 * with `@` stays text, nested `comments` stay objects).
 */
async function postPrReview(
  repoPath: string,
  prNumber: number,
  payload: Record<string, unknown>
): Promise<void> {
  const result = await spawnGh(
    ['api', '--method', 'POST', `repos/{owner}/{repo}/pulls/${prNumber}/reviews`, '--input', '-'],
    { cwd: repoPath, timeout: GH_LONG_TIMEOUT, stdin: JSON.stringify(payload) }
  )
  if (result.status !== 0) {
    const stderr = result.stderr?.trim() || 'Unknown error'
    throw new Error(`gh api pulls reviews failed: ${stderr}`)
  }
}

/**
 * Submit a review. With a pending review (the user's drafts), that review goes out with
 * this event and body; otherwise a new review is recorded on `commitId` — the head the
 * user reviewed — so commits pushed meanwhile read as "since my last review".
 * Requesting changes or commenting needs a body, unless drafts go with it.
 */
export async function submitPrReview(input: SubmitPrReviewInput): Promise<void> {
  assertPrNumber(input.prNumber)
  if (!REVIEW_EVENTS.has(input.event)) {
    throw new Error(`invalid review event: ${String(input.event)}`)
  }
  if (input.commitId !== undefined && !COMMIT_OID.test(input.commitId)) {
    throw new Error(`invalid commit: ${JSON.stringify(input.commitId)}`)
  }
  const body = typeof input.body === 'string' ? input.body : ''
  const hasBody = body.trim() !== ''
  const review = await getPendingReview(input.repoPath, input.prNumber)

  if (input.event !== 'APPROVE' && !hasBody && !(review && review.comments > 0)) {
    throw new Error('A review that requests changes or comments needs a body')
  }
  if (review) {
    await ghGraphql(
      input.repoPath,
      `mutation SubmitReview($reviewId: ID!, $event: PullRequestReviewEvent!, $body: String!) {
  submitPullRequestReview(input: { pullRequestReviewId: $reviewId, event: $event, body: $body }) {
    pullRequestReview { id state }
  }
}`,
      { reviewId: review.id, event: input.event, body }
    )
    return
  }
  await postPrReview(input.repoPath, input.prNumber, {
    event: input.event,
    ...(hasBody ? { body } : {}),
    ...(input.commitId ? { commit_id: input.commitId } : {})
  })
}

/**
 * Add a draft line comment to the gh user's pending review: the first one starts it
 * (`POST pulls/N/reviews` without an event = PENDING), later ones join it. Nobody else
 * sees them until the review is submitted.
 */
export async function addPrDraftComment(input: AddPrLineCommentInput): Promise<void> {
  assertPrNumber(input.prNumber)
  if (!Number.isInteger(input.line) || input.line <= 0) {
    throw new Error(`invalid line: ${String(input.line)}`)
  }
  if (input.side !== 'LEFT' && input.side !== 'RIGHT') {
    throw new Error(`invalid side: ${String(input.side)}`)
  }
  if (typeof input.body !== 'string' || input.body.trim() === '') {
    throw new Error('A draft comment needs a body')
  }
  if (!COMMIT_OID.test(input.commitId)) {
    throw new Error(`invalid commit: ${JSON.stringify(input.commitId)}`)
  }
  const review = await getPendingReview(input.repoPath, input.prNumber)
  if (!review) {
    await postPrReview(input.repoPath, input.prNumber, {
      commit_id: input.commitId,
      comments: [{ path: input.path, line: input.line, side: input.side, body: input.body }]
    })
    return
  }
  const data = await ghGraphql<{ addPullRequestReviewThread?: { thread: { id: string } | null } }>(
    input.repoPath,
    `mutation AddDraftThread($reviewId: ID!, $path: String!, $line: Int!, $side: DiffSide!, $body: String!) {
  addPullRequestReviewThread(input: {
    pullRequestReviewId: $reviewId, path: $path, line: $line, side: $side, body: $body
  }) { thread { id } }
}`,
    { reviewId: review.id, path: input.path, line: input.line, side: input.side, body: input.body }
  )
  // GitHub answers a line outside the diff with no thread and no error.
  if (!data.addPullRequestReviewThread?.thread) {
    throw new Error(`${input.path}:${input.line} is not part of the diff`)
  }
}

/** Throw away the gh user's pending review and every draft in it. None = nothing to do. */
export async function discardPrPendingReview(repoPath: string, prNumber: number): Promise<void> {
  assertPrNumber(prNumber)
  const review = await getPendingReview(repoPath, prNumber)
  if (!review) return
  await ghGraphql(
    repoPath,
    `mutation DiscardReview($reviewId: ID!) {
  deletePullRequestReview(input: { pullRequestReviewId: $reviewId }) { pullRequestReview { id } }
}`,
    { reviewId: review.id }
  )
}

/** Delete one review comment of the gh user (a draft, by its node id). */
export async function deletePrReviewComment(repoPath: string, commentId: string): Promise<void> {
  await ghGraphql(
    repoPath,
    `mutation DeleteReviewComment($id: ID!) {
  deletePullRequestReviewComment(input: { id: $id }) { clientMutationId }
}`,
    { id: commentId }
  )
}

/** Resolve or unresolve a review thread (by its GraphQL node id). */
export async function setPrThreadResolved(
  input: PrThreadInput & { resolved: boolean }
): Promise<void> {
  const mutation = input.resolved ? 'resolveReviewThread' : 'unresolveReviewThread'
  await ghGraphql(
    input.repoPath,
    `mutation SetThreadResolved($threadId: ID!) {
  ${mutation}(input: { threadId: $threadId }) { thread { id isResolved } }
}`,
    { threadId: input.threadId }
  )
}

/** Reply in a review thread. */
export async function replyToPrThread(input: PrThreadInput & { body: string }): Promise<void> {
  await ghGraphql(
    input.repoPath,
    `mutation ReplyToThread($threadId: ID!, $body: String!) {
  addPullRequestReviewThreadReply(input: { pullRequestReviewThreadId: $threadId, body: $body }) {
    comment { id }
  }
}`,
    { threadId: input.threadId, body: input.body }
  )
}

/** Start a review thread on one line of the diff (REST: a single review comment). */
export async function addPrLineComment(input: AddPrLineCommentInput): Promise<void> {
  assertPrNumber(input.prNumber)
  if (!Number.isInteger(input.line) || input.line <= 0) {
    throw new Error(`invalid line: ${String(input.line)}`)
  }
  if (input.side !== 'LEFT' && input.side !== 'RIGHT') {
    throw new Error(`invalid side: ${String(input.side)}`)
  }
  const result = await spawnGh(
    [
      'api',
      '--method',
      'POST',
      `repos/{owner}/{repo}/pulls/${input.prNumber}/comments`,
      '-f',
      `commit_id=${input.commitId}`,
      '-f',
      `path=${input.path}`,
      '-F',
      `line=${input.line}`,
      '-f',
      `side=${input.side}`,
      '-f',
      `body=${input.body}`
    ],
    { cwd: input.repoPath, timeout: 15000 }
  )
  if (result.status !== 0) {
    const stderr = result.stderr?.trim() || 'Unknown error'
    throw new Error(`gh api pulls comments failed: ${stderr}`)
  }
}

/** Bring the PR branch up to date with its base (gh's default: a merge commit). */
export async function updatePrBranch(repoPath: string, prNumber: number): Promise<void> {
  assertPrNumber(prNumber)
  const result = await spawnGh(['pr', 'update-branch', String(prNumber)], {
    cwd: repoPath,
    timeout: GH_LONG_TIMEOUT
  })
  if (result.status !== 0) {
    const stderr = result.stderr?.trim() || 'Unknown error'
    throw new Error(`gh pr update-branch failed: ${stderr}`)
  }
}

const MERGE_STRATEGIES = new Set<string>(['merge', 'squash', 'rebase'])

/** Turn auto-merge on (with `strategy`) or off. */
export async function setPrAutoMerge(
  repoPath: string,
  prNumber: number,
  enabled: boolean,
  strategy: MergeStrategy
): Promise<void> {
  assertPrNumber(prNumber)
  if (enabled && !MERGE_STRATEGIES.has(strategy)) {
    throw new Error(`invalid merge strategy: ${String(strategy)}`)
  }
  const args = enabled
    ? ['pr', 'merge', String(prNumber), '--auto', `--${strategy}`]
    : ['pr', 'merge', String(prNumber), '--disable-auto']
  const result = await spawnGh(args, { cwd: repoPath, timeout: GH_LONG_TIMEOUT })
  if (result.status !== 0) {
    const stderr = result.stderr?.trim() || 'Unknown error'
    throw new Error(`gh pr merge failed: ${stderr}`)
  }
}

/** Take a draft PR out of draft: ready for review. */
export async function markPrReady(repoPath: string, prNumber: number): Promise<void> {
  assertPrNumber(prNumber)
  const result = await spawnGh(['pr', 'ready', String(prNumber)], {
    cwd: repoPath,
    timeout: GH_LONG_TIMEOUT
  })
  if (result.status !== 0) {
    const stderr = result.stderr?.trim() || 'Unknown error'
    throw new Error(`gh pr ready failed: ${stderr}`)
  }
}

/** Mark a file viewed / not viewed for the gh user (`prId`: the PR's node id). */
export async function setPrFileViewed(
  repoPath: string,
  prId: string,
  path: string,
  viewed: boolean
): Promise<void> {
  const mutation = viewed ? 'markFileAsViewed' : 'unmarkFileAsViewed'
  await ghGraphql(
    repoPath,
    `mutation SetFileViewed($pullRequestId: ID!, $path: String!) {
  ${mutation}(input: { pullRequestId: $pullRequestId, path: $path }) { clientMutationId }
}`,
    { pullRequestId: prId, path }
  )
}

/** Request reviews (users by login, teams as `org/slug`). None = nothing to do. */
export async function requestPrReviewers(
  repoPath: string,
  prNumber: number,
  logins: string[]
): Promise<void> {
  assertPrNumber(prNumber)
  if (logins.length === 0) return
  for (const login of logins) {
    if (!login || login.startsWith('-') || /[\s,]/.test(login)) {
      throw new Error(`invalid reviewer: ${JSON.stringify(login)}`)
    }
  }
  const result = await spawnGh(
    ['pr', 'edit', String(prNumber), '--add-reviewer', logins.join(',')],
    { cwd: repoPath, timeout: GH_LONG_TIMEOUT }
  )
  if (result.status !== 0) {
    const stderr = result.stderr?.trim() || 'Unknown error'
    throw new Error(`gh pr edit failed: ${stderr}`)
  }
}

/** A commit oid or ref name that stays inside the compare endpoint's path. */
const COMPARE_REF = /^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._/-]*$/

/**
 * The unified diff of `base...head` — the "only these commits" view: base = the first
 * selected commit's parent, head = the last selected commit.
 */
export async function getPrRangeDiff(
  repoPath: string,
  base: string,
  head: string
): Promise<string> {
  for (const ref of [base, head]) {
    if (!COMPARE_REF.test(ref)) throw new Error(`invalid ref: ${JSON.stringify(ref)}`)
  }
  const result = await spawnGh(
    [
      'api',
      `repos/{owner}/{repo}/compare/${base}...${head}`,
      '-H',
      'Accept: application/vnd.github.v3.diff'
    ],
    { cwd: repoPath, timeout: GH_LONG_TIMEOUT }
  )
  if (result.status !== 0) {
    const stderr = result.stderr?.trim() || 'Unknown error'
    throw new Error(`gh api compare failed: ${stderr}`)
  }
  return result.stdout
}
