/**
 * The git steps of task findings' "Move to task worktree", on a real repo: list what a
 * folder has uncommitted, commit only the picked files, undo that commit by its subject.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { commitPaths, listChangedFiles, uncommitLast } from './git-worktree'

let repo = ''
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8' })

beforeAll(() => {
  repo = mkdtempSync(path.join(tmpdir(), 'slz-carry-'))
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 't@t')
  git('config', 'user.name', 't')
  writeFileSync(path.join(repo, 'a.txt'), 'a\n')
  writeFileSync(path.join(repo, 'gone.txt'), 'x\n')
  git('add', '-A')
  git('commit', '-qm', 'init')
})
afterAll(() => rmSync(repo, { recursive: true, force: true }))

describe('carry commit', () => {
  it('lists changed, deleted and untracked files (one by one, odd names too)', async () => {
    writeFileSync(path.join(repo, 'a.txt'), 'changed\n')
    rmSync(path.join(repo, 'gone.txt'))
    writeFileSync(path.join(repo, 'new file.txt'), 'n\n')
    const files = await listChangedFiles(repo)
    expect(files.sort((x, y) => x.path.localeCompare(y.path))).toEqual([
      { path: 'a.txt', status: 'M' },
      { path: 'gone.txt', status: 'D' },
      { path: 'new file.txt', status: '??' }
    ])
  })

  it('commits only the picked files, then undoes that commit and nothing else', async () => {
    await commitPaths(repo, ['gone.txt', 'new file.txt'], 'SlayZone: carry')
    expect(git('log', '-1', '--format=%s').trim()).toBe('SlayZone: carry')
    expect((await listChangedFiles(repo)).map((f) => f.path)).toEqual(['a.txt'])
    expect(await uncommitLast(repo, 'someone else')).toBe(false)
    expect(await uncommitLast(repo, 'SlayZone: carry')).toBe(true)
    expect(git('log', '-1', '--format=%s').trim()).toBe('init')
    expect((await listChangedFiles(repo)).map((f) => f.path).sort()).toEqual([
      'a.txt',
      'gone.txt',
      'new file.txt'
    ])
  })
})
