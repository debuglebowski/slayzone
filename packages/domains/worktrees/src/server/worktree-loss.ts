/**
 * What removing a worktree would lose — read before a Done removes it (the Complete
 * dialog, `slay tasks done --remove-worktree`). Runs where the worktree is (a git op,
 * `getWorktreeLossReport`, routed to the computer holding it).
 *
 * Lost with the folder: uncommitted changes, and commits on no branch, tag or remote
 * (a detached HEAD's own commits). Kept, but worth saying: commits only on the
 * worktree's branch (Done never deletes branches) — not pushed, not merged.
 */
import { existsSync } from 'node:fs'
import type { CompletionWorktreeLink } from '@slayzone/task-contracts'
import { execGit } from './exec-async'
import { getDefaultBranch } from './git-worktree'

export type WorktreeLossReport = Omit<CompletionWorktreeLink, 'path' | 'shared' | 'error'>

/** Listed files at most (the counts are whole). */
const MAX_FILES = 50

const NOTHING: WorktreeLossReport = {
  exists: false,
  branch: null,
  uncommitted: { staged: 0, unstaged: 0, untracked: 0, files: [] },
  unreachableCommits: 0,
  unpushedCommits: 0,
  unmergedCommits: 0,
  defaultBranch: null
}

const count = async (cwd: string, args: string[]): Promise<number> =>
  Number((await execGit(['rev-list', '--count', ...args], { cwd })).trim()) || 0

export async function getWorktreeLossReport(worktreePath: string): Promise<WorktreeLossReport> {
  if (!existsSync(worktreePath)) return NOTHING
  const cwd = worktreePath

  const status = await execGit(['status', '--porcelain', '-z'], { cwd })
  const uncommitted = { staged: 0, unstaged: 0, untracked: 0, files: [] as string[] }
  const entries = status.split('\0')
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]
    if (e.length < 4) continue
    const x = e[0]
    const y = e[1]
    if (x === '?') uncommitted.untracked++
    else {
      if (x !== ' ') uncommitted.staged++
      if (y !== ' ') uncommitted.unstaged++
    }
    if (uncommitted.files.length < MAX_FILES) uncommitted.files.push(e.slice(3))
    // A rename/copy names its source in the next entry.
    if (x === 'R' || x === 'C') i++
  }

  const branch =
    (
      await execGit(['symbolic-ref', '--quiet', '--short', 'HEAD'], { cwd }).catch(() => '')
    ).trim() || null
  const hasRemotes =
    (await execGit(['for-each-ref', '--count=1', '--format=x', 'refs/remotes'], { cwd })).trim()
      .length > 0
  // A commit on no ref but HEAD: `--branches` names the worktree's own branch too, so
  // a branch's commits are reachable; a detached HEAD's own are not.
  const unreachableCommits = await count(cwd, [
    'HEAD',
    '--not',
    '--branches',
    '--tags',
    '--remotes'
  ])
  // Nothing to push to: "not pushed" says nothing (unmerged does).
  const unpushedCommits = hasRemotes ? await count(cwd, ['HEAD', '--not', '--remotes']) : 0

  let defaultBranch: string | null = null
  let unmergedCommits = 0
  try {
    defaultBranch = await getDefaultBranch(cwd)
    // The local branch when there is one (the user's merges land there first), else origin's.
    const ref = (await execGit(
      ['rev-parse', '--verify', '--quiet', `refs/heads/${defaultBranch}`],
      {
        cwd
      }
    ).catch(() => ''))
      ? `refs/heads/${defaultBranch}`
      : `refs/remotes/origin/${defaultBranch}`
    unmergedCommits = await count(cwd, ['HEAD', '--not', ref])
  } catch {
    defaultBranch = null
  }

  return {
    exists: true,
    branch,
    uncommitted,
    unreachableCommits,
    unpushedCommits,
    unmergedCommits,
    defaultBranch
  }
}
