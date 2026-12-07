/**
 * Watch PR — the pure decision behind waking a task's agent when its PR changes
 * (per-task toggle, `task_pr_watch`). No I/O: the hub's PR sweep
 * (pr-merge-done-watcher.ts) fetches each watched PR's state (pr-watch-gh.ts), hands
 * it here with what it saw last time, delivers the message this builds into the
 * task's main agent and stores the next snapshot.
 *
 * Events, each one wake ever (the snapshot remembers what was already told):
 *  - checks-failed: a check run fails that had not failed before (a re-run is a new
 *    run, so failing again wakes again);
 *  - checks-passed: every required check (none required: every check) passed on the
 *    head commit — once per head commit;
 *  - feedback: a review or PR comment by anyone but the gh account the app (and the
 *    agent) speaks as — never the agent's own;
 *  - conflict: the PR started conflicting with its base;
 *  - merged / closed: the PR left OPEN.
 * The first look at a PR (watch just switched on, or the task's PR changed) records a
 * baseline and wakes for nothing: switching watch on never replays history.
 * The app never pushes or merges: the message says what happened and how to read it.
 */
import { canonicalPrUrl } from '@slayzone/task-contracts'

export interface PrWatchCheck {
  /** One run of the check: a re-run has a new key. */
  key: string
  name: string
  bucket: 'pass' | 'fail' | 'pending' | 'skip'
  required: boolean
  link: string | null
  /** The Actions workflow run, when the check is one (`gh run view <id>`). */
  runId: number | null
}

export interface PrWatchFeedback {
  id: string
  kind: 'review' | 'comment'
  /** Null: a deleted account. */
  author: string | null
  /** A review's state (`APPROVED`, `CHANGES_REQUESTED`, `COMMENTED`); null for a comment. */
  state: string | null
  body: string
  url: string | null
}

/** A watched PR as GitHub reports it now. */
export interface PrWatchDetail {
  url: string
  number: number
  /** `owner/name`. */
  repo: string
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  baseRefName: string
  headRefOid: string
  mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN'
  /** The gh account the app speaks as (the agent's own comments are its). */
  viewer: string | null
  checks: PrWatchCheck[]
  feedback: PrWatchFeedback[]
}

/** What was already told for a task's PR (stored per task). */
export interface PrWatchSnapshot {
  prUrl: string
  state: PrWatchDetail['state']
  conflicting: boolean
  /** Keys of the check runs seen failing. */
  failing: string[]
  /** The head commit whose green checks were told; null = none yet. */
  passedOid: string | null
  /** Review and comment ids already seen (bounded). */
  seen: string[]
}

export type PrWatchEvent =
  | { kind: 'checks-failed'; checks: PrWatchCheck[] }
  | { kind: 'checks-passed'; required: boolean; headRefOid: string }
  | { kind: 'feedback'; items: PrWatchFeedback[] }
  | { kind: 'conflict' }
  | { kind: 'merged' }
  | { kind: 'closed' }

export const PR_WATCH_SEEN_MAX = 500

const prKey = (url: string): string => canonicalPrUrl(url) ?? url.trim().toLowerCase()

/** Required checks when the base branch has any, else every check, all passed. */
function greenGate(checks: readonly PrWatchCheck[]): {
  green: boolean
  required: boolean
} {
  const required = checks.some((c) => c.required)
  const gate = required ? checks.filter((c) => c.required) : checks
  const green =
    gate.length > 0 &&
    gate.every((c) => c.bucket === 'pass' || c.bucket === 'skip') &&
    gate.some((c) => c.bucket === 'pass')
  return { green, required }
}

export function decidePrWatch(
  prev: PrWatchSnapshot | null,
  detail: PrWatchDetail
): { events: PrWatchEvent[]; next: PrWatchSnapshot } {
  const failingNow = detail.checks.filter((c) => c.bucket === 'fail')
  const gate = greenGate(detail.checks)
  const open = detail.state === 'OPEN'
  const fresh = !prev || prKey(prev.prUrl) !== prKey(detail.url)
  const seen = [...(fresh ? [] : prev.seen)]
  const seenSet = new Set(seen)
  const newFeedback: PrWatchFeedback[] = []
  for (const f of detail.feedback) {
    if (seenSet.has(f.id)) continue
    seenSet.add(f.id)
    seen.push(f.id)
    newFeedback.push(f)
  }
  const conflicting =
    detail.mergeable === 'UNKNOWN' ? !fresh && prev.conflicting : detail.mergeable === 'CONFLICTING'
  const next: PrWatchSnapshot = {
    prUrl: detail.url,
    state: detail.state,
    conflicting,
    failing: failingNow.map((c) => c.key),
    passedOid: gate.green ? detail.headRefOid : fresh ? null : prev.passedOid,
    seen: seen.slice(-PR_WATCH_SEEN_MAX)
  }
  if (fresh) return { events: [], next }

  const events: PrWatchEvent[] = []
  if (open) {
    const told = new Set(prev.failing)
    const newlyFailed = failingNow.filter((c) => !told.has(c.key))
    if (newlyFailed.length > 0) events.push({ kind: 'checks-failed', checks: newlyFailed })
    if (gate.green && prev.passedOid !== detail.headRefOid)
      events.push({
        kind: 'checks-passed',
        required: gate.required,
        headRefOid: detail.headRefOid
      })
  }
  const viewer = detail.viewer?.toLowerCase() ?? null
  const others = newFeedback.filter((f) => f.author === null || f.author.toLowerCase() !== viewer)
  if (others.length > 0) events.push({ kind: 'feedback', items: others })
  if (open && conflicting && !prev.conflicting) events.push({ kind: 'conflict' })
  if (prev.state === 'OPEN' && detail.state === 'MERGED') events.push({ kind: 'merged' })
  if (prev.state === 'OPEN' && detail.state === 'CLOSED') events.push({ kind: 'closed' })
  return { events, next }
}

const EXCERPT = 280
const excerpt = (body: string): string => {
  const flat = body.replace(/\s+/g, ' ').trim()
  return flat.length > EXCERPT ? `${flat.slice(0, EXCERPT - 1)}…` : flat
}

/** The message delivered into the task's main agent for one look's events. */
export function formatPrWatchMessage(
  detail: PrWatchDetail,
  events: readonly PrWatchEvent[]
): string {
  const { number: n, repo } = detail
  const lines: string[] = [`[SlayZone · Watch PR] PR #${n} (${detail.url}) changed:`]
  for (const e of events) {
    lines.push('')
    switch (e.kind) {
      case 'checks-failed': {
        lines.push(`✗ Checks failed: ${e.checks.map((c) => c.name).join(', ')}`)
        for (const c of e.checks) lines.push(`  - ${c.name}${c.link ? `: ${c.link}` : ''}`)
        lines.push(`  Status of every check: gh pr checks ${n} --repo ${repo}`)
        const runs = [...new Set(e.checks.map((c) => c.runId).filter((r) => r !== null))]
        for (const run of runs)
          lines.push(`  Failed logs: gh run view ${run} --repo ${repo} --log-failed`)
        break
      }
      case 'checks-passed':
        lines.push(
          `✓ ${e.required ? 'All required checks passed' : 'All checks passed'} on ${e.headRefOid.slice(0, 7)}.`
        )
        break
      case 'feedback':
        lines.push(
          `💬 New review activity (${e.items.length}):`,
          ...e.items.map((f) => {
            const who = f.author ? `@${f.author}` : 'a deleted user'
            const what = f.kind === 'review' ? `review${f.state ? ` (${f.state})` : ''}` : 'comment'
            const text = excerpt(f.body)
            return `  - ${what} by ${who}${text ? `: ${text}` : ''}${f.url ? ` — ${f.url}` : ''}`
          }),
          `  Conversation and reviews: gh pr view ${n} --repo ${repo} --comments`,
          `  Inline review comments: gh api repos/${repo}/pulls/${n}/comments`
        )
        break
      case 'conflict':
        lines.push(
          `⚠ Merge conflict with ${detail.baseRefName}: bring origin/${detail.baseRefName} into the branch and resolve.`
        )
        break
      case 'merged':
        lines.push('✓ The PR was merged.')
        break
      case 'closed':
        lines.push('✗ The PR was closed without merging.')
        break
    }
  }
  lines.push(
    '',
    'Nothing was pushed or merged for you: decide what to do next (fix, reply, or nothing).'
  )
  return lines.join('\n')
}
