/**
 * Ask GitHub for each watched PR's state (Watch PR, pr-watch.ts): ONE `gh api graphql`
 * per PR — state, mergeability, the head commit's checks (with whether each is
 * required for this PR), the latest reviews and comments, and the gh account's own
 * login (so the agent's own comments never wake it). `gh pr view --json` has no
 * "required" or viewer field, hence GraphQL.
 *
 * Runs where the merge-done check runs (pr-merge-done-gh.ts `runGhPerTask`): on the
 * task's computer, in its folder, as the hub's own work. The PR is named by its url,
 * so the folder only picks the computer and gh account.
 */
import { runAsSecurityActor } from '@slayzone/platform/security-log'
import { runGhPerTask, type PrObserveDeps } from './pr-merge-done-gh'
import type { PrWatchTask } from './pr-merge-done'
import type { PrWatchCheck, PrWatchDetail, PrWatchFeedback } from './pr-watch'

/** Most reviews / comments read per look: a look every few minutes never misses one. */
const FEEDBACK_PAGE = 50
const CHECKS_PAGE = 100

export const PR_WATCH_QUERY = `query PrWatch($owner: String!, $name: String!, $number: Int!) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      number url state baseRefName headRefOid mergeable
      commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: ${CHECKS_PAGE}) { nodes {
        __typename
        ... on CheckRun {
          databaseId name status conclusion detailsUrl
          isRequired(pullRequestNumber: $number)
          checkSuite { workflowRun { databaseId } }
        }
        ... on StatusContext {
          context state targetUrl createdAt
          isRequired(pullRequestNumber: $number)
        }
      } } } } } }
      reviews(last: ${FEEDBACK_PAGE}) { nodes { id state body url author { login } } }
      comments(last: ${FEEDBACK_PAGE}) { nodes { id body url author { login } } }
    }
  }
}`

const PR_URL = /^https?:\/\/([^/\s]+)\/([^/\s]+)\/([^/\s]+)\/pull\/(\d+)(?:[/?#].*)?$/i

/** The `gh` argv for the PR at `url` (argv, never a shell string); null when not a PR url. */
export function prWatchArgs(url: string): string[] | null {
  const m = url.trim().match(PR_URL)
  if (!m) return null
  const [, host, owner, name, number] = m
  return [
    'api',
    'graphql',
    ...(host.toLowerCase() === 'github.com' ? [] : ['--hostname', host]),
    '-f',
    `query=${PR_WATCH_QUERY}`,
    '-f',
    `owner=${owner}`,
    '-f',
    `name=${name}`,
    '-F',
    `number=${number}`
  ]
}

// ── parsing ───────────────────────────────────────────────────────────────────

type Raw = Record<string, unknown> | null | undefined
const obj = (v: unknown): Raw =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : null
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
const nodes = (v: unknown): Raw[] => {
  const list = obj(v)?.nodes
  return Array.isArray(list) ? list.map(obj) : []
}

const RUN_FAIL = new Set([
  'FAILURE',
  'TIMED_OUT',
  'CANCELLED',
  'ACTION_REQUIRED',
  'STARTUP_FAILURE'
])
const RUN_SKIP = new Set(['NEUTRAL', 'SKIPPED', 'STALE'])

function checkRunBucket(status: string | null, conclusion: string | null): PrWatchCheck['bucket'] {
  if (status !== 'COMPLETED') return 'pending'
  if (conclusion === 'SUCCESS') return 'pass'
  if (conclusion && RUN_FAIL.has(conclusion)) return 'fail'
  if (conclusion && RUN_SKIP.has(conclusion)) return 'skip'
  return 'pending'
}

function statusBucket(state: string | null): PrWatchCheck['bucket'] {
  if (state === 'SUCCESS') return 'pass'
  if (state === 'FAILURE' || state === 'ERROR') return 'fail'
  return 'pending'
}

function parseCheck(n: Raw): PrWatchCheck | null {
  if (!n) return null
  if (n.__typename === 'CheckRun') {
    const name = str(n.name)
    if (!name) return null
    const runId = obj(obj(n.checkSuite)?.workflowRun)?.databaseId
    return {
      key: `${name}#${typeof n.databaseId === 'number' ? n.databaseId : (str(n.detailsUrl) ?? '')}`,
      name,
      bucket: checkRunBucket(str(n.status), str(n.conclusion)),
      required: n.isRequired === true,
      link: str(n.detailsUrl),
      runId: typeof runId === 'number' ? runId : null
    }
  }
  if (n.__typename === 'StatusContext') {
    const name = str(n.context)
    if (!name) return null
    return {
      key: `${name}@${str(n.createdAt) ?? ''}`,
      name,
      bucket: statusBucket(str(n.state)),
      required: n.isRequired === true,
      link: str(n.targetUrl),
      runId: null
    }
  }
  return null
}

function parseFeedback(n: Raw, kind: PrWatchFeedback['kind']): PrWatchFeedback | null {
  const id = str(n?.id)
  if (!n || !id) return null
  const state = kind === 'review' ? str(n.state) : null
  // A review the reviewer has not submitted yet is theirs alone.
  if (state === 'PENDING') return null
  return {
    id,
    kind,
    author: str(obj(n.author)?.login),
    state,
    body: typeof n.body === 'string' ? n.body : '',
    url: str(n.url)
  }
}

const STATES = new Set<PrWatchDetail['state']>(['OPEN', 'CLOSED', 'MERGED'])
const MERGEABLE = new Set<PrWatchDetail['mergeable']>(['MERGEABLE', 'CONFLICTING', 'UNKNOWN'])

/** gh's answer to {@link prWatchArgs}; null when unreadable or the PR is not there. */
export function parsePrWatchDetail(stdout: string): PrWatchDetail | null {
  let raw: unknown
  try {
    raw = JSON.parse(stdout)
  } catch {
    return null
  }
  const data = obj(obj(raw)?.data)
  const pr = obj(obj(data?.repository)?.pullRequest)
  if (!pr) return null
  const url = str(pr.url)
  const state = str(pr.state) as PrWatchDetail['state'] | null
  if (!url || typeof pr.number !== 'number' || !state || !STATES.has(state)) return null
  const repo = url.match(PR_URL)
  const mergeable = str(pr.mergeable) as PrWatchDetail['mergeable'] | null
  const commit = obj(nodes(pr.commits)[0]?.commit)
  const contexts = obj(commit?.statusCheckRollup)?.contexts
  return {
    url,
    number: pr.number,
    repo: repo ? `${repo[2]}/${repo[3]}` : '',
    state,
    baseRefName: str(pr.baseRefName) ?? '',
    headRefOid: str(pr.headRefOid) ?? '',
    mergeable: mergeable && MERGEABLE.has(mergeable) ? mergeable : 'UNKNOWN',
    viewer: str(obj(data?.viewer)?.login),
    checks: nodes(contexts)
      .map(parseCheck)
      .filter((c): c is PrWatchCheck => c !== null),
    feedback: [
      ...nodes(pr.reviews).map((n) => parseFeedback(n, 'review')),
      ...nodes(pr.comments).map((n) => parseFeedback(n, 'comment'))
    ].filter((f): f is PrWatchFeedback => f !== null)
  }
}

/** A watched task and the PR its look found (linked, else its branch's). */
export interface PrWatchTarget {
  task: PrWatchTask
  prUrl: string
}

/** Per target: the PR's detail, null (gh said no / unreadable), or the request's error. */
export type PrWatchDetailResult =
  | { taskId: string; detail: PrWatchDetail | null }
  | { taskId: string; error: unknown }

export function fetchPrWatchDetails(
  targets: readonly PrWatchTarget[],
  deps: PrObserveDeps
): Promise<PrWatchDetailResult[]> {
  const urls = new Map(targets.map((t) => [t.task.id, t.prUrl]))
  return runAsSecurityActor(null, () =>
    runGhPerTask(
      targets.map((t) => t.task),
      deps,
      async (task, cwd, gh): Promise<PrWatchDetailResult> => {
        const args = prWatchArgs(urls.get(task.id) ?? '')
        if (!cwd || !args) return { taskId: task.id, detail: null }
        const result = await gh(args)
        return {
          taskId: task.id,
          detail: result.status === 0 ? parsePrWatchDetail(result.stdout) : null
        }
      }
    )
  )
}
