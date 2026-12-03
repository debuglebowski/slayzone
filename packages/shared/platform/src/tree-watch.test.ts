/**
 * The per-directory tree watch (Linux's): Node's own recursive `fs.watch` there walks
 * the whole tree synchronously and watches every file — a computer froze ~24s per
 * watch of a monorepo. Run here in that mode on every platform.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { rescanTree, watchTree, type TreeWatcher } from './tree-watch'

const roots: string[] = []
const watchers: TreeWatcher[] = []
afterEach(() => {
  for (const w of watchers.splice(0)) w.close()
  for (const d of roots.splice(0)) rmSync(d, { recursive: true, force: true })
})

function tree(files: string[]): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'slz-tree-watch-')))
  roots.push(root)
  for (const f of files) {
    mkdirSync(join(root, f, '..'), { recursive: true })
    writeFileSync(join(root, f), 'x')
  }
  return root
}

function watch(root: string, skipDir?: (rel: string) => boolean) {
  const seen: string[] = []
  const w = watchTree(root, { mode: 'per-directory', skipDir }, (_type, name) => {
    if (name) seen.push(name)
  })
  watchers.push(w)
  return { w, seen }
}

/** Until a write to `rel` is reported (the subtree's watch is live). */
async function live(root: string, seen: string[], rel: string) {
  await vi.waitFor(
    () => {
      writeFileSync(join(root, rel), String(Math.random()))
      expect(seen).toContain(rel)
    },
    { timeout: 5000, interval: 100 }
  )
}

test('reports a change deep in the tree, root-relative', async () => {
  const root = tree(['a/b/c/file.txt', 'top.txt'])
  const { seen } = watch(root)
  await live(root, seen, 'a/b/c/file.txt')
  await live(root, seen, 'top.txt')
})

test('reports nothing for the files already there when it starts', async () => {
  const root = tree(['a/one.txt', 'a/b/two.txt', 'three.txt'])
  const { seen } = watch(root)
  await live(root, seen, 'a/b/probe.txt')
  expect(seen).not.toContain('a/one.txt')
  expect(seen).not.toContain('three.txt')
})

test('watches a directory made after it started, and what was put in it', async () => {
  const root = tree(['keep.txt'])
  const { seen } = watch(root)
  await live(root, seen, 'probe.txt')
  mkdirSync(join(root, 'new/deeper'), { recursive: true })
  writeFileSync(join(root, 'new/deeper/early.txt'), 'x')
  // Made before its directory's watch could exist: reported by the directory's scan.
  await vi.waitFor(() => expect(seen).toContain('new/deeper/early.txt'), { timeout: 5000 })
  await live(root, seen, 'new/deeper/later.txt')
})

test('never descends into a skipped directory', async () => {
  const root = tree(['node_modules/pkg/index.js', 'src/main.ts'])
  const { seen } = watch(root, (rel) => rel.split('/').includes('node_modules'))
  await live(root, seen, 'src/main.ts')
  writeFileSync(join(root, 'node_modules/pkg/index.js'), 'changed')
  await live(root, seen, 'src/after.ts')
  expect(seen).not.toContain('node_modules/pkg/index.js')
})

// Not on Windows: there a directory with an open watch handle is only delete-pending,
// so the parent never reports it gone while this watcher holds it (CI timed out). The
// per-directory watch never runs there: Windows uses the native recursive watch.
test.skipIf(process.platform === 'win32')(
  'a removed directory stops being watched; one made again in its place is',
  async () => {
    const root = tree(['gone/x.txt'])
    const { seen } = watch(root)
    await live(root, seen, 'gone/x.txt')
    rmSync(join(root, 'gone'), { recursive: true })
    await vi.waitFor(() => expect(seen).toContain('gone'), { timeout: 5000 })
    mkdirSync(join(root, 'gone'))
    await live(root, seen, 'gone/again.txt')
  }
)

test('rescanTree watches a directory no longer skipped', async () => {
  const root = tree(['dist/out.js', 'src/a.ts'])
  let skip = true
  const { w, seen } = watch(root, (rel) => skip && rel === 'dist')
  await live(root, seen, 'src/a.ts')
  skip = false
  rescanTree(w)
  await live(root, seen, 'dist/out.js')
})

test('close stops every directory watch and emits close', async () => {
  const root = tree(['a/b/file.txt'])
  const { w, seen } = watch(root)
  await live(root, seen, 'a/b/file.txt')
  const closed = new Promise<void>((resolve) => w.on('close', () => resolve()))
  w.close()
  await closed
  seen.length = 0
  writeFileSync(join(root, 'a/b/file.txt'), 'after close')
  await new Promise((r) => setTimeout(r, 300))
  expect(seen).toEqual([])
})

test('a missing root throws, as fs.watch does', () => {
  expect(() => watch(join(tmpdir(), 'slz-tree-watch-missing-nope'))).toThrow(/ENOENT/)
})
