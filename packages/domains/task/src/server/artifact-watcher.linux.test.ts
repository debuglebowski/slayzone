/**
 * The artifacts watch on Linux: Node's recursive `fs.watch` there walks the whole
 * artifacts tree (every task's, folder artifacts' contents too) synchronously at start
 * and watches each file. Only `<taskId>/<artifactId><ext>` is ever read, so only the
 * root and the task folders are watched.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  artifactWatcherEvents,
  closeArtifactWatcher,
  startArtifactWatcher
} from './artifact-watcher.js'

vi.mock('node:fs', async (original) => {
  const actual = await original<typeof import('node:fs')>()
  return { ...actual, watch: vi.fn(actual.watch) }
})

const platform = process.platform
const tmpDirs: string[] = []
beforeEach(() => Object.defineProperty(process, 'platform', { value: 'linux' }))
afterEach(() => {
  closeArtifactWatcher()
  Object.defineProperty(process, 'platform', { value: platform })
  vi.mocked(fs.watch).mockClear()
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

test('watches only the root and task folders, never inside a folder artifact', async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'artwatch-linux-')))
  tmpDirs.push(dir)
  fs.mkdirSync(path.join(dir, 'task-1', 'folder-art', 'deep'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'task-1', 'folder-art', 'deep', 'x.md'), 'x')
  startArtifactWatcher(dir)

  const seen: string[] = []
  artifactWatcherEvents.on('content-changed', (id) => seen.push(id))
  await vi.waitFor(
    () => {
      fs.writeFileSync(path.join(dir, 'task-1', 'artifact-abc.md'), String(Math.random()))
      expect(seen).toContain('artifact-abc')
    },
    { timeout: 10_000, interval: 200 }
  )

  const watched = vi.mocked(fs.watch).mock.calls.map(([p, opts]) => ({
    rel: path.relative(dir, String(p)),
    recursive: !!(opts as { recursive?: boolean } | undefined)?.recursive
  }))
  expect(watched.filter((w) => w.recursive)).toEqual([])
  expect(watched.map((w) => w.rel).sort()).toEqual(['', 'task-1'])
}, 15_000)
