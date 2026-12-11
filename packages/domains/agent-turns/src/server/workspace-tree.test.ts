import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { execFile, execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeWorkspaceTree, type WorkspaceTreeGit } from './workspace-tree'

/**
 * `writeWorkspaceTree` records the working tree as HEAD plus every change on disk
 * (tracked edits and deletions, untracked files; ignored files left out), whatever
 * the user staged. It seeds its scratch index from the user's index so `git add -A`
 * re-reads only files that changed: the tree must equal the one built from a fresh
 * index (`read-tree HEAD` + `add -A`) in every case.
 */
describe('writeWorkspaceTree', () => {
  let root: string
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  const write = (path: string, text: string) => writeFileSync(join(root, path), text)
  const calls: string[][] = []
  const runner: WorkspaceTreeGit = (args, env = {}) =>
    new Promise((resolve, reject) => {
      calls.push(args)
      execFile(
        'git',
        ['-c', 'core.fsmonitor=false', ...args],
        { cwd: root, env: { ...process.env, ...env }, encoding: 'utf8' },
        (err, stdout) => (err ? reject(err) : resolve({ text: stdout }))
      )
    })
  /** The tree from a fresh index: what the snapshot always recorded. */
  const freshTree = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'workspace-tree-ref-'))
    const env = { ...process.env, GIT_INDEX_FILE: join(dir, 'index') }
    const run = (...args: string[]) =>
      execFileSync('git', args, { cwd: root, env, encoding: 'utf8' }).trim()
    try {
      run('read-tree', 'HEAD')
      run('add', '-A')
      return run('write-tree')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
  const snapshot = () => writeWorkspaceTree(runner, git('rev-parse', 'HEAD'))
  const userIndex = () => readFileSync(join(root, '.git', 'index'))

  beforeEach(() => {
    calls.length = 0
    root = mkdtempSync(join(tmpdir(), 'workspace-tree-test-'))
    git('init', '-q')
    git('config', 'user.email', 'test@example.com')
    git('config', 'user.name', 'Test')
    write('.gitignore', 'ignored*.txt\n')
    write('a.txt', 'a\n')
    write('b.txt', 'b\n')
    write('c.txt', 'c\n')
    git('add', '.')
    git('commit', '-qm', 'initial')
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('reuses the user index: add -A starts from a copy merged with HEAD', async () => {
    write('a.txt', 'a2\n')
    const before = userIndex()
    expect(await snapshot()).toBe(freshTree())
    expect(calls).toContainEqual(['read-tree', '-m', git('rev-parse', 'HEAD')])
    expect(userIndex().equals(before)).toBe(true)
  })

  it('records edits, deletions and untracked files, not ignored ones', async () => {
    write('a.txt', 'a2\n')
    rmSync(join(root, 'b.txt'))
    write('new.txt', 'new\n')
    write('ignored.txt', 'ignored\n')
    expect(await snapshot()).toBe(freshTree())
  })

  it('ignores what the user staged: staged then reverted, staged new, staged then edited', async () => {
    write('a.txt', 'staged\n')
    git('add', 'a.txt')
    write('a.txt', 'a\n')
    write('staged-new.txt', 'x\n')
    git('add', 'staged-new.txt')
    write('b.txt', 'staged\n')
    git('add', 'b.txt')
    write('b.txt', 'edited after staging\n')
    expect(await snapshot()).toBe(freshTree())
  })

  it('leaves out an ignored file the user force-added but never committed', async () => {
    write('ignored-forced.txt', 'forced\n')
    git('add', '-f', 'ignored-forced.txt')
    expect(await snapshot()).toBe(freshTree())
  })

  it('keeps a tracked file the user removed from the index only (rm --cached)', async () => {
    git('rm', '-q', '--cached', 'c.txt')
    expect(await snapshot()).toBe(freshTree())
  })

  it('reads files the index hides: skip-worktree and assume-unchanged', async () => {
    git('update-index', '--skip-worktree', 'a.txt')
    git('update-index', '--assume-unchanged', 'b.txt')
    write('a.txt', 'hidden edit\n')
    write('b.txt', 'assumed edit\n')
    expect(await snapshot()).toBe(freshTree())
  })

  it('handles intent-to-add entries', async () => {
    write('intent.txt', 'later\n')
    git('add', '-N', 'intent.txt')
    expect(await snapshot()).toBe(freshTree())
  })

  it('handles a split index', async () => {
    git('update-index', '--split-index')
    write('a.txt', 'a2\n')
    expect(await snapshot()).toBe(freshTree())
  })

  it('handles an unmerged index (a conflict)', async () => {
    git('checkout', '-qb', 'other')
    write('a.txt', 'theirs\n')
    git('commit', '-qam', 'theirs')
    git('checkout', '-q', '-')
    write('a.txt', 'ours\n')
    git('commit', '-qam', 'ours')
    try {
      git('merge', '-q', 'other')
    } catch {
      // the conflict is the point
    }
    expect(git('ls-files', '-u')).not.toBe('')
    expect(await snapshot()).toBe(freshTree())
  })

  it('re-reads a same-size edit made in the second the user index was written (racy git)', async () => {
    // a.txt is cached clean at second S, then edited (same size, mtime S again) in the
    // second the index was written: git cannot trust the cache for it and re-reads it.
    // The copy must keep that (its mtime no later than the user index's).
    git('config', 'core.trustctime', 'false')
    const s = Math.floor(Date.now() / 1000) - 1000
    utimesSync(join(root, 'a.txt'), s, s)
    git('update-index', '--refresh')
    write('a.txt', 'z\n')
    utimesSync(join(root, 'a.txt'), s, s)
    utimesSync(join(root, '.git', 'index'), s, s)
    const tree = await snapshot()
    expect(tree).toBe(freshTree())
    expect(git('ls-tree', tree, 'a.txt')).toContain(git('hash-object', 'a.txt'))
  })
})
