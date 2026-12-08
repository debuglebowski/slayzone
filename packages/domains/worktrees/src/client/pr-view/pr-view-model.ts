/**
 * The PR panel's pure logic: everything the view derives from the PR detail,
 * kept out of the components so it is testable without rendering.
 */
import type { PrViewPrefs } from '@slayzone/ui'
import type {
  GhPrCheck,
  GhPrComment,
  GhPrCommit,
  GhPrDetail,
  GhPrDetailCommit,
  GhPrReviewThread,
  GhPrTimelineEvent,
  GhPrViewerReview
} from '../../shared/types'

// --- Files ---

export type FileKind = 'source' | 'test' | 'generated'

const GENERATED = [
  /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lockb?|Cargo\.lock|Gemfile\.lock|poetry\.lock|composer\.lock|go\.sum|Podfile\.lock)$/,
  /\.min\.(js|css)$/,
  /\.snap$/,
  /\.generated\.[a-z]+$/,
  /(^|\/)(dist|build|out|__generated__)\//
]
const TEST = [
  /\.(test|spec)\.[cm]?[jt]sx?$/,
  /_test\.(go|py)$/,
  /(^|\/)test_[^/]+\.py$/,
  /(^|\/)(__tests__|__mocks__|e2e|tests?|spec)\//
]

export function classifyFile(path: string): FileKind {
  if (GENERATED.some((re) => re.test(path))) return 'generated'
  if (TEST.some((re) => re.test(path))) return 'test'
  return 'source'
}

export const FILE_KIND_LABEL: Record<FileKind, string> = {
  source: 'Source',
  test: 'Tests',
  generated: 'Generated'
}

/** Starts collapsed: viewed, or a kind the prefs minimize. */
export function startsMinimized(path: string, viewed: boolean, prefs: PrViewPrefs): boolean {
  if (viewed) return true
  const kind = classifyFile(path)
  return (
    (kind === 'generated' && prefs.minimizeGenerated) || (kind === 'test' && prefs.minimizeTests)
  )
}

export interface OrderableFile {
  path: string
  additions: number
  deletions: number
}

/** Files in display order: optionally grouped by kind, then by path or size of change. */
export function orderFiles<F extends OrderableFile>(files: F[], prefs: PrViewPrefs): F[] {
  const kindRank: Record<FileKind, number> = { source: 0, test: 1, generated: 2 }
  return [...files].sort((a, b) => {
    if (prefs.fileGrouping === 'kind') {
      const k = kindRank[classifyFile(a.path)] - kindRank[classifyFile(b.path)]
      if (k !== 0) return k
    }
    if (prefs.fileOrder === 'changes') {
      const d = b.additions + b.deletions - (a.additions + a.deletions)
      if (d !== 0) return d
    }
    return a.path.localeCompare(b.path)
  })
}

export type FileListRow<F> =
  | { kind: 'group'; label: string; key: string }
  | { kind: 'dir'; name: string; depth: number; key: string }
  | { kind: 'file'; file: F; name: string; depth: number; key: string }

/**
 * The file list's rows: flat (full paths) or a tree (a directory row each time
 * the directory changes, files indented under it). Kind groups get a header.
 */
export function fileListRows<F extends OrderableFile>(
  ordered: F[],
  prefs: PrViewPrefs
): FileListRow<F>[] {
  const rows: FileListRow<F>[] = []
  let group: FileKind | null = null
  let dirs: string[] = []
  for (const file of ordered) {
    if (prefs.fileGrouping === 'kind') {
      const kind = classifyFile(file.path)
      if (kind !== group) {
        group = kind
        dirs = []
        rows.push({ kind: 'group', label: FILE_KIND_LABEL[kind], key: `g:${kind}` })
      }
    }
    if (prefs.fileListMode === 'flat') {
      rows.push({ kind: 'file', file, name: file.path, depth: 0, key: `f:${file.path}` })
      continue
    }
    const parts = file.path.split('/')
    const fileDirs = parts.slice(0, -1)
    let common = 0
    while (common < dirs.length && common < fileDirs.length && dirs[common] === fileDirs[common])
      common++
    for (let i = common; i < fileDirs.length; i++) {
      rows.push({
        kind: 'dir',
        name: fileDirs[i],
        depth: i,
        key: `d:${group ?? ''}:${fileDirs.slice(0, i + 1).join('/')}`
      })
    }
    dirs = fileDirs
    rows.push({
      kind: 'file',
      file,
      name: parts[parts.length - 1],
      depth: fileDirs.length,
      key: `f:${file.path}`
    })
  }
  return rows
}

// --- Commits ---

export interface CommitRun {
  base: string
  head: string
  oids: string[]
}

/**
 * A commit selection as contiguous runs, each one compare (`base...head`).
 * Null = the whole PR (nothing selected, or everything selected).
 */
export function commitRuns(
  commits: GhPrDetailCommit[],
  selected: ReadonlySet<string> | null,
  baseRefName: string
): CommitRun[] | null {
  if (!selected || selected.size === 0) return null
  if (commits.every((c) => selected.has(c.oid))) return null
  const runs: CommitRun[] = []
  let run: GhPrDetailCommit[] = []
  const flush = () => {
    if (run.length === 0) return
    runs.push({
      base: run[0].parentOid ?? baseRefName,
      head: run[run.length - 1].oid,
      oids: run.map((c) => c.oid)
    })
    run = []
  }
  for (const c of commits) {
    if (selected.has(c.oid)) run.push(c)
    else flush()
  }
  flush()
  return runs
}

/** The diff of everything that landed since the viewer's latest submitted review. */
export interface SinceReviewRange extends CommitRun {
  /** Commits since the review; null when the reviewed head left the PR (force-push). */
  newCommits: number | null
  /** The reviewed head is no longer in the PR's history (rebased / force-pushed). */
  rewritten: boolean
  reviewState: GhPrViewerReview['state']
}

/**
 * "Since my last review": base = the head the viewer's latest submitted review was
 * on (GitHub's review `commit_id`), head = the current head. Null when the viewer has
 * not reviewed, or nothing landed since.
 */
export function sinceLastReview(
  detail: Pick<GhPrDetail, 'commits' | 'headRefOid' | 'viewerLastReview'>
): SinceReviewRange | null {
  const review = detail.viewerLastReview
  if (!review || review.commitOid === detail.headRefOid) return null
  const at = detail.commits.findIndex((c) => c.oid === review.commitOid)
  const oids = at < 0 ? [] : detail.commits.slice(at + 1).map((c) => c.oid)
  return {
    base: review.commitOid,
    head: detail.headRefOid,
    oids,
    newCommits: at < 0 ? null : oids.length,
    rewritten: at < 0,
    reviewState: review.state
  }
}

/**
 * The viewer approved, and commits landed since: offer to approve again (GitHub keeps
 * the stale approval unless the repo dismisses it, in which case it is plain approve).
 */
export function canReapprove(
  detail: Pick<GhPrDetail, 'state' | 'author' | 'viewerLogin' | 'reviewers'>,
  since: Pick<SinceReviewRange, 'newCommits'> | null
): boolean {
  return (
    !!since &&
    detail.state === 'OPEN' &&
    detail.viewerLogin !== detail.author &&
    detail.reviewers.some((r) => r.login === detail.viewerLogin && r.state === 'APPROVED')
  )
}

/** "a41c2e8" / "a41c2e8..5d9b7f1" — names a run in the diff when there are several. */
export function runLabel(run: CommitRun): string {
  const short = (oid: string) => oid.slice(0, 7)
  return run.oids.length === 1
    ? short(run.head)
    : `${short(run.oids[0])}..${short(run.oids[run.oids.length - 1])}`
}

// --- Threads ---

export function threadKey(path: string, side: 'old' | 'new', line: number): string {
  return `${path}\u0000${side}\u0000${line}`
}

/** Current (not outdated) threads by the diff line they sit under. */
export function threadsByLine(threads: GhPrReviewThread[]): Map<string, GhPrReviewThread[]> {
  const map = new Map<string, GhPrReviewThread[]>()
  for (const t of threads) {
    if (t.line === null) continue
    const key = threadKey(t.path, t.diffSide === 'LEFT' ? 'old' : 'new', t.line)
    const list = map.get(key) ?? []
    list.push(t)
    map.set(key, list)
  }
  return map
}

/** Only the viewer's drafts (their pending review): nobody else sees it yet. */
export function isDraftOnly(thread: GhPrReviewThread): boolean {
  return thread.comments.length > 0 && thread.comments.every((c) => c.pending === true)
}

/** Open threads others can see (a draft-only thread is not waiting on anyone). */
export function unresolvedCount(threads: GhPrReviewThread[]): number {
  return threads.filter((t) => !t.isResolved && !isDraftOnly(t)).length
}

// --- Activity ---

export type ActivityEntry =
  | { kind: 'opened'; at: string; author: string; key: string }
  | { kind: 'comment'; at: string; event: GhPrComment; key: string }
  | { kind: 'review'; at: string; event: GhPrComment; key: string }
  | { kind: 'commits'; at: string; author: string; commits: GhPrCommit[]; key: string }
  | { kind: 'thread'; at: string; thread: GhPrReviewThread; key: string }

/**
 * One chronological activity list: the opening, general comments, reviews,
 * line threads (at their first comment) and runs of commits by one author.
 * A review with no body whose only content is its threads is dropped: the
 * threads themselves carry it.
 */
export function buildActivity(
  pr: Pick<GhPrDetail, 'author' | 'createdAt'>,
  events: GhPrTimelineEvent[],
  threads: GhPrReviewThread[]
): ActivityEntry[] {
  const items: ActivityEntry[] = [
    { kind: 'opened', at: pr.createdAt, author: pr.author, key: 'opened' }
  ]
  for (const e of events) {
    if (e.type === 'commit') continue
    if (e.type === 'comment') {
      items.push({ kind: 'comment', at: e.createdAt, event: e, key: `c:${e.id}` })
    } else if (e.body.trim() || e.reviewState !== 'COMMENTED') {
      items.push({ kind: 'review', at: e.createdAt, event: e, key: `r:${e.id}` })
    }
  }
  for (const t of threads) {
    const first = t.comments[0]
    if (first) items.push({ kind: 'thread', at: first.createdAt, thread: t, key: `t:${t.id}` })
  }
  const commits = events.filter((e): e is GhPrCommit => e.type === 'commit')
  for (const c of commits) {
    items.push({
      kind: 'commits',
      at: c.createdAt,
      author: c.author,
      commits: [c],
      key: `k:${c.oid}`
    })
  }
  items.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  // Fold adjacent commits by the same author into one entry.
  const out: ActivityEntry[] = []
  for (const it of items) {
    const prev = out[out.length - 1]
    if (it.kind === 'commits' && prev?.kind === 'commits' && prev.author === it.author) {
      prev.commits.push(...it.commits)
      continue
    }
    out.push(it.kind === 'commits' ? { ...it, commits: [...it.commits] } : it)
  }
  return out
}

/** Explicit fold state per activity entry key; missing = the entry's default. */
export type ActivityFolds = Readonly<Record<string, boolean>>

/** Entries with a body to hide: the opening (the description), comments, reviews with text, line threads. */
export function isFoldable(e: ActivityEntry): boolean {
  return (
    e.kind === 'opened' ||
    e.kind === 'comment' ||
    e.kind === 'thread' ||
    (e.kind === 'review' && !!e.event.body.trim())
  )
}

/** Folded = header only. Resolved threads start folded, everything else open. */
export function isFolded(e: ActivityEntry, folds: ActivityFolds): boolean {
  return folds[e.key] ?? (e.kind === 'thread' && e.thread.isResolved)
}

/** Collapse all / Expand all: one explicit state for every foldable entry. */
export function foldAll(entries: ActivityEntry[], folded: boolean): Record<string, boolean> {
  return Object.fromEntries(entries.filter(isFoldable).map((e) => [e.key, folded]))
}

// --- Status ---

export type Tone = 'ok' | 'warn' | 'bad' | 'muted' | 'merged'

export interface StatusSummary {
  label: string
  detail: string
  tone: Tone
}

export function prStatus(d: GhPrDetail): StatusSummary {
  if (d.state === 'MERGED') return { label: 'Merged', detail: '', tone: 'merged' }
  if (d.state === 'CLOSED') return { label: 'Closed', detail: '', tone: 'muted' }
  if (d.isDraft) return { label: 'Draft', detail: 'Not ready for review', tone: 'muted' }
  if (d.mergeable === 'CONFLICTING') return { label: 'Open', detail: 'Conflicts', tone: 'bad' }
  if (d.reviewDecision === 'CHANGES_REQUESTED')
    return { label: 'Open', detail: 'Changes requested', tone: 'bad' }
  if (d.checks.some((c) => c.state === 'FAILURE'))
    return { label: 'Open', detail: 'Checks failing', tone: 'bad' }
  if (d.reviewDecision === 'REVIEW_REQUIRED')
    return { label: 'Open', detail: 'Waiting for review', tone: 'warn' }
  if (d.checks.some((c) => c.state === 'PENDING'))
    return { label: 'Open', detail: 'Checks running', tone: 'warn' }
  if (d.mergeStateStatus === 'BLOCKED') return { label: 'Open', detail: 'Blocked', tone: 'warn' }
  return { label: 'Open', detail: 'Ready to merge', tone: 'ok' }
}

export interface ChecksSummary {
  label: string
  tone: Tone
  passed: number
  total: number
}

export function checksSummary(checks: GhPrCheck[]): ChecksSummary {
  const counted = checks.filter((c) => c.state !== 'SKIPPED' && c.state !== 'NEUTRAL')
  const failed = counted.filter((c) => c.state === 'FAILURE').length
  const pending = counted.filter((c) => c.state === 'PENDING').length
  const passed = counted.filter((c) => c.state === 'SUCCESS').length
  const total = counted.length
  if (checks.length === 0) return { label: 'No checks', tone: 'muted', passed: 0, total: 0 }
  if (failed) return { label: `${failed} failing`, tone: 'bad', passed, total }
  if (pending) return { label: `${pending} running`, tone: 'warn', passed, total }
  return { label: 'All passed', tone: 'ok', passed, total }
}

/** Failing first, then running, then the rest — each by name. */
export function orderChecks(checks: GhPrCheck[]): GhPrCheck[] {
  const rank = (c: GhPrCheck) =>
    c.state === 'FAILURE' ? 0 : c.state === 'PENDING' ? 1 : c.state === 'CANCELLED' ? 2 : 3
  return [...checks].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
}

export function checkDuration(c: GhPrCheck): string {
  if (!c.startedAt || !c.completedAt) return ''
  const s = Math.max(0, Math.round((Date.parse(c.completedAt) - Date.parse(c.startedAt)) / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}

/** Nothing in the way of merging now: the header offers the merge itself, else "Merge when ready". */
export function readyToMerge(d: GhPrDetail): boolean {
  return d.state === 'OPEN' && prStatus(d).tone === 'ok'
}

export type DiffBar = 'add' | 'del' | 'none'

/** GitHub's five-block diffstat: blocks split by the share of added vs deleted lines. */
export function diffBars(additions: number, deletions: number): DiffBar[] {
  const total = additions + deletions
  if (total === 0) return Array<DiffBar>(5).fill('none')
  let add = Math.round((additions / total) * 5)
  if (additions > 0 && add === 0) add = 1
  if (deletions > 0 && add === 5) add = 4
  return Array.from({ length: 5 }, (_, i) => (i < add ? 'add' : 'del'))
}

export function branchSummary(d: GhPrDetail): { label: string; behind: boolean } {
  if (d.state !== 'OPEN') return { label: `${d.headRefName} → ${d.baseRefName}`, behind: false }
  if (d.mergeable === 'CONFLICTING')
    return { label: `Conflicts with ${d.baseRefName}`, behind: true }
  if (d.behindBy && d.behindBy > 0)
    return {
      label: `${d.behindBy} commit${d.behindBy === 1 ? '' : 's'} behind ${d.baseRefName}`,
      behind: true
    }
  if (d.mergeStateStatus === 'BEHIND') return { label: `Behind ${d.baseRefName}`, behind: true }
  return { label: `Up to date with ${d.baseRefName}`, behind: false }
}
