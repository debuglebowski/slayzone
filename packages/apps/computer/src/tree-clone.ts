/**
 * Whole-folder copy-on-write clone, where the OS has one — macOS (APFS):
 *
 *   1. `clonefile(2)` on the folder itself, through `@reflink/reflink` (pnpm's
 *      Node-API addon, off the event loop): the whole tree in one call, sharing
 *      every block — a worktree's node_modules (~300k files) in seconds.
 *      `reflinkFile` documents files; a folder is `clonefile`'s own behaviour it
 *      passes through, pinned by tree-clone.test.ts and the version pin.
 *   2. `/bin/cp -cR`: one clone per file — still copy-on-write, ~15× slower. For a
 *      computer whose addon is missing or fails to load.
 *
 * Both keep modes and copy links as links. Elsewhere there is no folder clone: each
 * file is cloned on its own (`copyFile` + `COPYFILE_FICLONE` — btrfs/XFS reflink,
 * ReFS/Dev Drive block clone), so this answers null and the caller copies entry by
 * entry.
 *
 * Called only by the path jail, which judges both paths, stages `dest` in a private
 * folder of its own and keeps the computer's protected state out of `src`.
 */
import { spawn } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'

/** The one call used from `@reflink/reflink`. */
export interface ReflinkAddon {
  reflinkFile(src: string, dst: string): Promise<number>
}

/** How a folder was cloned. */
export type TreeCloneMethod = 'clonefile' | 'cp'

/** `/bin/cp`, never a `cp` found on PATH. */
const MAC_CP = '/bin/cp'

/** The addon, loaded once; null = not installed or cannot load on this computer. */
let addon: ReflinkAddon | null | undefined
function loadReflink(): ReflinkAddon | null {
  if (addon !== undefined) return addon
  try {
    addon =
      typeof require === 'function'
        ? // The computer's CJS bundle: esbuild leaves this call in place, external.
          (require('@reflink/reflink') as ReflinkAddon)
        : // Unbundled ESM (tests).
          (createRequire(import.meta.url)('@reflink/reflink') as ReflinkAddon)
  } catch {
    addon = null
  }
  return addon
}

function cpClone(src: string, dest: string): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const child = spawn(MAC_CP, ['-cR', src, dest], { stdio: 'ignore' })
    child.on('close', (code) => resolve(code === 0))
    child.on('error', () => resolve(false))
  })
}

/**
 * Clone the folder `src` to the NEW path `dest`. Null: not cloned (nothing at
 * `dest`, or `dest` already existed) — copy it yourself. `deps.reflink`: the addon
 * (tests; null = none).
 */
export async function cloneTree(
  src: string,
  dest: string,
  deps: { reflink?: ReflinkAddon | null } = {}
): Promise<TreeCloneMethod | null> {
  if (process.platform !== 'darwin' || existsSync(dest)) return null
  const native = deps.reflink !== undefined ? deps.reflink : loadReflink()
  if (native) {
    try {
      await native.reflinkFile(src, dest)
      return 'clonefile'
    } catch {
      // Whatever a failed clone left goes, or `cp` would copy INTO it (dest/src).
      rmSync(dest, { recursive: true, force: true })
    }
  }
  if (await cpClone(src, dest)) return 'cp'
  rmSync(dest, { recursive: true, force: true })
  return null
}
