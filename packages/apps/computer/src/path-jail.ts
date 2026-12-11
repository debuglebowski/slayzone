/**
 * The computer's ONE path jail (T-27). Every fs., git., agentConfig. and spawn-cwd
 * path the hub names is judged here, and every write the hub asks for is done
 * here — no other module checks or writes a hub-named path.
 *
 * Judging a path ({@link judgePath}):
 *
 * 1. Refuse a NUL byte; normalize LEXICALLY (`path.resolve`: `.`/`..` collapsed, a
 *    `\` a separator only on Windows). From here on only this normalized form is
 *    used — the raw string never reaches the kernel, so how the kernel would have
 *    read `root/miss/../l` or `root/s/../y` does not matter: the op runs on what was
 *    judged.
 * 2. Find the allowed root holding it (by the root's spelling, or — when the part
 *    above the root is spelled through a link, `/tmp` → `/private/tmp` — by the
 *    canonical form of its existing part).
 * 3. Walk each component below the root with `lstat`. A symlink is resolved by the
 *    kernel (`realpath`) and must land inside that root; a DANGLING link is refused
 *    for writes (a write through it would create its target). A missing component
 *    ends the walk: nothing below it exists yet.
 * 4. Refuse the computer's own protected state paths.
 *
 * Writing ({@link jailedFs}): folders are created one level at a time, each parent
 * re-checked with `realpath` right before it is used (a folder swapped for a link
 * after the judgement is refused), files opened with `O_NOFOLLOW` (and `O_EXCL` to
 * create), so a link put in place after the judgement is never written through.
 *
 * WHAT THIS BOUNDS: hub frames. A shell or agent the hub starts runs as this OS user
 * and can touch anything that user can; the real boundary is the OS account.
 *
 * ROOT SPELLINGS ARE REMEMBERED FOR 2 s (FU5 computer stalls). Judging a path used to
 * `realpath` every allowed root and every root of the request's scope — a task's own
 * folders plus every other task's worktree carved out of them (≈ 50 on a busy
 * computer): 3 ms a call, and request bursts judge hundreds of paths. So the
 * canonical spelling of a ROOT (allowed roots, scope roots, carve-outs, foreign roots)
 * is reused for at most {@link ROOT_SPELLING_TTL_MS}, and forgotten at once whenever a
 * hub frame may have changed the tree: any judgement for `write` / `entry` / a new
 * root, and every {@link jailedFs} write. Never cached: the judged path itself (the
 * walk, its links, its canonical spelling) and the protected-path identities. A root
 * remembered as missing is re-checked with one `lstat` (it counts the moment it exists).
 * Why this bound is acceptable: what can change a root's spelling WITHOUT a jailed
 * write is a process running as this user — a shell or agent the hub started, or the
 * user — which could touch the same files directly anyway (see above); its change
 * reaches the jail within 2 s, the same order as the judge-then-act race every op
 * already has.
 *
 * @module computer/path-jail
 */
import {
  closeSync,
  constants as fsConstants,
  copyFileSync,
  fstatSync,
  fchmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import {
  copyFile as copyFileAsync,
  lstat as lstatAsync,
  open as openAsync,
  readdir as readdirAsync
} from 'node:fs/promises'
import { AsyncLocalStorage } from 'node:async_hooks'
import { promisify } from 'node:util'
import { write as writeCb } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'
import {
  canonicalComputerPath,
  computerPathKeyWithin,
  computerPathWithin,
  pathFoldsCase
} from '@slayzone/platform/computer-path'
import { cloneTree } from './tree-clone'

/**
 * A path or spawn cwd the computer refuses by its own policy (T-27). The dispatcher
 * maps it to `refusedByComputer` and logs the request as `refused`.
 */
export class JailViolationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'JailViolationError'
  }
}

/** Symlinks followed while judging one path, before it is refused as a loop. */
const MAX_LINK_HOPS = 40

/**
 * - `read`: links are followed; a dangling one is judged by where it points.
 * - `write`: as read, but no dangling link anywhere on the way (a write through it
 *   creates its target).
 * - `entry`: the op acts on the last component ITSELF (delete, rename, an exists
 *   probe): it is not followed; everything before it is judged as for `write`.
 */
export type JailAccess = 'read' | 'write' | 'entry'

export interface JailOptions {
  access?: JailAccess
  /**
   * The op takes everything under the path with it (delete, move, overwrite): an
   * ANCESTOR of a protected path is refused too.
   */
  subtree?: boolean
  /**
   * A file the user picked on this machine to copy IN (`fs.copyIn` source): on a
   * hub without login it may lie outside the request's path scope (still inside
   * the machine bound), as a desktop drag from Finder always could.
   */
  hostRead?: boolean
  /** A folder the request makes a NEW root of (see {@link ScopeJail.foreign}). */
  newRoot?: boolean
}

// --- protected paths --------------------------------------------------------

/**
 * The computer's own state — its config (which holds `allowedRoots`), credentials and
 * request log — refused to every hub frame even when an allowed root contains it.
 * Canonical absolute paths; set once at startup.
 */
let protectedPaths: readonly string[] = []

export function setProtectedPaths(paths: readonly string[]): void {
  protectedPaths = paths.map((p) => canonical(resolve(p)))
}

/** Is `absolute` (already judged) one of the protected state paths, or under one? */
export function isProtectedPath(absolute: string): boolean {
  return protectedHit(absolute, false)
}

/**
 * `dev:ino` of `p` itself (a link is not followed), or null when it does not exist.
 * Read as bigints: an NTFS file id is 64 bits (sequence << 48 | MFT index), and as a
 * double it loses its low bits once above 2^53 — a new folder and the config file just
 * written into it (neighbouring MFT records) then read as ONE file, and the folder was
 * refused as "this computer's own state" (Windows CI, persistent-host.test.ts).
 */
function identity(p: string): string | null {
  try {
    const st = lstatSync(p, { bigint: true })
    return `${st.dev}:${st.ino}`
  } catch {
    return null
  }
}

/** Identities of `p` and every ancestor of it that exists. */
function identityChain(p: string): Set<string> {
  const out = new Set<string>()
  let current = p
  for (;;) {
    const id = identity(current)
    if (id) out.add(id)
    const parent = dirname(current)
    if (parent === current) return out
    current = parent
  }
}

/**
 * Does `judged` touch the computer's own state? Matched by IDENTITY (the file or
 * folder itself, whatever the spelling: on APFS / NTFS `COMPUTER.CONFIG.JSON` and an
 * NFD name ARE the protected file, K2) and by canonical name — case-folded on such a
 * volume, NFC — for a protected path that does not exist yet. `subtree`: an ancestor
 * of a protected path counts too.
 */
function protectedHit(judged: string, subtree: boolean): boolean {
  if (protectedPaths.length === 0) return false
  const chain = identityChain(judged)
  const self = identity(judged)
  for (const guarded of protectedPaths) {
    if (isInsideRoot(judged, guarded) || (subtree && isInside(guarded, judged))) return true
    const id = identity(guarded)
    if (id && chain.has(id)) return true
    if (subtree && self && identityChain(guarded).has(self)) return true
  }
  return false
}

// --- judging ----------------------------------------------------------------

/**
 * `path` is `dir` or inside it, compared as the one canonical key every SlayZone
 * path comparison uses (`@slayzone/platform/computer-path`): NFC, and case-folded on
 * a case-insensitive volume — where `ROOT/x` IS `root/x`.
 */
function isInside(path: string, dir: string): boolean {
  return computerPathWithin(path, dir, pathFoldsCase(dir))
}

/**
 * Comparison keys of ROOTS (allowed roots, scope roots and carve-outs, protected
 * paths): a pure function of (spelling, case folding), the same few strings on every
 * judgement — remembered, bounded (review R1: only roots; a judged path is never kept).
 */
const ROOT_KEYS_MAX = 10_000
const rootKeys = new Map<string, string>()
function rootKey(root: string, folds: boolean): string {
  const id = (folds ? '1' : '0') + root
  let key = rootKeys.get(id)
  if (key === undefined) {
    if (rootKeys.size >= ROOT_KEYS_MAX) rootKeys.clear()
    key = canonicalComputerPath(root, folds)
    rootKeys.set(id, key)
  }
  return key
}
/**
 * A judgement compares a couple of paths (the judged one, the scope's home root) with
 * every root: their keys, in a few slots — nothing else is kept.
 */
const PATH_KEY_SLOTS = 4
const pathKeys: Array<{ path: string; folds: boolean; key: string }> = []
function pathKey(path: string, folds: boolean): string {
  for (const slot of pathKeys) if (slot.path === path && slot.folds === folds) return slot.key
  const key = canonicalComputerPath(path, folds)
  pathKeys.unshift({ path, folds, key })
  if (pathKeys.length > PATH_KEY_SLOTS) pathKeys.pop()
  return key
}

/** {@link isInside} where `root` is a ROOT (see {@link rootKey}): its key is remembered. */
function isInsideRoot(path: string, root: string): boolean {
  const folds = pathFoldsCase(root)
  return computerPathKeyWithin(pathKey(path, folds), rootKey(root, folds))
}

/**
 * The real spelling of an entry WITHOUT following it: a link's own name as its
 * folder lists it (same canonical key), anything else by `realpath`. Missing: as is.
 */
function canonicalEntry(p: string): string {
  const parent = canonical(dirname(p))
  const name = basename(p)
  let isLink: boolean
  try {
    isLink = lstatSync(join(parent, name)).isSymbolicLink()
  } catch {
    return join(parent, name)
  }
  if (!isLink) return canonical(join(parent, name))
  const folds = pathFoldsCase(parent)
  const key = canonicalComputerPath(name, folds)
  try {
    const listed = readdirSync(parent).find((n) => canonicalComputerPath(n, folds) === key)
    return join(parent, listed ?? name)
  } catch {
    return join(parent, name)
  }
}

/** The realpath of `p`'s deepest existing ancestor, plus the rest (links trusted). */
function canonical(p: string): string {
  const tail: string[] = []
  let current = p
  for (;;) {
    try {
      const real = realpathSync.native(current)
      return tail.length > 0 ? join(real, ...tail.reverse()) : real
    } catch {
      const parent = dirname(current)
      if (parent === current) return p
      tail.push(basename(current))
      current = parent
    }
  }
}

interface LiveRoot {
  lexical: string
  real: string
}

/** How long a root's canonical spelling is reused (see the module doc). */
export const ROOT_SPELLING_TTL_MS = 2_000
const ROOT_SPELLINGS_MAX = 10_000
/** Bumped by every judged or performed write: remembered spellings are void at once. */
let rootGeneration = 0
const rootSpellings = new Map<
  string,
  { real: string; exists: boolean; at: number; generation: number }
>()

/** A hub frame may have changed the tree: forget every remembered root spelling. */
function forgetRootSpellings(): void {
  rootGeneration++
}

/**
 * The canonical spelling of ROOT `lexical` (resolved): `exists` when the whole path
 * resolves (its `realpath`), else the realpath of its deepest existing ancestor plus
 * the rest ({@link canonical}). Remembered per the module doc; a remembered absence
 * is re-checked with one `lstat`, so a root counts the moment it exists.
 */
function rootSpelling(lexical: string): { real: string; exists: boolean } {
  const now = Date.now()
  const hit = rootSpellings.get(lexical)
  if (
    hit &&
    hit.generation === rootGeneration &&
    now - hit.at < ROOT_SPELLING_TTL_MS &&
    (hit.exists || lstatOrNull(lexical) === null)
  )
    return hit
  let spelling: { real: string; exists: boolean }
  try {
    spelling = { real: realpathSync.native(lexical), exists: true }
  } catch {
    spelling = { real: canonical(lexical), exists: false }
  }
  if (rootSpellings.size >= ROOT_SPELLINGS_MAX) rootSpellings.clear()
  rootSpellings.set(lexical, { ...spelling, at: now, generation: rootGeneration })
  return spelling
}

function liveRoots(allowedRoots: readonly string[]): LiveRoot[] {
  const out: LiveRoot[] = []
  for (const root of allowedRoots) {
    const lexical = resolve(root)
    // A configured root that does not exist cannot contain anything.
    const spelling = rootSpelling(lexical)
    if (spelling.exists) out.push({ lexical, real: spelling.real })
  }
  return out
}

/**
 * The components of `path` below `base` — which it is inside by the canonical key
 * (possibly in another case or Unicode form, so not a string prefix): both are
 * resolved absolute paths, so `base`'s components are `path`'s first ones.
 */
function components(path: string, base: string): string[] {
  const of = (p: string) => p.split(sep).filter(Boolean)
  return of(path).slice(of(base).length)
}

function outside(candidate: string, allowedRoots: readonly string[]): JailViolationError {
  return new JailViolationError(
    `path '${candidate}' is outside the computer's allowedRoots [${allowedRoots.join(', ')}]`
  )
}

/**
 * Walk `parts` from `root.real` (see the module doc, step 3). Returns the judged
 * path: its existing part real and canonical, the missing rest appended.
 */
function walk(
  start: LiveRoot,
  parts: readonly string[],
  access: JailAccess,
  candidate: string,
  allowedRoots: readonly string[],
  hops: { n: number }
): string {
  // The root the walk is in: a link may lead into ANOTHER allowed root (a computer
  // with several), and the rest of the path is judged there.
  let root = start
  let current = root.real
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!
    const next = join(current, part)
    const last = i === parts.length - 1
    let isLink: boolean
    try {
      isLink = lstatSync(next).isSymbolicLink()
    } catch {
      // Missing (or under a file): nothing below exists yet.
      current = join(next, ...parts.slice(i + 1))
      break
    }
    if (!isLink || (last && access === 'entry')) {
      current = next
      continue
    }
    if (++hops.n > MAX_LINK_HOPS) {
      throw new JailViolationError(`path '${candidate}' runs through too many symlinks; refused`)
    }
    let target: string
    try {
      target = realpathSync.native(next)
    } catch {
      if (access !== 'read') {
        throw new JailViolationError(
          `path '${candidate}' runs through a dangling symlink ('${next}'); refused for a write`
        )
      }
      // Reading through a dangling link reads nothing; judge where it points.
      target = within(
        root,
        resolve(current, readlinkSync(next)),
        'read',
        candidate,
        allowedRoots,
        hops
      )
    }
    if (!isInsideRoot(target, root.real)) {
      const other = liveRoots(allowedRoots).find((r) => isInsideRoot(target, r.real))
      if (!other) throw outside(candidate, allowedRoots)
      root = other
    }
    current = target
  }
  // The canonical spelling of what exists (letter case on a case-insensitive disk);
  // for `entry`, of its folder only — the entry itself is never followed.
  const real =
    access === 'entry' && current !== root.real ? canonicalEntry(current) : canonical(current)
  if (!isInsideRoot(real, root.real)) throw outside(candidate, allowedRoots)
  return real
}

/** Judge a normalized absolute path that must lie in `root`. */
function within(
  root: LiveRoot,
  normalized: string,
  access: JailAccess,
  candidate: string,
  allowedRoots: readonly string[],
  hops: { n: number }
): string {
  for (const base of [root.lexical, root.real]) {
    if (isInsideRoot(normalized, base)) {
      return walk(root, components(normalized, base), access, candidate, allowedRoots, hops)
    }
  }
  throw outside(candidate, allowedRoots)
}

/**
 * Judge `candidate` (see the module doc) and return the path every op must use.
 * Throws {@link JailViolationError} outside every root, on a link out of its root, a
 * dangling link for a write, a NUL byte, or a protected path.
 */
export function judgePath(
  candidate: string,
  allowedRoots: readonly string[],
  opts: JailOptions = {}
): string {
  // A write is about to happen: no root spelling remembered from before it is reused.
  if ((opts.access ?? 'read') !== 'read' || opts.newRoot === true) forgetRootSpellings()
  const judged = judgeMachine(candidate, allowedRoots, opts)
  const scope = scopeStore.getStore()
  if (!scope || (opts.hostRead === true && scope.hostReads)) return judged
  if (opts.newRoot === true) return judgeNewRoot(judged, candidate, scope)
  return judgeScope(judged, candidate, scope)
}

// --- the request's path scope (§9 Phase 7b) -----------------------------------

/**
 * The roots ONE hub request may touch: the task's or project's own folders on this
 * computer (`roots`), minus the roots of other tasks nested inside them
 * (`excluded`: a task working in its project's folder never reaches into another
 * task's worktree there). Opened by the dispatcher from the request's path scope;
 * every path judged while it runs must ALSO lie inside it — on top of the machine
 * bound (`allowedRoots`), never instead of it.
 */
export interface ScopeJail {
  /** What the request is about, for refusals ("task t1", "project p1"). */
  label: string
  roots: readonly string[]
  excluded: readonly string[]
  /** Every root here that is someone else's (other tasks', other projects'). */
  foreign: readonly string[]
  /** The hub has no login: a user-chosen file to copy IN may lie outside the scope. */
  hostReads: boolean
}

const scopeStore = new AsyncLocalStorage<ScopeJail>()

/** Serve one request under `jail`: every path it judges is confined to it. */
export function runInScopeJail<T>(jail: ScopeJail, fn: () => T): T {
  return scopeStore.run(jail, fn)
}

/**
 * Run `fn` OUTSIDE the request's scope jail: only for the computer-level provider
 * dirs under home (`~/.claude`, …), which a project's AI-config ops read beside its
 * own files and which belong to no task or project. Callers still judge every path
 * by the machine bound (their own roots).
 */
export function outsideScopeJail<T>(fn: () => T): T {
  return scopeStore.exit(fn)
}

/** The scope jail of the request being served, if it named one. */
export function currentScopeJail(): ScopeJail | undefined {
  return scopeStore.getStore()
}

/** The canonical (real) spelling of a root, or null when it does not exist here. */
function realRoot(root: string): string | null {
  try {
    return rootSpelling(resolve(root)).real
  } catch {
    return null
  }
}

/**
 * `judged` (already the canonical path the op will use, inside the machine bound)
 * must lie inside one of the scope's roots and inside none of its excluded ones.
 * Both sides compared canonically: a link from a scope root into another task's
 * worktree was already resolved by the machine walk, so it is judged by where it
 * lands.
 */
function judgeScope(judged: string, candidate: string, scope: ScopeJail): string {
  const roots = scope.roots.map(realRoot).filter((r): r is string => r !== null)
  const home = roots.find((r) => isInsideRoot(judged, r))
  if (!home) {
    throw new JailViolationError(
      roots.length === 0
        ? `${scope.label} has no folder on this computer; refusing '${candidate}'`
        : `path '${candidate}' is outside the folders of ${scope.label}; refused`
    )
  }
  for (const excluded of scope.excluded) {
    const real = realRoot(excluded)
    // Another task's root that IS (or holds) this scope's own root is not carved out.
    if (!real || isInsideRoot(home, real)) continue
    if (isInsideRoot(judged, real)) {
      throw new JailViolationError(
        `path '${candidate}' is inside another task's folder, not ${scope.label}'s; refused`
      )
    }
  }
  return judged
}

/**
 * A folder the request is about to MAKE a root (`git worktree add`'s target): inside
 * the scope as any path, or outside it but inside nobody else's root — the rule the
 * hub applied to a new root before it stopped knowing roots.
 *
 * A foreign root that IS or HOLDS one of the scope's own roots is not someone else's
 * here (S5, nested projects): project A `~/dev`, project B `~/dev/web` — B's worktree
 * beside its folder (`~/dev/web-workspaces/…`) lies inside A and is B's to make, as
 * {@link judgeScope} already lets a task work in a folder another task's root holds.
 * Any other foreign root under it (another task's worktree, project C `~/dev/c`)
 * still refuses.
 */
function judgeNewRoot(judged: string, candidate: string, scope: ScopeJail): string {
  try {
    return judgeScope(judged, candidate, scope)
  } catch (err) {
    if (!(err instanceof JailViolationError)) throw err
  }
  const own = scope.roots.map(realRoot).filter((r): r is string => r !== null)
  for (const root of scope.foreign) {
    const real = realRoot(root)
    if (!real || own.some((r) => isInsideRoot(r, real))) continue
    if (isInsideRoot(judged, real)) {
      throw new JailViolationError(
        `path '${candidate}' is inside a folder that is not ${scope.label}'s; refused`
      )
    }
  }
  return judged
}

function judgeMachine(
  candidate: string,
  allowedRoots: readonly string[],
  opts: JailOptions
): string {
  const access = opts.access ?? 'read'
  if (allowedRoots.length === 0) {
    throw new JailViolationError(
      `computer has no allowedRoots configured; refusing filesystem access to '${candidate}'`
    )
  }
  if (candidate.includes('\0')) {
    throw new JailViolationError('path contains a NUL byte; refused')
  }
  const normalized = resolve(candidate)
  const roots = liveRoots(allowedRoots)
  const hops = { n: 0 }
  let judged: string | null = null
  for (const root of roots) {
    if (isInsideRoot(normalized, root.lexical) || isInsideRoot(normalized, root.real)) {
      judged = within(root, normalized, access, candidate, allowedRoots, hops)
      break
    }
  }
  if (judged === null) {
    // Spelled through a link above a root (`/tmp/r` for a root `/private/tmp/r`).
    const canon = canonical(normalized)
    const root = roots.find((r) => isInsideRoot(canon, r.real))
    if (!root) throw outside(candidate, allowedRoots)
    judged = walk(root, components(canon, root.real), access, candidate, allowedRoots, hops)
  }
  if (protectedHit(judged, opts.subtree === true)) {
    throw new JailViolationError(
      `path '${candidate}' holds this computer's own state (config, credentials or request log); refused`
    )
  }
  return judged
}

/**
 * Judge a ROOT-SCOPED path (the file editor's, a repo's): `rel` must stay inside
 * `rootPath` lexically (the workspace bound), then both are judged. Returns the
 * judged root and target.
 */
export function judgePathIn(
  rootPath: string,
  rel: string,
  allowedRoots: readonly string[],
  opts: JailOptions = {}
): { root: string; path: string } {
  const root = judgePath(rootPath, allowedRoots)
  if (rel.includes('\0')) throw new JailViolationError('path contains a NUL byte; refused')
  const target = resolve(root, rel)
  if (!isInside(target, root)) {
    throw new JailViolationError(`Path traversal denied: '${rel}' leaves '${rootPath}'`)
  }
  return { root, path: judgePath(target, allowedRoots, opts) }
}

/**
 * The working directory for a process the HUB starts (pty, proc, chat agent, exec):
 * an explicit `cwd` is judged; none runs in the first allowed root that exists,
 * never the computer's own launch directory. It decides where a process STARTS,
 * not what it does after.
 */
export function spawnCwd(cwd: string | undefined, allowedRoots: readonly string[]): string {
  if (cwd !== undefined) return judgePath(cwd, allowedRoots)
  const first = liveRoots(allowedRoots)[0]
  if (first) return first.real
  throw new JailViolationError('computer has no existing allowedRoots; refusing to start a process')
}

/**
 * Whether a judged spawn cwd is a folder here right now. A task keeps its worktree
 * path after the folder is deleted; spawning there makes Node answer
 * `spawn <cmd> ENOENT`, which reads as a missing binary. Callers refuse instead.
 */
export function isExistingFolder(path: string): boolean {
  try {
    return statSync(path, { throwIfNoEntry: false })?.isDirectory() === true
  } catch {
    return false
  }
}

/**
 * Where a process the hub starts FOR A TASK OR PROJECT starts (§9 Phase 7c): an
 * explicit `cwd` must lie inside that scope's own folders here (and the machine
 * bound); none runs in the scope's own folder — the task's worktree, else its base
 * dir, else its project's folder (the order `scopeBounds` lists them). The hub no
 * longer knows those folders, so this is the only check a cwd gets.
 */
export function scopedSpawnCwd(
  jail: ScopeJail,
  cwd: string | undefined,
  allowedRoots: readonly string[],
  /** The error for a scope with no folder here (a project not placed on this computer). */
  noFolder?: () => Error
): string {
  return runInScopeJail(jail, () => {
    if (cwd) return judgePath(cwd, allowedRoots)
    for (const root of jail.roots) {
      const real = realRoot(root)
      if (real && lstatOrNull(real)?.isDirectory()) return judgePath(real, allowedRoots)
    }
    if (noFolder) throw noFolder()
    throw new JailViolationError(
      `${jail.label} has no folder on this computer; refusing to start a process`
    )
  })
}

/**
 * `jail` with `root` DECLARED one of its own roots, ahead of the others (B3): a folder
 * the user chose for this request — a background process's own working folder (a
 * sibling repo `~/backend`) — which is the request's to work in although it lies
 * outside the task's / project's folders, inside another project's folder, or is
 * another task's folder. Judged like every path by the machine bound (allowed roots,
 * no link out of them, never this computer's own state); listed first, so a folder
 * nested in another task's root is not carved out of itself.
 */
export function withDeclaredRoot(jail: ScopeJail, root: string): ScopeJail {
  return { ...jail, roots: [root, ...jail.roots.filter((r) => r !== root)] }
}

/**
 * The scope a spawn's own params name: its task (with the project the hub recorded
 * for it), else its project. Null when it names neither — such a spawn is refused.
 */
export function implicitSpawnScope(
  params: unknown
):
  | { kind: 'task'; taskId: string; projectId: string | null }
  | { kind: 'project'; projectId: string }
  | null {
  if (!params || typeof params !== 'object') return null
  const p = params as { taskId?: unknown; projectId?: unknown }
  const projectId = typeof p.projectId === 'string' && p.projectId ? p.projectId : null
  if (typeof p.taskId === 'string' && p.taskId) return { kind: 'task', taskId: p.taskId, projectId }
  return projectId ? { kind: 'project', projectId } : null
}

// --- writing ----------------------------------------------------------------

const NOFOLLOW = fsConstants.O_NOFOLLOW ?? 0

/** Right before `judged` is created or changed: its folder is still exactly that real folder. */
function assertParentUnchanged(judged: string): void {
  assertUnchanged(dirname(judged))
}

function lstatOrNull(p: string): ReturnType<typeof lstatSync> | null {
  try {
    // A missing entry is an answer, not an error: no exception built per probe (FU5).
    return lstatSync(p, { throwIfNoEntry: false }) ?? null
  } catch {
    return null
  }
}

/** `mkdir -p` of a judged folder, one level at a time, never through a link. */
function mkdirs(dir: string): void {
  const missing: string[] = []
  let current = dir
  for (;;) {
    const st = lstatOrNull(current)
    if (st) {
      if (st.isSymbolicLink() || !st.isDirectory()) {
        throw new JailViolationError(`'${current}' is not a plain folder; refused`)
      }
      break
    }
    missing.unshift(current)
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  for (const p of missing) {
    assertParentUnchanged(p)
    try {
      mkdirSync(p)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
      const st = lstatSync(p)
      if (st.isSymbolicLink() || !st.isDirectory()) {
        throw new JailViolationError(`'${p}' became a link; refused`)
      }
    }
  }
  assertUnchanged(dir)
}

/** `p` is still exactly the real folder it was judged to be. */
function assertUnchanged(p: string): void {
  let real: string
  try {
    real = realpathSync.native(p)
  } catch {
    throw new JailViolationError(`folder '${p}' is gone; refused`)
  }
  if (real !== p) throw new JailViolationError(`'${p}' changed after it was judged; refused`)
}

function openForWrite(judged: string, exclusive: boolean): number {
  mkdirs(dirname(judged))
  assertParentUnchanged(judged)
  const flags =
    fsConstants.O_WRONLY |
    fsConstants.O_CREAT |
    NOFOLLOW |
    (exclusive ? fsConstants.O_EXCL : fsConstants.O_TRUNC)
  try {
    return openSync(judged, flags, 0o644)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'EEXIST') throw new Error('File already exists')
    if (code === 'ELOOP') throw new JailViolationError(`'${judged}' became a link; refused`)
    throw err
  }
}

/**
 * How a file is copied: to a NEW file (`EXCL`: the name — a link included, dangling
 * or not — must be free, so a copy is never written through one) with the source's
 * mode and times, cloned where the volume can (`FICLONE`: btrfs/XFS reflink, else
 * `copy_file_range`, which shares blocks there too; ReFS/Dev Drive block cloning on
 * Windows), byte-copied where it cannot.
 */
const COPY_NEW_FILE = fsConstants.COPYFILE_EXCL | fsConstants.COPYFILE_FICLONE

/**
 * Make the name `dest` free for a copy: a file there is unlinked, never truncated —
 * pnpm hard-links node_modules files to its store, and writing into one would rewrite
 * the store's copy and every project linked to it. A link there is refused, as any
 * write through one is; a folder cannot be replaced by a file.
 */
function freeForCopy(dest: string): void {
  mkdirs(dirname(dest))
  const existing = lstatOrNull(dest)
  if (!existing) return
  if (existing.isSymbolicLink()) throw new JailViolationError(`'${dest}' is a link; refused`)
  if (existing.isDirectory()) throw new Error(`cannot replace folder '${dest}' with a file`)
  assertParentUnchanged(dest)
  unlinkSync(dest)
}

/** Something that took a name just made free (EEXIST) is a race the jail refuses. */
function copyRaceError(dest: string, err: unknown): unknown {
  return (err as NodeJS.ErrnoException).code === 'EEXIST'
    ? new JailViolationError(`'${dest}' appeared during the copy; refused`)
    : err
}

function copyFileInto(src: string, dest: string): void {
  freeForCopy(dest)
  assertParentUnchanged(dest)
  try {
    copyFileSync(src, dest, COPY_NEW_FILE)
  } catch (err) {
    throw copyRaceError(dest, err)
  }
}

async function copyFileIntoAsync(src: string, dest: string): Promise<void> {
  freeForCopy(dest)
  assertParentUnchanged(dest)
  try {
    await copyFileAsync(src, dest, COPY_NEW_FILE)
  } catch (err) {
    throw copyRaceError(dest, err)
  }
}

/** Prefix of the private staging folder a tree clone is made in, beside its target. */
const CLONE_STAGING_PREFIX = '.slayzone-clone-'

/**
 * Clone the folder `src` to the NEW path `dest` in one step where the OS can
 * ({@link cloneTree}). Staged in a private folder made beside `dest` (same folder,
 * same volume) and renamed into place — `rename` never follows a link, and fails on
 * anything that took the name meanwhile. False: not cloned, nothing left behind; the
 * caller copies entry by entry. Never used when the computer's protected state lies
 * inside `src` (that copy skips it, M7) or when `dest` exists (a merge).
 */
async function cloneDirInto(src: string, dest: string): Promise<boolean> {
  if (lstatOrNull(dest) || protectedHit(src, true)) return false
  const parent = dirname(dest)
  mkdirs(parent)
  const staging = mkdtempSync(join(parent, CLONE_STAGING_PREFIX))
  try {
    const staged = join(staging, 'tree')
    if (!(await cloneTree(src, staged).catch(() => null))) return false
    assertParentUnchanged(dest)
    renameSync(staged, dest)
    return true
  } catch {
    return false
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

function copyEntry(src: string, dest: string): void {
  // The computer's own state is never copied, however deep in the tree (M7): judging
  // the top folder alone let a copy make its credentials readable in a project.
  if (protectedHit(src, false)) return
  const st = lstatSync(src)
  if (st.isSymbolicLink()) {
    // Copied as the link it is: a copy of a link is not a write through it. Its folder
    // is made first (judged, never through a link), as a file's is: a folder holding
    // only links — npm's `node_modules/.bin` — has no file to create it (L5).
    mkdirs(dirname(dest))
    const existing = lstatOrNull(dest)
    if (existing) {
      if (existing.isDirectory() && !existing.isSymbolicLink()) {
        throw new Error(`cannot replace folder '${dest}' with a link`)
      }
      assertParentUnchanged(dest)
      rmSync(dest)
    }
    assertParentUnchanged(dest)
    symlinkSync(readlinkSync(src), dest)
  } else if (st.isDirectory()) {
    mkdirs(dest)
    for (const name of readdirSync(src)) copyEntry(join(src, name), join(dest, name))
  } else if (st.isFile()) {
    copyFileInto(src, dest)
  }
}

/** `fs.write` on the numeric fd `openForWrite` returns, as a promise. */
const writeAsync = promisify(writeCb)

/** How many entries a long copy handles before it lets the event loop run. */
const COPY_YIELD_EVERY = 32
const yieldToLoop = () => new Promise<void>((resolve) => setImmediate(resolve))

/**
 * {@link copyEntry}, asynchronously and in chunks: a tree of tens of thousands of
 * files (a worktree's `node_modules`) must not hold the computer's event loop — that
 * froze every terminal and agent on the machine, and past the heartbeat window the
 * hub declared the computer lost (K3). Same rules as the synchronous copy: each
 * file re-checked and created new (never through a link), links copied as links.
 */
async function copyEntryAsync(src: string, dest: string, state: { n: number }): Promise<void> {
  if (++state.n % COPY_YIELD_EVERY === 0) await yieldToLoop()
  if (protectedHit(src, false)) return // see copyEntry (M7)
  const st = await lstatAsync(src)
  if (st.isSymbolicLink() || (!st.isDirectory() && !st.isFile())) {
    copyEntry(src, dest)
    return
  }
  if (st.isDirectory()) {
    mkdirs(dest)
    for (const name of await readdirAsync(src)) {
      await copyEntryAsync(join(src, name), join(dest, name), state)
    }
    return
  }
  await copyFileIntoAsync(src, dest)
}

/**
 * Every op of `ops`, forgetting the remembered root spellings once it has acted
 * (an async one once it settles) — whether it succeeded or not.
 */
function forgettingRootSpellings<T extends Record<string, (...args: never[]) => unknown>>(
  ops: T
): T {
  const out: Record<string, (...args: never[]) => unknown> = {}
  for (const [name, op] of Object.entries(ops))
    out[name] = (...args: never[]) => {
      let result: unknown
      try {
        result = op(...args)
      } catch (error) {
        forgetRootSpellings()
        throw error
      }
      if (result instanceof Promise) return result.finally(forgetRootSpellings)
      forgetRootSpellings()
      return result
    }
  return out as T
}

/**
 * The only writes a hub frame can cause. Every path is one {@link judgePath}
 * returned (with the access the op needs); each op re-checks right before it acts.
 * Each one forgets the remembered root spellings once it has acted (module doc).
 */
export const jailedFs = forgettingRootSpellings({
  /** Restore POSIX directory permissions after installing its children. */
  setDirectoryMode(judged: string, mode: number): void {
    if (process.platform === 'win32') return
    assertParentUnchanged(judged)
    const fd = openSync(judged, fsConstants.O_RDONLY | NOFOLLOW)
    try {
      if (!fstatSync(fd).isDirectory()) throw new Error('Expected a directory')
      fchmodSync(fd, mode)
    } finally {
      closeSync(fd)
    }
  },
  /** Install an already-verified internal transfer file into a judged user path.
   * Unlike tree-copy, the source is deliberately computer-owned staging state. */
  async installVerifiedFile(
    src: string,
    judgedDest: string,
    mode: number,
    replace = false
  ): Promise<void> {
    const fd = openForWrite(judgedDest, !replace)
    try {
      const source = await openAsync(src, fsConstants.O_RDONLY | NOFOLLOW)
      try {
        const buf = Buffer.allocUnsafe(256 * 1024)
        for (;;) {
          const { bytesRead } = await source.read(buf, 0, buf.length, null)
          if (!bytesRead) break
          let off = 0
          while (off < bytesRead)
            off += (await writeAsync(fd, buf, off, bytesRead - off)).bytesWritten
        }
        fchmodSync(fd, mode)
      } finally {
        await source.close()
      }
    } finally {
      closeSync(fd)
    }
  },
  /** Create a link itself, after all files were installed; never follow its target. */
  createSymlink(judgedDest: string, target: string): void {
    mkdirs(dirname(judgedDest))
    assertParentUnchanged(judgedDest)
    if (lstatOrNull(judgedDest)) throw new Error('Target already exists')
    symlinkSync(target, judgedDest)
  },
  /** Create or overwrite a file (its folders too). */
  writeFile(judged: string, content: string | Uint8Array): void {
    const fd = openForWrite(judged, false)
    try {
      writeFileSync(fd, content)
    } finally {
      closeSync(fd)
    }
  },

  /** Read and update the same existing file without following a replacement link. */
  updateFile<T>(judged: string, update: (fd: number) => T): T {
    assertParentUnchanged(judged)
    const fd = openSync(judged, fsConstants.O_RDWR | NOFOLLOW | fsConstants.O_NONBLOCK)
    try {
      return update(fd)
    } finally {
      closeSync(fd)
    }
  },

  /** Create a NEW file; `File already exists` (a dangling link counts) otherwise. */
  createFile(judged: string, content: string | Uint8Array = ''): void {
    const fd = openForWrite(judged, true)
    try {
      writeFileSync(fd, content)
    } finally {
      closeSync(fd)
    }
  },

  /** Copy a file (judged for reading) to a NEW file; false when the name is taken
   * (a dangling link included). */
  copyFileToNew(src: string, judgedDest: string): boolean {
    if (!statSync(src).isFile()) throw new Error('Source is not a file')
    mkdirs(dirname(judgedDest))
    assertParentUnchanged(judgedDest)
    try {
      copyFileSync(src, judgedDest, COPY_NEW_FILE)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false
      throw err
    }
    return true
  },

  /** `mkdir -p`. */
  mkdir(judged: string): void {
    mkdirs(judged)
  },

  /**
   * Rename an entry (both judged as `entry`). Refuses an existing target unless
   * `replace` (then a file target is replaced, as `rename(2)` does).
   */
  rename(judgedFrom: string, judgedTo: string, opts: { replace?: boolean } = {}): void {
    if (!opts.replace && lstatOrNull(judgedTo)) throw new Error('Target already exists')
    assertParentUnchanged(judgedFrom)
    assertParentUnchanged(judgedTo)
    renameSync(judgedFrom, judgedTo)
  },

  /** Remove an entry (judged as `entry`), recursively; a link is removed, not followed. */
  remove(judged: string, opts: { force?: boolean } = {}): void {
    if (opts.force && !lstatOrNull(judged)) return
    assertParentUnchanged(judged)
    rmSync(judged, { recursive: true, force: opts.force ?? false })
  },

  /** Remove one file or link (judged as `entry`); a link is removed, not followed. */
  unlink(judged: string): void {
    assertParentUnchanged(judged)
    unlinkSync(judged)
  },

  /** Remove one EMPTY folder (judged as `entry`). */
  rmdir(judged: string): void {
    assertParentUnchanged(judged)
    rmdirSync(judged)
  },

  /** Copy a file or folder tree (src judged for reading, dest for writing). */
  copy(judgedSrc: string, judgedDest: string): void {
    if (isInside(judgedDest, judgedSrc)) {
      throw new Error(`cannot copy '${judgedSrc}' into itself`)
    }
    copyEntry(judgedSrc, judgedDest)
  },

  /** {@link jailedFs.copy} for big trees: asynchronous, yielding to the event loop. */
  async copyAsync(judgedSrc: string, judgedDest: string): Promise<void> {
    if (isInside(judgedDest, judgedSrc)) {
      throw new Error(`cannot copy '${judgedSrc}' into itself`)
    }
    // A folder to a new place: one copy-on-write clone where the OS has one.
    const st = await lstatAsync(judgedSrc)
    if (st.isDirectory() && !protectedHit(judgedSrc, false)) {
      if (await cloneDirInto(judgedSrc, judgedDest)) return
    }
    await copyEntryAsync(judgedSrc, judgedDest, { n: 0 })
  }
})
