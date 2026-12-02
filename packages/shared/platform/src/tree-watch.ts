/**
 * Watch a directory tree for changes: `fs.watch(root, { recursive: true })`, except on
 * Linux.
 *
 * On Linux Node's recursive watch is JavaScript (lib/internal/fs/recursive_watch.js): at
 * start it walks the WHOLE tree synchronously — `readdirSync` + `statSync` + one inotify
 * watch per FILE, `node_modules` and all — and reports every file it finds as a change.
 * On a monorepo that froze a computer's event loop ~24s per watch (2026-12-02: the
 * Editor's and Git panel's watches together pushed every request past the hub's 30s
 * timeout), and spends inotify watches by the hundred thousand.
 *
 * There this watches each DIRECTORY instead (inotify on a directory reports its
 * children), found by an asynchronous walk that never enters a directory `skipDir`
 * names: the event loop keeps running while it starts, and nothing is reported for
 * what was already there. A directory made later is watched when its parent reports
 * it, and what it already holds is reported; a removed one is dropped.
 *
 * Events and lifecycle are the native watcher's: `(eventType, filename)` with
 * `filename` root-relative and `/`-separated; `error`; `close` after `close()`.
 */
import { EventEmitter } from 'node:events'
import * as fs from 'node:fs'
import * as path from 'node:path'

export type TreeWatchListener = (eventType: string, filename: string | null) => void

export interface TreeWatchOptions {
  /**
   * A root-relative directory (`/`-separated) never to watch inside: its events are
   * not wanted (`node_modules`, `.git/objects`). Only the per-directory watch reads it;
   * a native recursive watch is cheap either way, and its caller filters events.
   */
  skipDir?: (relDir: string) => boolean
  /** Which watch. Default: per-directory on Linux, native recursive elsewhere. */
  mode?: 'native' | 'per-directory'
}

export type TreeWatcher = fs.FSWatcher

export function watchTree(
  root: string,
  options: TreeWatchOptions,
  listener: TreeWatchListener
): TreeWatcher {
  const mode = options.mode ?? (process.platform === 'linux' ? 'per-directory' : 'native')
  if (mode === 'native')
    return fs.watch(root, { recursive: true }, (eventType, filename) =>
      listener(eventType, filename == null ? null : String(filename))
    )
  return new PerDirectoryWatcher(root, options.skipDir ?? (() => false), listener)
}

/**
 * Walk the tree again and watch the directories not yet watched (a `skipDir` that now
 * says otherwise: a `.gitignore` edit). A native recursive watch already sees them.
 */
export function rescanTree(watcher: TreeWatcher): void {
  if (watcher instanceof PerDirectoryWatcher) watcher.rescan()
}

class PerDirectoryWatcher extends EventEmitter implements fs.FSWatcher {
  private readonly dirs = new Map<string, fs.FSWatcher>()
  private closed = false

  constructor(
    private readonly root: string,
    private readonly skipDir: (relDir: string) => boolean,
    private readonly listener: TreeWatchListener
  ) {
    super()
    // The root's own watch is opened now, so a missing root throws here as natively.
    this.watchDir('')
    void this.scan('', false)
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    for (const w of this.dirs.values()) w.close()
    this.dirs.clear()
    process.nextTick(() => this.emit('close'))
  }

  ref(): this {
    for (const w of this.dirs.values()) w.ref()
    return this
  }

  unref(): this {
    for (const w of this.dirs.values()) w.unref()
    return this
  }

  rescan(): void {
    if (!this.closed) void this.scan('', false)
  }

  private abs(rel: string): string {
    return rel ? path.join(this.root, rel) : this.root
  }

  /** Throws what `fs.watch` throws (ENOENT, ENOSPC). */
  private watchDir(rel: string): void {
    const w = fs.watch(this.abs(rel), { persistent: true }, (eventType, name) =>
      this.onEvent(rel, eventType, name == null ? null : String(name))
    )
    w.on('error', (err) => {
      if (this.dirs.get(rel) !== w) return
      this.dirs.delete(rel)
      // A directory below the root failing is it going away: its parent reports that.
      if (rel === '' && !this.closed) this.fail(err)
    })
    this.dirs.set(rel, w)
  }

  private fail(err: Error): void {
    if (this.listenerCount('error') > 0) this.emit('error', err)
  }

  private onEvent(relDir: string, eventType: string, name: string | null): void {
    if (this.closed) return
    if (name == null) {
      this.listener(eventType, relDir || null)
      return
    }
    const rel = relDir ? `${relDir}/${name}` : name
    this.listener(eventType, rel)
    // A child made, removed or renamed: watch a new directory, drop a gone one.
    if (eventType === 'rename') void this.settle(rel)
  }

  private async settle(rel: string): Promise<void> {
    let stat: fs.Stats | null
    try {
      stat = await fs.promises.lstat(this.abs(rel))
    } catch {
      stat = null
    }
    if (this.closed) return
    if (!stat) {
      for (const [dir, w] of this.dirs) {
        if (dir === rel || dir.startsWith(`${rel}/`)) {
          this.dirs.delete(dir)
          w.close()
        }
      }
      return
    }
    if (!stat.isDirectory() || this.dirs.has(rel) || this.skipDir(rel)) return
    if (!this.tryWatch(rel)) return
    // What was put in it before its watch existed is reported (`mkdir -p a/b && touch a/b/c`).
    await this.scan(rel, true)
  }

  /** Watch `rel`; false if it is gone or the watch failed (reported). */
  private tryWatch(rel: string): boolean {
    try {
      this.watchDir(rel)
      return true
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && code !== 'ENOTDIR') this.fail(err as Error)
      return false
    }
  }

  /** Watch every directory under `from` not yet watched; `report` its entries as made. */
  private async scan(from: string, report: boolean): Promise<void> {
    const queue = [from]
    while (queue.length > 0) {
      const dir = queue.shift() as string
      let entries: fs.Dirent[]
      try {
        entries = await fs.promises.readdir(this.abs(dir), { withFileTypes: true })
      } catch {
        continue
      }
      for (const entry of entries) {
        if (this.closed) return
        const rel = dir ? `${dir}/${entry.name}` : entry.name
        if (report) this.listener('rename', rel)
        // Symlinked directories are not followed, as natively.
        if (!entry.isDirectory() || this.skipDir(rel)) continue
        if (!this.dirs.has(rel) && !this.tryWatch(rel)) continue
        queue.push(rel)
      }
    }
  }
}
