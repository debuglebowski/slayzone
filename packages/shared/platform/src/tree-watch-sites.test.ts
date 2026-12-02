/**
 * No production code calls `fs.watch(…, { recursive: true })` itself: on Linux Node's
 * recursive watch walks the whole tree synchronously at start and watches every file
 * (a computer froze ~24s per watch of a monorepo). Watch a tree with `watchTree`
 * (tree-watch.ts), the one place that may.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { expect, test } from 'vitest'

const repo = resolve(import.meta.dirname, '../../../..')

/** A `watch(` call whose arguments (up to its callback) ask for `recursive: true`. */
const RECURSIVE_WATCH = /\bwatch\(\s*[^()]*?\brecursive\s*:\s*true/g

const ALLOWED = new Set([
  'packages/shared/platform/src/tree-watch.ts',
  // Dev-only build watch (plain .mjs, cannot import TS): a sidecar's own src/ until
  // its first build succeeds; never shipped, never on a computer.
  'packages/shared/build-guards/watch-inputs.mjs'
])

function* sources(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', 'out', 'e2e', '__tests__', '.turbo'].includes(entry.name)) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) yield* sources(full)
    else if (
      /\.(ts|mts|cts|js|mjs|cjs)$/.test(entry.name) &&
      !/\.(test|spec|live)\.|\.d\.ts$|\.fixture\./.test(entry.name)
    )
      yield full
  }
}

test('no production code starts a recursive fs.watch outside watchTree', () => {
  const hits: string[] = []
  for (const root of ['packages/apps', 'packages/domains', 'packages/shared']) {
    for (const file of sources(join(repo, root))) {
      const rel = relative(repo, file).split(sep).join('/')
      if (ALLOWED.has(rel)) continue
      if (rel.startsWith('packages/shared/test-utils/')) continue
      const text = readFileSync(file, 'utf8')
      for (const m of text.matchAll(RECURSIVE_WATCH)) {
        const line = text.slice(0, m.index).split('\n').length
        hits.push(`${rel}:${line}`)
      }
    }
  }
  expect(hits).toEqual([])
})
