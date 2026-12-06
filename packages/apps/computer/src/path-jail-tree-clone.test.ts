/**
 * `copyAsync` of a folder first tries a whole-tree clone (APFS `clonefile` on macOS,
 * tree-clone.ts — a worktree's node_modules in one copy-on-write step), staged
 * in a private folder beside the target and renamed into place. The cloner is
 * faked here (it is a no-op off macOS); the jail rules around it are what's tested.
 */
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const cloneTree = vi.hoisted(() =>
  vi.fn<(src: string, dest: string) => Promise<'clonefile' | 'cp' | null>>()
)
vi.mock('./tree-clone', () => ({ cloneTree }))

import { jailedFs, setProtectedPaths } from './path-jail'

let base: string
let r: string

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'tree-clone-')))
  r = join(base, 'r')
  mkdirSync(join(r, 'src', 'pkg'), { recursive: true })
  writeFileSync(join(r, 'src', 'pkg', 'index.js'), 'x')
  symlinkSync('pkg/index.js', join(r, 'src', 'ln'))
  cloneTree.mockReset()
  cloneTree.mockImplementation(async (src, dest) => {
    cpSync(src, dest, { recursive: true, verbatimSymlinks: true })
    return 'clonefile'
  })
})
afterEach(() => {
  setProtectedPaths([])
  rmSync(base, { recursive: true, force: true })
})

const leftovers = () => readdirSync(r).filter((n) => n.startsWith('.slayzone-clone-'))

it('clones a folder to a new target in one step, staged beside it, nothing left over', async () => {
  await jailedFs.copyAsync(join(r, 'src'), join(r, 'deep', 'dst'))
  expect(cloneTree).toHaveBeenCalledTimes(1)
  const [, staged] = cloneTree.mock.calls[0]
  expect(staged.startsWith(join(r, 'deep') + '/')).toBe(true) // same folder → same volume
  expect(readFileSync(join(r, 'deep', 'dst', 'pkg', 'index.js'), 'utf-8')).toBe('x')
  expect(lstatSync(join(r, 'deep', 'dst', 'ln')).isSymbolicLink()).toBe(true)
  expect(readdirSync(join(r, 'deep'))).toEqual(['dst'])
})

it('an existing target is merged entry by entry (never replaced by a clone)', async () => {
  mkdirSync(join(r, 'dst'))
  writeFileSync(join(r, 'dst', 'keep'), 'k')
  await jailedFs.copyAsync(join(r, 'src'), join(r, 'dst'))
  expect(cloneTree).not.toHaveBeenCalled()
  expect(readFileSync(join(r, 'dst', 'keep'), 'utf-8')).toBe('k')
  expect(readFileSync(join(r, 'dst', 'pkg', 'index.js'), 'utf-8')).toBe('x')
})

it('a protected path inside the source is never cloned along', async () => {
  writeFileSync(join(r, 'src', 'pkg', 'secret'), 's')
  setProtectedPaths([join(r, 'src', 'pkg', 'secret')])
  await jailedFs.copyAsync(join(r, 'src'), join(r, 'dst'))
  expect(cloneTree).not.toHaveBeenCalled()
  expect(existsSync(join(r, 'dst', 'pkg', 'secret'))).toBe(false)
  expect(readFileSync(join(r, 'dst', 'pkg', 'index.js'), 'utf-8')).toBe('x')
})

it('a clone that fails falls back to the entry-by-entry copy, nothing left over', async () => {
  cloneTree.mockImplementation(async (_src, dest) => {
    mkdirSync(dest) // a partial clone
    writeFileSync(join(dest, 'half'), 'h')
    return null
  })
  await jailedFs.copyAsync(join(r, 'src'), join(r, 'dst'))
  expect(cloneTree).toHaveBeenCalledTimes(1)
  expect(readFileSync(join(r, 'dst', 'pkg', 'index.js'), 'utf-8')).toBe('x')
  expect(existsSync(join(r, 'dst', 'half'))).toBe(false)
  expect(leftovers()).toEqual([])
})

it('a cloner that throws falls back too', async () => {
  cloneTree.mockRejectedValue(new Error('spawn failed'))
  await jailedFs.copyAsync(join(r, 'src'), join(r, 'dst'))
  expect(readFileSync(join(r, 'dst', 'pkg', 'index.js'), 'utf-8')).toBe('x')
  expect(leftovers()).toEqual([])
})

it('a single file is never sent to the tree cloner', async () => {
  await jailedFs.copyAsync(join(r, 'src', 'pkg', 'index.js'), join(r, 'one.js'))
  expect(cloneTree).not.toHaveBeenCalled()
  expect(readFileSync(join(r, 'one.js'), 'utf-8')).toBe('x')
})
