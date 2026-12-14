/**
 * What removing a worktree would lose (`getWorktreeLossReport`) — real git, temp repos.
 */
import { afterAll, describe, expect, test } from 'vitest'
import { execSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { getWorktreeLossReport } from './worktree-loss.js'

const env = {
  ...process.env,
  GIT_AUTHOR_NAME: 'T',
  GIT_AUTHOR_EMAIL: 't@t',
  GIT_COMMITTER_NAME: 'T',
  GIT_COMMITTER_EMAIL: 't@t'
}
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'slz-wt-loss-'))
const repo = path.join(root, 'repo')
fs.mkdirSync(repo)
const git = (cmd: string, cwd = repo) => execSync(cmd, { cwd, encoding: 'utf-8', env }).trim()
git('git init -b main')
fs.writeFileSync(path.join(repo, 'a.txt'), 'a')
git('git add -A && git commit -m init')
afterAll(() => fs.rmSync(root, { recursive: true, force: true }))

const worktree = (name: string, args: string) => {
  const wt = path.join(root, name)
  git(`git worktree add ${args} ${wt}`)
  return wt
}
const commit = (wt: string, file: string) => {
  fs.writeFileSync(path.join(wt, file), file)
  git(`git add -A && git commit -m ${file}`, wt)
}

describe('getWorktreeLossReport', () => {
  test('a clean worktree on main loses nothing', async () => {
    const wt = worktree('clean', '--detach')
    const r = await getWorktreeLossReport(wt)
    expect(r).toMatchObject({
      exists: true,
      branch: null,
      uncommitted: { staged: 0, unstaged: 0, untracked: 0, files: [] },
      unreachableCommits: 0,
      unmergedCommits: 0,
      defaultBranch: 'main'
    })
  })

  test('uncommitted changes are counted and listed', async () => {
    const wt = worktree('dirty', '--detach')
    fs.writeFileSync(path.join(wt, 'a.txt'), 'changed')
    fs.writeFileSync(path.join(wt, 'new.txt'), 'new')
    fs.writeFileSync(path.join(wt, 'staged.txt'), 's')
    git('git add staged.txt', wt)
    const r = await getWorktreeLossReport(wt)
    expect(r.uncommitted).toMatchObject({ staged: 1, unstaged: 1, untracked: 1 })
    expect([...r.uncommitted.files].sort()).toEqual(['a.txt', 'new.txt', 'staged.txt'])
  })

  test('commits on a detached HEAD are on no branch: lost', async () => {
    const wt = worktree('detached', '--detach')
    commit(wt, 'x.txt')
    const r = await getWorktreeLossReport(wt)
    expect(r.branch).toBeNull()
    expect(r.unreachableCommits).toBe(1)
    expect(r.unmergedCommits).toBe(1)
  })

  test('commits on a branch are kept: not pushed, not merged', async () => {
    const wt = worktree('branch', '-b feat')
    commit(wt, 'y.txt')
    commit(wt, 'z.txt')
    const r = await getWorktreeLossReport(wt)
    expect(r.branch).toBe('feat')
    expect(r.unreachableCommits).toBe(0)
    // No remote: nothing to push to; "not merged" says it.
    expect(r.unpushedCommits).toBe(0)
    expect(r.unmergedCommits).toBe(2)
  })

  test('with a remote: commits on no remote are not pushed', async () => {
    const remote = path.join(root, 'remote.git')
    git(`git init --bare ${remote}`)
    git(`git remote add origin ${remote}`)
    git('git push -q origin main')
    const wt = worktree('pushed', '-b feat2')
    commit(wt, 'p.txt')
    git('git push -q -u origin feat2', wt)
    commit(wt, 'q.txt')
    const r = await getWorktreeLossReport(wt)
    expect(r.unpushedCommits).toBe(1)
    expect(r.unmergedCommits).toBe(2)
  })

  test('a folder already gone reports exists: false', async () => {
    const r = await getWorktreeLossReport(path.join(root, 'nope'))
    expect(r.exists).toBe(false)
  })
})
