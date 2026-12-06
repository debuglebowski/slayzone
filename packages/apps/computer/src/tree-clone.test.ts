/**
 * The whole-folder clone, for real, on the volume the tests run on (APFS on macOS):
 * one `clonefile(2)` call through `@reflink/reflink` (a worktree's node_modules in
 * seconds), else `/bin/cp -cR` (one clone per file, ~15× slower), else nothing.
 * `@reflink/reflink` documents files; cloning a folder is `clonefile`'s own behaviour
 * it passes through — this suite is what catches a version that stops doing so.
 */
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cloneTree } from './tree-clone'

let base: string
let src: string

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'tree-clone-real-')))
  src = join(base, 'src')
  mkdirSync(join(src, 'pkg', 'bin'), { recursive: true })
  mkdirSync(join(src, '.bin'))
  writeFileSync(join(src, 'pkg', 'index.js'), 'module.exports = 1\n')
  writeFileSync(join(src, 'pkg', 'bin', 'spawn-helper'), '#!/bin/sh\n')
  chmodSync(join(src, 'pkg', 'bin', 'spawn-helper'), 0o755)
  symlinkSync('../pkg/bin/spawn-helper', join(src, '.bin', 'helper'))
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

/** The clone is the tree: contents, the executable bit, links as links. */
function expectSameTree(dest: string): void {
  expect(readFileSync(join(dest, 'pkg', 'index.js'), 'utf-8')).toBe('module.exports = 1\n')
  expect(statSync(join(dest, 'pkg', 'bin', 'spawn-helper')).mode & 0o777).toBe(0o755)
  expect(lstatSync(join(dest, '.bin', 'helper')).isSymbolicLink()).toBe(true)
  expect(readlinkSync(join(dest, '.bin', 'helper'))).toBe('../pkg/bin/spawn-helper')
  expect(readdirSync(dest).sort()).toEqual(['.bin', 'pkg'])
}

describe.runIf(process.platform === 'darwin')('on macOS', () => {
  it('clones a folder in one clonefile call', async () => {
    const dest = join(base, 'dest')
    expect(await cloneTree(src, dest)).toBe('clonefile')
    expectSameTree(dest)
  })

  it('without the native clone, clones with cp -cR', async () => {
    const dest = join(base, 'dest')
    expect(await cloneTree(src, dest, { reflink: null })).toBe('cp')
    expectSameTree(dest)
  })

  it('a native clone that fails part-way is cleared before cp -cR runs', async () => {
    const dest = join(base, 'dest')
    const failing = {
      reflinkFile: async (_s: string, d: string): Promise<number> => {
        mkdirSync(join(d, 'half'), { recursive: true })
        throw new Error('ENOSPC')
      }
    }
    expect(await cloneTree(src, dest, { reflink: failing })).toBe('cp')
    expectSameTree(dest) // not dest/src, not dest/half
  })

  it('a target that exists is never cloned into', async () => {
    const dest = join(base, 'dest')
    mkdirSync(dest)
    expect(await cloneTree(src, dest)).toBeNull()
    expect(readdirSync(dest)).toEqual([])
  })
})

describe.runIf(process.platform !== 'darwin')('elsewhere', () => {
  it('has no folder clone: the caller copies file by file', async () => {
    expect(await cloneTree(src, join(base, 'dest'))).toBeNull()
  })
})
