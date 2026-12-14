/**
 * What marking a task done does with what is linked to it — its worktree and its pull
 * request. Shared by the hub's Done (`completeTasksOp`, every entry point) and the
 * Complete dialog, so the dialog's defaults and the hub's rules are one decision.
 *
 * - The worktree: removed, or kept. A worktree whose removal would lose work
 *   (uncommitted changes, commits on no branch/tag/remote) is never removed unless the
 *   caller says to discard that work; a saved "remove" default never applies to it.
 *   Branches are never deleted, so commits on a branch survive the removal.
 *   A worktree another open task still uses is always kept.
 * - The pull request: kept, closed, or merged. A draft or conflicting PR is never
 *   merged; a saved "merge" default applies only to a PR that can be merged.
 */

/** A task's own worktree, as the computer holding it reports it. */
export interface CompletionWorktreeLink {
  path: string
  /** The folder is still on disk (gone: removing only forgets the path). */
  exists: boolean
  /** Another open task names this worktree (a subtask inherits it): always kept. */
  shared: boolean
  /** The branch checked out; null: a detached HEAD. */
  branch: string | null
  /** Uncommitted changes: lost when the worktree is removed. */
  uncommitted: { staged: number; unstaged: number; untracked: number; files: string[] }
  /** Commits on no branch, tag or remote (a detached HEAD's): lost with the worktree. */
  unreachableCommits: number
  /** Commits on no remote (kept on `branch`, when there is one). */
  unpushedCommits: number
  /** Commits not in `defaultBranch` (kept on `branch`, when there is one). */
  unmergedCommits: number
  defaultBranch: string | null
  /** Its state could not be read (computer away, git failed): treated as unsafe. */
  error?: string
}

export interface CompletionPrChecks {
  passed: number
  failed: number
  pending: number
  total: number
}

/** The task's pull request: its linked one (`pr_url`), else its own worktree's branch's. */
export interface CompletionPrLink {
  url: string
  number: number
  title: string
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  isDraft: boolean
  mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN'
  checks: CompletionPrChecks
  source: 'linked' | 'branch'
}

/** What is linked to one task. */
export interface CompletionLinks {
  taskId: string
  worktree: CompletionWorktreeLink | null
  pr: CompletionPrLink | null
  /** The PR could not be read (gh missing, offline): nothing to act on. */
  prError?: string
}

/** Removing this worktree would lose work (or its state is unknown). */
export function worktreeLosesWork(w: CompletionWorktreeLink): boolean {
  if (w.error) return true
  if (!w.exists) return false
  const u = w.uncommitted
  return u.staged + u.unstaged + u.untracked > 0 || w.unreachableCommits > 0
}

/** One line on what removing the worktree loses; null: nothing. */
export function worktreeLossText(w: CompletionWorktreeLink): string | null {
  if (w.error) return `its state could not be read (${w.error})`
  if (!w.exists) return null
  const u = w.uncommitted
  const files = u.staged + u.unstaged + u.untracked
  const parts: string[] = []
  if (files > 0) parts.push(`${files} uncommitted ${files === 1 ? 'file' : 'files'}`)
  if (w.unreachableCommits > 0)
    parts.push(
      `${w.unreachableCommits} ${w.unreachableCommits === 1 ? 'commit' : 'commits'} on no branch`
    )
  return parts.length > 0 ? parts.join(', ') : null
}

/** One line on commits the worktree's branch keeps (not pushed / not merged); null: none. */
export function worktreeBranchNote(w: CompletionWorktreeLink): string | null {
  if (!w.exists || w.error || !w.branch) return null
  const notes: string[] = []
  if (w.unpushedCommits > 0)
    notes.push(`${w.unpushedCommits} ${w.unpushedCommits === 1 ? 'commit' : 'commits'} not pushed`)
  if (w.unmergedCommits > 0 && w.defaultBranch && w.branch !== w.defaultBranch)
    notes.push(`${w.unmergedCommits} not in ${w.defaultBranch}`)
  return notes.length > 0 ? `${notes.join(', ')}: kept on branch ${w.branch}` : null
}

/** The PR can be merged now (open, not a draft, no conflict). */
export function prCanMerge(pr: CompletionPrLink): boolean {
  return pr.state === 'OPEN' && !pr.isDraft && pr.mergeable !== 'CONFLICTING'
}

/** Why the PR cannot be merged; null: it can. */
export function prMergeBlocker(pr: CompletionPrLink): string | null {
  if (pr.state !== 'OPEN') return `PR #${pr.number} is ${pr.state.toLowerCase()}`
  if (pr.isDraft) return `PR #${pr.number} is a draft`
  if (pr.mergeable === 'CONFLICTING') return `PR #${pr.number} has conflicts`
  return null
}

export type WorktreeChoice = 'remove' | 'keep'
export type PrChoice = 'keep' | 'close' | 'merge'
export type PrMergeStrategy = 'squash' | 'merge' | 'rebase'

/** What completing does with the task's worktree when nobody says: ask (the dialog). */
export type CompleteWorktreeDefault = 'ask' | 'remove' | 'keep'
/** What completing does with the task's open PR when nobody says: ask (the dialog). */
export type CompletePrDefault = 'ask' | 'keep' | 'close' | 'merge'

/** Per-user settings; unset = `ask`. */
export const COMPLETE_WORKTREE_SETTING = 'complete_task_worktree'
export const COMPLETE_PR_SETTING = 'complete_task_pr'

export const COMPLETE_WORKTREE_OPTIONS: ReadonlyArray<readonly [CompleteWorktreeDefault, string]> =
  [
    ['ask', 'Ask'],
    ['remove', 'Remove'],
    ['keep', 'Keep']
  ]
export const COMPLETE_PR_OPTIONS: ReadonlyArray<readonly [CompletePrDefault, string]> = [
  ['ask', 'Ask'],
  ['keep', 'Keep'],
  ['close', 'Close'],
  ['merge', 'Merge']
]

export function parseCompleteWorktreeDefault(
  value: string | null | undefined
): CompleteWorktreeDefault {
  return value === 'remove' || value === 'keep' ? value : 'ask'
}
export function parseCompletePrDefault(value: string | null | undefined): CompletePrDefault {
  return value === 'keep' || value === 'close' || value === 'merge' ? value : 'ask'
}

/**
 * What a Done does with what is linked. Absent: nothing (Done as before this existed —
 * MCP, a drag, the PR watcher). `'default'`: the user's saved default, under its
 * safety rules (the CLI without flags).
 */
export interface CompletionLinkedInput {
  worktree?: WorktreeChoice | 'default'
  pr?: PrChoice | 'default'
  mergeStrategy?: PrMergeStrategy
  /** Remove the worktree even though that loses work (CLI `--discard-changes`). */
  discardChanges?: boolean
}

/** One task's linked actions, decided. */
export interface LinkedPlan {
  taskId: string
  worktree: WorktreeChoice
  pr: PrChoice
  /** Why a `'default'` (or a link's state) kept it — shown to the caller. */
  worktreeNote?: string
  prNote?: string
}

/** An explicit choice that cannot be carried out safely: the whole Done is refused. */
export class LinkedActionRefusedError extends Error {
  override name = 'LinkedActionRefusedError'
  constructor(readonly reasons: string[]) {
    super(reasons.join('; '))
  }
}

/**
 * Decide each task's linked actions. Explicit choices that cannot be carried out
 * (remove a worktree that loses work without `discardChanges`, merge a draft) are
 * collected into one {@link LinkedActionRefusedError}; defaults never refuse — an
 * unsafe one keeps instead, with a note.
 */
export function planLinkedActions(
  links: readonly CompletionLinks[],
  input: CompletionLinkedInput,
  defaults: { worktree: CompleteWorktreeDefault; pr: CompletePrDefault }
): LinkedPlan[] {
  const refusals: string[] = []
  const plans = links.map((l): LinkedPlan => {
    const plan: LinkedPlan = { taskId: l.taskId, worktree: 'keep', pr: 'keep' }
    const short = l.taskId.slice(0, 8)

    const w = l.worktree
    const wantW = input.worktree ?? 'keep'
    if (w && wantW !== 'keep') {
      const loss = worktreeLossText(w)
      const unsafe = worktreeLosesWork(w)
      if (w.shared) {
        plan.worktreeNote = 'worktree kept: another open task uses it'
      } else if (wantW === 'remove') {
        if (unsafe && !input.discardChanges)
          refusals.push(
            `Task ${short}: removing its worktree loses ${loss}. Commit it, or pass --discard-changes`
          )
        else plan.worktree = 'remove'
      } else if (defaults.worktree === 'remove') {
        if (unsafe) plan.worktreeNote = `worktree kept: removing it loses ${loss}`
        else plan.worktree = 'remove'
      } else if (defaults.worktree === 'ask') {
        plan.worktreeNote = 'worktree kept (pass --remove-worktree to remove it)'
      }
    }

    const pr = l.pr
    const wantPr = input.pr ?? 'keep'
    if (pr && pr.state === 'OPEN' && wantPr !== 'keep') {
      const choice: CompletePrDefault = wantPr === 'default' ? defaults.pr : wantPr
      const blocker = prMergeBlocker(pr)
      if (choice === 'close') plan.pr = 'close'
      else if (choice === 'merge') {
        if (!blocker) plan.pr = 'merge'
        else if (wantPr === 'merge') refusals.push(`Task ${short}: cannot merge: ${blocker}`)
        else plan.prNote = `PR #${pr.number} kept open: ${blocker}`
      } else if (choice === 'ask')
        plan.prNote = `PR #${pr.number} kept open (pass --close-pr or --merge-pr)`
    }
    return plan
  })
  if (refusals.length > 0) throw new LinkedActionRefusedError(refusals)
  return plans
}

/** What a Done did with one task's links. */
export interface LinkedOutcome {
  taskId: string
  worktree: 'removed' | 'kept' | 'none' | 'failed'
  pr: 'closed' | 'merged' | 'kept' | 'none'
  /** Why it was kept or failed, for the caller to show. */
  notes: string[]
  prNumber?: number
}
