import type { Page } from '@slayzone/platform/bounded-reads'
import type { GitDiffDeferred } from './git-text'
export interface CreateWorktreeOpts {
  repoPath: string
  targetPath: string
  branch?: string
  sourceBranch?: string
  /** Whose worktree this is: the task it is for, else its project (the path scope). */
  taskId?: string
  projectId?: string
  /** Correlation id for phase progress events. Omit → no progress emitted. */
  requestId?: string
}

export interface WorktreeSubmoduleResult {
  ran: boolean
  success?: boolean
  output?: string
  reason?: 'no-gitmodules' | 'skipped' | 'failed' | 'timeout'
}

export interface CreateWorktreeResult {
  setupResult: {
    ran: boolean
    success?: boolean
    /** The output (its last 1 MiB when longer: `outputTruncated`). */
    output?: string
    outputBytes?: number
    outputTruncated?: true
  }
  submoduleResult: WorktreeSubmoduleResult
}

export type CreateWorktreePhase = 'creating' | 'copying' | 'submodules' | 'setup' | 'done'

export interface CreateWorktreePhaseEvent {
  requestId: string
  phase: CreateWorktreePhase
}

export interface IgnoredFileNode {
  name: string
  path: string
  isDirectory: boolean
  /** Byte size (files only, 0 for dirs) */
  size: number
  /** Number of descendant files */
  fileCount: number
  children: IgnoredFileNode[]
}

/**
 * One entry of the copy dialog's lazy ignored-file tree: a file, or a directory
 * with the number of ignored files under it (its children load on expand, page by
 * page). `size` is set for root-level files only (0 otherwise), as before.
 */
export interface IgnoredEntry {
  name: string
  path: string
  isDirectory: boolean
  size: number
  fileCount: number
}

/** A preset's selection root: a file, or a directory whose whole subtree is selected. */
export interface IgnoredMatch {
  path: string
  isDirectory: boolean
  fileCount: number
}

/** `openIgnoredTree`: the index's id, its total, and the root's first page. */
export interface IgnoredTreeOpen {
  treeId: string
  totalFiles: number
  root: Page<IgnoredEntry>
}

// --- Copy presets ---

export interface WorktreeCopyPreset {
  id: string
  name: string
  pathGlobs: string[] // empty = all ignored files
}

export const DEFAULT_COPY_PRESETS: WorktreeCopyPreset[] = [
  { id: 'all-ignored', name: 'All ignored files', pathGlobs: [] },
  { id: 'env-only', name: 'Env files only', pathGlobs: ['.env*', '*.local'] },
  { id: 'docs-and-env', name: 'Docs + env', pathGlobs: ['docs/**', '*.md', '.env*', '*.local'] }
]

export interface DetectedWorktree {
  path: string
  branch: string | null
  isMain: boolean
  isDirty?: boolean
  color?: string
}

export interface MergeResult {
  success: boolean
  merged: boolean
  conflicted: boolean
  error?: string
}

export interface MergeWithAIResult {
  success?: boolean
  resolving?: boolean
  sessionId?: string
  conflictedFiles?: string[]
  prompt?: string
  error?: string
}

export interface ConflictFileContent {
  path: string
  base: string | null
  ours: string | null
  theirs: string | null
  merged: string | null
}

export interface ConflictAnalysis {
  summary: string
  suggestion: string
}

// --- Rebase / merge context ---

export interface RebaseProgress {
  current: number // 1-based index of current commit
  total: number
  commits: RebaseCommitInfo[]
}

export interface RebaseCommitInfo {
  hash: string
  shortHash: string
  message: string
  status: 'applied' | 'current' | 'pending'
}

// --- General tab data ---

export interface CommitInfo {
  hash: string
  shortHash: string
  message: string
  author: string
  relativeDate: string
}

export interface AheadBehind {
  ahead: number
  behind: number
}

export interface StatusSummary {
  staged: number
  unstaged: number
  untracked: number
}

export interface GitSyncResult {
  success: boolean
  error?: string
}

// --- Pull Request (gh CLI) ---

export interface GhPullRequest {
  number: number
  title: string
  body: string
  url: string
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  headRefName: string
  baseRefName: string
  /** Head branch lives in another repo (a fork) — its name alone doesn't identify it. */
  isCrossRepository: boolean
  isDraft: boolean
  author: string
  createdAt: string
  reviewDecision: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | ''
  statusCheckRollup: 'SUCCESS' | 'FAILURE' | 'PENDING' | ''
}

// --- PR detail (the PR panel's one rich read) ---

export type GhPrCheckState = 'SUCCESS' | 'FAILURE' | 'PENDING' | 'SKIPPED' | 'NEUTRAL' | 'CANCELLED'

/** One CI check (a CheckRun or a commit StatusContext) on the PR's head commit. */
export interface GhPrCheck {
  name: string
  /** Workflow name for an Actions check run, else undefined. */
  workflow?: string
  state: GhPrCheckState
  startedAt: string | null
  completedAt: string | null
  url: string | null
}

/** A requested or reviewing reviewer; a reviewer who reviewed shows their latest review. */
export interface GhPrReviewer {
  /** Shown name: a user's login, a team's name. */
  login: string
  /** What GitHub requests a review from: a user's login, a team's `org/slug`. */
  requestAs: string
  isTeam: boolean
  state: 'REQUESTED' | 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED' | 'DISMISSED'
}

export interface GhPrDetailCommit {
  oid: string
  abbreviatedOid: string
  /** First parent; null for a root commit. The base of a "this commit only" diff. */
  parentOid: string | null
  messageHeadline: string
  messageBody: string
  author: string
  committedDate: string
  additions: number
  deletions: number
}

export interface GhPrThreadComment {
  /** GraphQL node id. */
  id: string
  databaseId: number
  author: string
  body: string
  createdAt: string
  /**
   * A draft in the gh user's pending review: only they see it until they submit.
   * Optional: an older computer omits it (= not a draft).
   */
  pending?: boolean
}

/** A line-anchored review thread. */
export interface GhPrReviewThread {
  /** GraphQL node id (resolve / reply target). */
  id: string
  isResolved: boolean
  isOutdated: boolean
  path: string
  /** Line in the current diff; null when outdated. */
  line: number | null
  originalLine: number | null
  startLine: number | null
  diffSide: 'LEFT' | 'RIGHT'
  comments: GhPrThreadComment[]
}

export interface GhPrFileState {
  path: string
  additions: number
  deletions: number
  viewed: 'VIEWED' | 'UNVIEWED' | 'DISMISSED'
}

export interface GhPrDetail extends GhPullRequest {
  /** GraphQL node id of the PR. */
  id: string
  headRefOid: string
  additions: number
  deletions: number
  changedFiles: number
  mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN'
  mergeStateStatus:
    | 'BEHIND'
    | 'BLOCKED'
    | 'CLEAN'
    | 'DIRTY'
    | 'DRAFT'
    | 'HAS_HOOKS'
    | 'UNKNOWN'
    | 'UNSTABLE'
  /**
   * Commits the head is behind its base; null when unknown (e.g. a fork head). Not
   * part of `getPrDetail`'s read: the panel asks `getPrBehindBy` alongside it.
   */
  behindBy: number | null
  autoMerge: { method: MergeStrategy; enabledBy: string } | null
  labels: string[]
  reviewers: GhPrReviewer[]
  checks: GhPrCheck[]
  /** Oldest first. */
  commits: GhPrDetailCommit[]
  threads: GhPrReviewThread[]
  files: GhPrFileState[]
  /** The gh user (whose review / viewed state this is). */
  viewerLogin: string
  /** The viewer's latest submitted review; null = none. Optional: an older computer omits it. */
  viewerLastReview?: GhPrViewerReview | null
  /** The viewer's unsent review holding their draft comments; null = none. Optional: an older computer omits it. */
  pendingReview?: GhPrPendingReview | null
}

/** The gh user's unsent review: their draft line comments wait in it. */
export interface GhPrPendingReview {
  /** GraphQL node id. */
  id: string
  commitOid: string | null
  /** Draft comments in it. */
  comments: number
}

/** A review the viewer submitted, and the head it reviewed. */
export interface GhPrViewerReview {
  /** The PR head when the review was submitted. */
  commitOid: string
  state: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED' | 'DISMISSED'
  submittedAt: string | null
}

/** What `getPrDetail` reads: the detail, less `behindBy` (its own read, `getPrBehindBy`). */
export interface GhPrDetailRead extends Omit<GhPrDetail, 'behindBy'> {
  /**
   * False: a `pages: 'first'` read left more pages of review threads, files, commits
   * or checks unread — those lists are partial until the `'all'` read lands.
   */
  complete: boolean
}

export type GhPrReviewEvent = 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT'

export interface SubmitPrReviewInput {
  repoPath: string
  prNumber: number
  event: GhPrReviewEvent
  body: string
  /**
   * Head the user reviewed: the review is recorded on it, so commits pushed while they
   * read show as new since their review. Omitted = the PR's head at submit time. Not
   * used when a pending review goes out (its drafts already sit on their commit).
   */
  commitId?: string
}

export interface PrThreadInput {
  repoPath: string
  threadId: string
}

export interface AddPrLineCommentInput {
  repoPath: string
  prNumber: number
  /** Head commit the line belongs to. */
  commitId: string
  path: string
  line: number
  side: 'LEFT' | 'RIGHT'
  body: string
}

export interface GhPrComment {
  id: string
  author: string
  body: string
  createdAt: string
  /** 'comment' = general PR comment, 'review' = review body */
  type: 'comment' | 'review'
  /** Only for review type */
  reviewState?: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED' | 'DISMISSED'
  /** Files commented on in this review */
  reviewFiles?: string[]
}

export interface GhPrCommit {
  type: 'commit'
  oid: string
  messageHeadline: string
  author: string
  createdAt: string
}

export type GhPrTimelineEvent = GhPrComment | GhPrCommit

export interface CreatePrInput {
  repoPath: string
  title: string
  body: string
  baseBranch: string
  draft?: boolean
}

export interface CreatePrResult {
  url: string
  number: number
}

// --- Merge PR ---

export type MergeStrategy = 'merge' | 'squash' | 'rebase'

export interface MergePrInput {
  repoPath: string
  prNumber: number
  strategy: MergeStrategy
  deleteBranch?: boolean
  auto?: boolean
}

// --- Edit comment ---

export interface EditPrCommentInput {
  repoPath: string
  commentId: string
  body: string
}

// --- Branch tab data ---

export interface BranchDetail {
  name: string
  lastCommit: CommitInfo
  upstream: string | null
  aheadBehindUpstream: AheadBehind | null
  aheadBehindDefault: AheadBehind | null
  isDefault: boolean
  isCurrent: boolean
}

export interface BranchListResult {
  branches: BranchDetail[]
  defaultBranch: string
}

export interface DeleteBranchResult {
  success: boolean
  error?: string
}

export interface PruneResult {
  pruned: string[]
}

export interface DiffStatsSummary {
  filesChanged: number
  insertions: number
  deletions: number
}

export interface WorktreeMetadata {
  path: string
  diskSize: string
  createdAt: string | null
}

// --- Commit graph config ---

export interface CommitGraphConfig {
  /** Branch shown as the left/base column (resolved at runtime, not user-editable) */
  baseBranch: string
  /** Show individual commits vs collapsed summaries */
  collapsed: boolean
  /** Show branches forked from or behind base branch */
  showBranches: boolean
  /** Collapsed only: break collapse groups at tagged commits */
  breakOnTags: boolean
  /** Collapsed only: break collapse groups at merged PR commits */
  breakOnMerges: boolean
}

// --- DAG graph data ---

export interface DagCommit {
  hash: string
  shortHash: string
  message: string
  author: string
  relativeDate: string
  parents: string[]
  refs: string[]
}

// --- Resolved graph data (git-ref semantics pre-resolved) ---

export interface ResolvedCommit {
  hash: string
  shortHash: string
  message: string
  author: string
  relativeDate: string
  parents: string[]
  /** Owning branch name, already resolved (no "origin/", "HEAD ->") */
  branch: string
  /** Display labels pointing at this commit (e.g. ["main"]) */
  branchRefs: string[]
  tags: string[]
  isBranchTip: boolean
  isHead: boolean
  /** Branch name this commit came from, extracted from merge commit message (deleted PR branches) */
  mergedFrom?: string
}

export interface ResolvedGraph {
  commits: ResolvedCommit[]
  /** Branch that gets base color */
  baseBranch: string
  /** All branch names present, ordered by priority */
  branches: string[]
}

/**
 * The git panel's header read in one answer (`getGitSummary`): the repo check, the
 * project checkout's branch and remote, the task checkout's branch, the status and
 * the upstream ahead/behind of the active branch.
 * - `checkFailed`: the repo check itself failed (git could not be started, the
 *   request could not reach the computer) — not the same as "not a repo".
 * - `readFailed`: a repo, but a read after the check failed — keep what is shown.
 */
export type GitSummary =
  | {
      kind: 'repo'
      branch: string | null
      remoteUrl: string | null
      /** The branch at `checkoutPath`; null without one. */
      checkoutBranch: string | null
      /** Of `statusPath`; null without one. */
      status: StatusSummary | null
      /** Of the active branch (the checkout's, else the project's) at `statusPath`. */
      upstream: AheadBehind | null
    }
  | { kind: 'notRepo' }
  | { kind: 'readFailed' }
  | { kind: 'checkFailed'; message: string }

/** The commit graph read in one answer (`getBranchGraph`), with the branch it is of. */
export interface BranchGraphRead {
  /** The checked-out branch (null: detached / unknown). */
  branch: string | null
  graph: ResolvedGraph
}

export interface ForkGraphResult {
  graph: ResolvedGraph
  forkPoint: string
  /** Number of commits on the active (feature) branch since fork */
  featureCount: number
  /** Number of commits on the compare (base) branch since fork */
  baseCount: number
}

export interface RebaseOntoResult {
  success: boolean
  conflicted?: boolean
  error?: string
}

// --- Stash ---

export interface StashEntry {
  /** 0-based index, matches `stash@{N}` */
  index: number
  /** Short SHA of the stash commit */
  sha: string
  /** Reflog-style message (e.g. "WIP on main: 1a2b3c Some commit") */
  rawMessage: string
  /** User-provided or auto-generated label */
  message: string
  /** Branch the stash was created on */
  branch: string
  /** Unix timestamp (seconds) */
  createdAt: number
  filesChanged: number
  insertions: number
  deletions: number
  includesUntracked: boolean
}

export interface StashApplyResult {
  success: boolean
  conflicted: boolean
  error?: string
}

// --- Repo discovery (multi-repo + submodules) ---

export type RepoKind = 'project-root' | 'child-repo' | 'submodule'

export interface RepoEntry {
  /** Absolute path */
  path: string
  /** Display name: relative-from-projectPath, falling back to basename */
  name: string
  kind: RepoKind
  /** Submodule → containing repo absolute path; null otherwise */
  parentPath: string | null
  /** True if this entry matches the task's resolved repo (worktree or selected child) */
  isTaskBound: boolean
  /** Has a .gitmodules file (cheap hint for "init submodules" affordance) */
  hasGitmodules: boolean
}

export interface ListProjectReposOpts {
  /** Path of the task's worktree (or task-bound child repo). Used to flip isTaskBound. */
  taskBoundPath?: string | null
}

export interface GitDiffSnapshot {
  targetPath: string
  files: string[]
  stagedFiles: string[]
  unstagedFiles: string[]
  untrackedFiles: string[]
  unstagedPatch: string
  stagedPatch: string
  generatedAt: string
  isGitRepo: boolean
  /**
   * A paged snapshot (`opts.paged`) over its byte budget: the files whose patches
   * it left out. Absent = the patches are whole (always, from an older computer).
   */
  deferred?: GitDiffDeferred
}
