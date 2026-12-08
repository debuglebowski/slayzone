import { createHash } from 'crypto'
import { platform } from 'os'
import { type Page, PAGE_MAX_BYTES, pageCut } from '@slayzone/platform/bounded-reads'
import type { GitDiffDeferred, GitDiffTextOpts, GitFileDiffsPage } from '../shared/git-text'
import {
  existsSync,
  readFileSync,
  writeFileSync,
  chmodSync,
  constants as fsConstants,
  accessSync,
  statSync
} from 'fs'
import { cp, stat, mkdir } from 'fs/promises'
import { globToRegex } from '../shared/ignored-tree'
import { isAlwaysExcluded } from './ignored-index'
import { createOutputTail } from './output-tail'
import { resolveForkGraph } from './fork-graph'
import path from 'path'
import type {
  ConflictFileContent,
  DetectedWorktree,
  GitDiffSnapshot,
  GitSyncResult,
  MergeResult,
  RebaseProgress,
  RebaseCommitInfo,
  CommitInfo,
  AheadBehind,
  StatusSummary,
  BranchDetail,
  BranchListResult,
  DeleteBranchResult,
  PruneResult,
  DiffStatsSummary,
  WorktreeMetadata,
  RebaseOntoResult,
  DagCommit,
  IgnoredFileNode,
  ResolvedCommit,
  ResolvedGraph,
  ForkGraphResult,
  StashEntry,
  StashApplyResult,
  WorktreeSubmoduleResult
} from '../shared/types'
import type { MergeContext } from '@slayzone/task-contracts'
import {
  execAsync,
  execGit,
  execGitFileList,
  hubSpawn,
  loginShellPathReady,
  hubSpawnSync,
  trimOutput,
  gitDiagnostic as recordDiagnosticEvent,
  readCommandCapped,
  readGitPatchFiles
} from './exec-async'

/**
 * False only when git RAN and said no (or the directory doesn't exist). A git that
 * could not be started throws: answering false made an fd-exhausted hub tell the user
 * their repo was "not a git repository".
 */
export async function isGitRepo(repoPath: string): Promise<boolean> {
  if (!existsSync(repoPath)) return false
  const result = await execAsync('git', ['rev-parse', '--git-dir'], { cwd: repoPath })
  if (result.spawnError) throw new Error(`Could not start git: ${result.spawnError}`)
  return result.status === 0
}

export async function detectWorktrees(repoPath: string): Promise<DetectedWorktree[]> {
  try {
    const output = await execGit(['worktree', 'list', '--porcelain'], { cwd: repoPath })

    const worktrees: DetectedWorktree[] = []
    let current: Partial<DetectedWorktree> = {}

    for (const line of output.split('\n')) {
      if (line.startsWith('worktree ')) {
        if (current.path) {
          worktrees.push(current as DetectedWorktree)
        }
        current = { path: line.slice(9), isMain: false }
      } else if (line.startsWith('branch refs/heads/')) {
        current.branch = line.slice(18)
      } else if (line === 'bare') {
        current.isMain = true
      } else if (line === '') {
        // Empty line marks end of worktree entry
        if (current.path) {
          // First worktree is typically the main one
          if (worktrees.length === 0) {
            current.isMain = true
          }
          worktrees.push({
            path: current.path,
            branch: current.branch ?? null,
            isMain: current.isMain ?? false
          })
          current = {}
        }
      }
    }

    // Handle last entry if no trailing newline
    if (current.path) {
      worktrees.push({
        path: current.path,
        branch: current.branch ?? null,
        isMain: current.isMain ?? false
      })
    }

    return worktrees
  } catch {
    return []
  }
}

export interface WorktreeSetupResult {
  ran: boolean
  success?: boolean
  /** The output (its last 1 MiB when longer: `outputTruncated`; all of it streams). */
  output?: string
  outputBytes?: number
  outputTruncated?: true
}

export async function createWorktree(
  repoPath: string,
  targetPath: string,
  branch?: string,
  sourceBranch?: string
): Promise<void> {
  const args = ['worktree', 'add', targetPath]
  if (branch) args.push('-b', branch)
  if (sourceBranch) args.push(sourceBranch)
  await execGit(args, { cwd: repoPath })
}

const SETUP_SCRIPT = '.slay/worktree-setup.sh'

/** Check if setup script exists and ensure it's executable. Returns script path or null. */
function prepareSetupScript(worktreePath: string): string | null {
  const scriptPath = path.join(worktreePath, SETUP_SCRIPT)
  if (!existsSync(scriptPath)) return null
  try {
    accessSync(scriptPath, fsConstants.X_OK)
  } catch {
    try {
      chmodSync(scriptPath, 0o755)
    } catch {
      return null
    }
  }
  return scriptPath
}

function setupScriptEnv(
  worktreePath: string,
  repoPath: string,
  sourceBranch?: string | null
): NodeJS.ProcessEnv {
  return {
    ...process.env,
    WORKTREE_PATH: worktreePath,
    REPO_PATH: repoPath,
    SOURCE_BRANCH: sourceBranch ?? ''
  }
}

/**
 * Run .slay/worktree-setup.sh asynchronously.
 * Calls onData with stdout/stderr chunks for streaming to a terminal.
 * Returns a promise that resolves when the script completes.
 */
export async function runWorktreeSetupScript(
  worktreePath: string,
  repoPath: string,
  sourceBranch?: string | null,
  onData?: (chunk: string) => void
): Promise<WorktreeSetupResult> {
  const scriptPath = prepareSetupScript(worktreePath)
  if (!scriptPath) return Promise.resolve({ ran: false })

  const startedAt = Date.now()
  const env = setupScriptEnv(worktreePath, repoPath, sourceBranch)
  await loginShellPathReady()

  return new Promise((resolve) => {
    const child = hubSpawn(scriptPath, [], {
      cwd: worktreePath,
      stdio: ['pipe', 'pipe', 'pipe'],
      env
    })

    // The reply carries the output's last MiB; all of it streams through `onData`.
    const tail = createOutputTail()

    const handleData = (data: Buffer) => {
      const text = data.toString()
      tail.push(text)
      onData?.(text)
    }

    child.stdout?.on('data', handleData)
    child.stderr?.on('data', handleData)

    const timeout = setTimeout(() => {
      child.kill('SIGTERM')
    }, 5 * 60_000) // 5 min timeout

    child.on('close', (code) => {
      clearTimeout(timeout)
      const result = tail.result()
      const success = code === 0

      recordDiagnosticEvent({
        level: success ? 'info' : 'error',
        source: 'git',
        event: success ? 'git.worktree_setup_ok' : 'git.worktree_setup_failed',
        message: success
          ? `Setup script completed in ${Date.now() - startedAt}ms`
          : `Setup script failed (exit ${code})`,
        payload: {
          worktreePath,
          repoPath,
          scriptPath,
          durationMs: Date.now() - startedAt,
          exitCode: code,
          output: trimOutput(result.outputTruncated ? tail.head() : result.output)
        }
      })

      resolve({ ran: true, success, ...result })
    })

    child.on('error', (err) => {
      clearTimeout(timeout)
      recordDiagnosticEvent({
        level: 'error',
        source: 'git',
        event: 'git.worktree_setup_failed',
        message: err.message,
        payload: { worktreePath, repoPath, scriptPath }
      })
      resolve({ ran: true, success: false, output: err.message })
    })
  })
}

/**
 * Synchronous version for tests. Same behavior, blocks the process.
 */
export function runWorktreeSetupScriptSync(
  worktreePath: string,
  repoPath: string,
  sourceBranch?: string | null
): WorktreeSetupResult {
  const scriptPath = prepareSetupScript(worktreePath)
  if (!scriptPath) return { ran: false }

  const startedAt = Date.now()
  const env = setupScriptEnv(worktreePath, repoPath, sourceBranch)

  const result = hubSpawnSync(scriptPath, [], {
    cwd: worktreePath,
    encoding: 'utf-8',
    stdio: ['pipe', 'pipe', 'pipe'],
    timeout: 60_000,
    env
  })

  const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim()
  const success = result.status === 0

  recordDiagnosticEvent({
    level: success ? 'info' : 'error',
    source: 'git',
    event: success ? 'git.worktree_setup_ok' : 'git.worktree_setup_failed',
    message: success
      ? `Setup script completed in ${Date.now() - startedAt}ms`
      : `Setup script failed (exit ${result.status})`,
    payload: {
      worktreePath,
      repoPath,
      scriptPath,
      durationMs: Date.now() - startedAt,
      exitCode: result.status,
      output: trimOutput(output)
    }
  })

  return { ran: true, success, output }
}

const SUBMODULE_INIT_TIMEOUT_MS = 5 * 60_000

function hasGitmodules(worktreePath: string): boolean {
  return existsSync(path.join(worktreePath, '.gitmodules'))
}

/**
 * Run `git submodule update --init --recursive` in the new worktree.
 * Streams stdout/stderr via onData. Skipped if .gitmodules absent.
 */
export async function initSubmodules(
  worktreePath: string,
  onData?: (chunk: string) => void
): Promise<WorktreeSubmoduleResult> {
  if (!hasGitmodules(worktreePath)) {
    return Promise.resolve({ ran: false, reason: 'no-gitmodules' })
  }

  const startedAt = Date.now()
  await loginShellPathReady()

  return new Promise((resolve) => {
    const child = hubSpawn('git', ['submodule', 'update', '--init', '--recursive'], {
      cwd: worktreePath,
      stdio: ['pipe', 'pipe', 'pipe']
    })

    const chunks: string[] = []
    let timedOut = false

    const handleData = (data: Buffer) => {
      const text = data.toString()
      chunks.push(text)
      onData?.(text)
    }

    child.stdout?.on('data', handleData)
    child.stderr?.on('data', handleData)

    const timeout = setTimeout(() => {
      timedOut = true
      child.kill('SIGTERM')
    }, SUBMODULE_INIT_TIMEOUT_MS)

    child.on('close', (code) => {
      clearTimeout(timeout)
      const output = chunks.join('').trim()
      const success = !timedOut && code === 0
      const reason = timedOut ? 'timeout' : !success ? 'failed' : undefined

      recordDiagnosticEvent({
        level: success ? 'info' : 'error',
        source: 'git',
        event: success ? 'git.submodule_init_ok' : 'git.submodule_init_failed',
        message: success
          ? `Submodule init completed in ${Date.now() - startedAt}ms`
          : timedOut
            ? 'Submodule init timed out'
            : `Submodule init failed (exit ${code})`,
        payload: {
          worktreePath,
          durationMs: Date.now() - startedAt,
          exitCode: code,
          output: trimOutput(output)
        }
      })

      resolve({ ran: true, success, output, reason })
    })

    child.on('error', (err) => {
      clearTimeout(timeout)
      recordDiagnosticEvent({
        level: 'error',
        source: 'git',
        event: 'git.submodule_init_failed',
        message: err.message,
        payload: { worktreePath }
      })
      resolve({ ran: true, success: false, output: err.message, reason: 'failed' })
    })
  })
}

/** Synchronous version for tests. Same behavior, blocks the process. */
export function initSubmodulesSync(worktreePath: string): WorktreeSubmoduleResult {
  if (!hasGitmodules(worktreePath)) {
    return { ran: false, reason: 'no-gitmodules' }
  }

  const startedAt = Date.now()
  const result = hubSpawnSync('git', ['submodule', 'update', '--init', '--recursive'], {
    cwd: worktreePath,
    encoding: 'utf-8',
    stdio: ['pipe', 'pipe', 'pipe'],
    timeout: 60_000
  })

  const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim()
  const success = result.status === 0

  recordDiagnosticEvent({
    level: success ? 'info' : 'error',
    source: 'git',
    event: success ? 'git.submodule_init_ok' : 'git.submodule_init_failed',
    message: success
      ? `Submodule init completed in ${Date.now() - startedAt}ms`
      : `Submodule init failed (exit ${result.status})`,
    payload: {
      worktreePath,
      durationMs: Date.now() - startedAt,
      exitCode: result.status,
      output: trimOutput(output)
    }
  })

  return { ran: true, success, output, reason: success ? undefined : 'failed' }
}

/** Build a tree of all git-ignored files. One git call, grouped server-side. */
export async function getIgnoredFileTree(repoPath: string): Promise<IgnoredFileNode[]> {
  try {
    const allFiles = (
      await execGitFileList(['ls-files', '--others', '--ignored', '--exclude-standard'], {
        cwd: repoPath
      })
    ).filter((f) => !isAlwaysExcluded(f.split('/').pop()!))
    if (allFiles.length === 0) return []

    // Build nested tree
    const root: IgnoredFileNode = {
      name: '',
      path: '',
      isDirectory: true,
      size: 0,
      fileCount: 0,
      children: []
    }

    for (const f of allFiles) {
      const parts = f.split('/')
      let current = root
      for (let i = 0; i < parts.length; i++) {
        const name = parts[i]
        const fullPath = parts.slice(0, i + 1).join('/')
        const isLast = i === parts.length - 1
        let child = current.children.find((c) => c.name === name)
        if (!child) {
          child = {
            name,
            path: fullPath,
            isDirectory: !isLast,
            size: 0,
            fileCount: 0,
            children: []
          }
          current.children.push(child)
        } else if (!isLast) {
          child.isDirectory = true
        }
        current = child
      }
    }

    // Aggregate fileCount + sort (bottom-up)
    function aggregate(node: IgnoredFileNode): void {
      if (node.children.length === 0) {
        node.fileCount = 1
        return
      }
      node.isDirectory = true
      let count = 0
      for (const child of node.children) {
        aggregate(child)
        count += child.fileCount
      }
      node.fileCount = count
      node.children.sort((a, b) => {
        if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
        return a.name.localeCompare(b.name)
      })
    }
    aggregate(root)

    // Stat only root-level files for size
    for (const child of root.children) {
      if (!child.isDirectory) {
        try {
          child.size = statSync(path.join(repoPath, child.name)).size
        } catch {
          /* skip */
        }
      }
    }

    return root.children
  } catch {
    return []
  }
}

async function getIgnoredTopLevelEntries(repoPath: string): Promise<string[] | null> {
  try {
    const allFiles = await execGitFileList(
      ['ls-files', '--others', '--ignored', '--exclude-standard'],
      { cwd: repoPath }
    )
    const topLevel = new Set<string>()
    for (const f of allFiles) {
      if (isAlwaysExcluded(f.split('/').pop()!)) continue
      topLevel.add(f.split('/')[0])
    }
    return [...topLevel]
  } catch {
    return null
  }
}

/** Discriminated entry describing how a path should be copied to a worktree. */
type IgnoredCopyEntry =
  | { kind: 'whole'; path: string } // path itself is ignored — safe to copy entire tree
  | { kind: 'file'; path: string } // single ignored file under a tracked parent

/**
 * Returns true if `relPath` itself is matched by gitignore rules — i.e. the
 * whole subtree under it can be copied without overwriting tracked content.
 * Returns false if `relPath` is a tracked path (even if it has ignored children).
 */
async function isPathFullyIgnored(repoPath: string, relPath: string): Promise<boolean> {
  await loginShellPathReady()
  return new Promise((resolve) => {
    const child = hubSpawn('git', ['check-ignore', '--quiet', '--', relPath], {
      cwd: repoPath,
      stdio: 'ignore'
    })
    child.on('close', (code) => resolve(code === 0))
    child.on('error', () => resolve(false))
  })
}

/**
 * Expand a user-specified path into safe copy entries. If the path itself is
 * gitignored, returns a single 'whole' entry. Otherwise (tracked path with
 * ignored descendants), enumerates the ignored files under it and returns
 * one 'file' entry per file. Prevents nesting bug where `cp -cR src dst` with
 * an existing `dst` directory copies src INTO dst on macOS.
 */
async function expandIgnoredCopyPath(
  repoPath: string,
  relPath: string
): Promise<IgnoredCopyEntry[]> {
  const sourcePath = path.resolve(repoPath, relPath)
  if (!existsSync(sourcePath)) return []
  if (await isPathFullyIgnored(repoPath, relPath)) {
    return [{ kind: 'whole', path: relPath }]
  }
  try {
    // -z must appear BEFORE `--` or it's parsed as a pathspec instead of an
    // option, producing newline-delimited output that breaks split('\0').
    const stdout = await execGit(
      ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--', relPath],
      { cwd: repoPath }
    )
    const files = stdout
      .split('\0')
      .filter(Boolean)
      .filter((f) => !isAlwaysExcluded(f.split('/').pop()!))
    return files.map((p) => ({ kind: 'file', path: p }))
  } catch {
    return []
  }
}

/**
 * Build safe copy entries for 'all' behavior. Single ls-files call; per
 * top-level entry, decide whole-vs-partial via check-ignore.
 */
async function getAllIgnoredCopyEntries(repoPath: string): Promise<IgnoredCopyEntry[] | null> {
  try {
    const allFiles = (
      await execGitFileList(['ls-files', '--others', '--ignored', '--exclude-standard'], {
        cwd: repoPath
      })
    ).filter((f) => !isAlwaysExcluded(f.split('/').pop()!))

    const byTop = new Map<string, string[]>()
    for (const f of allFiles) {
      const top = f.split('/')[0]
      const list = byTop.get(top)
      if (list) list.push(f)
      else byTop.set(top, [f])
    }

    const entries: IgnoredCopyEntry[] = []
    for (const [top, files] of byTop) {
      if (await isPathFullyIgnored(repoPath, top)) {
        entries.push({ kind: 'whole', path: top })
      } else {
        for (const f of files) entries.push({ kind: 'file', path: f })
      }
    }
    return entries
  } catch {
    return null
  }
}

/**
 * Copy with APFS clonefile (`cp -cR`) on macOS, fall back to `fs.cp` on
 * non-darwin, non-APFS volumes, or any clone failure. Clone is copy-on-write
 * — near-instant, near-zero disk overhead for things like node_modules.
 */
async function clonefileCopy(src: string, dst: string, isDir: boolean): Promise<void> {
  const useClone = process.platform === 'darwin'
  if (useClone) {
    await loginShellPathReady()
    const code = await new Promise<number | null>((resolve) => {
      const child = hubSpawn('cp', ['-cR', src, dst], { stdio: 'ignore' })
      child.on('close', (c) => resolve(c))
      child.on('error', () => resolve(1))
    })
    if (code === 0) return
  }
  // verbatimSymlinks: fs.cp otherwise rewrites relative links to absolute ones
  // pointing back into the SOURCE repo (pnpm's node_modules/<pkg> -> .pnpm/...).
  await cp(src, dst, { recursive: isDir, force: true, verbatimSymlinks: true })
}

/**
 * Copy ignored files from the source repo into a new worktree.
 * - 'all': copies every git-ignored file (via git ls-files)
 * - 'custom': copies only the specified paths (supports * and ? wildcards)
 */
export async function copyIgnoredFiles(
  repoPath: string,
  worktreePath: string,
  behavior: 'all' | 'custom',
  customPaths: string[]
): Promise<void> {
  let entries: IgnoredCopyEntry[] = []

  if (behavior === 'all') {
    const all = await getAllIgnoredCopyEntries(repoPath)
    if (!all) return
    entries = all
  } else {
    const hasGlobs = customPaths.some((p) => /[*?{[]/.test(p))
    let pathsToExpand: string[] = []
    if (hasGlobs) {
      const topLevel = await getIgnoredTopLevelEntries(repoPath)
      if (!topLevel) return
      const matchers = customPaths.map(globToRegex)
      pathsToExpand = topLevel.filter((entry) => matchers.some((re) => re.test(entry)))
    } else {
      pathsToExpand = customPaths
    }
    for (const p of pathsToExpand) {
      entries.push(...(await expandIgnoredCopyPath(repoPath, p)))
    }
  }

  for (const entry of entries) {
    const sourcePath = path.resolve(repoPath, entry.path)
    const destPath = path.resolve(worktreePath, entry.path)

    // Path containment check — prevent traversal
    if (
      !sourcePath.startsWith(path.resolve(repoPath)) ||
      !destPath.startsWith(path.resolve(worktreePath))
    ) {
      recordDiagnosticEvent({
        level: 'warn',
        source: 'git',
        event: 'worktree.copy_skipped_traversal',
        message: `Skipped "${entry.path}" - path escapes repo/worktree root`,
        payload: { repoPath, worktreePath, relPath: entry.path }
      })
      continue
    }

    if (!existsSync(sourcePath)) continue

    try {
      const destDir = path.dirname(destPath)
      await mkdir(destDir, { recursive: true })

      const stats = await stat(sourcePath)
      await clonefileCopy(sourcePath, destPath, stats.isDirectory())
    } catch (err) {
      recordDiagnosticEvent({
        level: 'warn',
        source: 'git',
        event: 'worktree.copy_failed',
        message: `Failed to copy "${entry.path}": ${err instanceof Error ? err.message : String(err)}`,
        payload: { repoPath, worktreePath, relPath: entry.path }
      })
    }
  }

  recordDiagnosticEvent({
    level: 'info',
    source: 'git',
    event: 'worktree.copy_done',
    message: `Copied ${entries.length} ignored entry/entries to worktree`,
    payload: { repoPath, worktreePath, behavior, count: entries.length }
  })
}

/**
 * Look up the branch associated with a worktree path via `git worktree list --porcelain`.
 * Returns null if not found (e.g. detached HEAD or worktree already removed).
 */
async function getWorktreeBranchForPath(
  repoPath: string,
  worktreePath: string
): Promise<string | null> {
  try {
    const resolved = path.resolve(repoPath, worktreePath)
    const worktrees = await detectWorktrees(repoPath)
    return worktrees.find((wt) => path.resolve(wt.path) === resolved)?.branch ?? null
  } catch {
    return null
  }
}

export async function removeWorktree(
  repoPath: string,
  worktreePath: string,
  branchHint?: string
): Promise<{ branchDeleted?: boolean; branchError?: string }> {
  const resolvedPath = path.resolve(repoPath, worktreePath)

  // Only gather branch candidates when caller wants branch deletion.
  // Collect BEFORE removing — metadata disappears after removal.
  const wantsBranchDeletion = branchHint !== undefined
  let metadataBranch: string | null = null
  let liveBranch: string | null = null
  if (wantsBranchDeletion) {
    metadataBranch = await getWorktreeBranchForPath(repoPath, resolvedPath)
    liveBranch = await getCurrentBranch(resolvedPath)
  }

  try {
    await execGit(['worktree', 'remove', resolvedPath, '--force'], { cwd: repoPath })
  } catch (err) {
    if (!existsSync(resolvedPath)) {
      await execGit(['worktree', 'prune'], { cwd: repoPath })
    } else {
      throw err
    }
  }

  if (!wantsBranchDeletion) return {}

  // Build ordered candidate list: metadata (most reliable), caller hint, live branch, path basename
  const candidates = [metadataBranch, branchHint, liveBranch]
    .map((b) => b?.replace(/^refs\/heads\//, '').trim())
    .filter((b): b is string => Boolean(b))

  const basename = path.basename(resolvedPath)
  const allBranches = await listBranches(repoPath)
  if (basename && allBranches.includes(basename) && !candidates.includes(basename)) {
    candidates.push(basename)
  }

  const uniqueCandidates = [...new Set(candidates)]
  if (uniqueCandidates.length === 0) return {}

  const repoBranch = await getCurrentBranch(repoPath)
  for (const branch of uniqueCandidates) {
    if (branch === repoBranch) continue
    const result = await deleteBranch(repoPath, branch, true)
    if (result.success) {
      return { branchDeleted: true }
    }
  }

  return {
    branchDeleted: false,
    branchError: `Could not delete branch (tried: ${uniqueCandidates.join(', ')})`
  }
}

export async function initRepo(repoPath: string): Promise<void> {
  await execGit(['init'], { cwd: repoPath })
}

export async function getCurrentBranch(repoPath: string): Promise<string | null> {
  try {
    const output = await execGit(['branch', '--show-current'], { cwd: repoPath })
    return output.trim() || null
  } catch {
    return null
  }
}

export async function listBranches(repoPath: string): Promise<string[]> {
  try {
    const output = await execGit(['branch', '--list', '--no-color'], { cwd: repoPath })
    return output
      .split('\n')
      .map((line) => line.replace(/^[*+]?\s+/, '').trim())
      .filter(Boolean)
  } catch {
    return []
  }
}

export async function checkoutBranch(repoPath: string, branch: string): Promise<void> {
  await execGit(['checkout', branch], { cwd: repoPath })
}

export async function createBranch(repoPath: string, branch: string): Promise<void> {
  await execGit(['checkout', '-b', branch], { cwd: repoPath })
}

export async function hasUncommittedChanges(repoPath: string): Promise<boolean> {
  try {
    // -uno: ignore untracked files — they don't block git merge
    const output = await execGit(['status', '--porcelain', '-uno'], { cwd: repoPath })
    return output.trim().length > 0
  } catch {
    return false
  }
}

export async function mergeIntoParent(
  projectPath: string,
  parentBranch: string,
  sourceBranch: string
): Promise<MergeResult> {
  try {
    // Check if we're on parent branch, if not checkout
    const currentBranch = await getCurrentBranch(projectPath)
    if (currentBranch !== parentBranch) {
      await execGit(['checkout', parentBranch], { cwd: projectPath })
    }

    // Attempt merge
    try {
      await execGit(['merge', sourceBranch, '--no-ff', '--no-edit'], { cwd: projectPath })
      return { success: true, merged: true, conflicted: false }
    } catch {
      // Check for merge conflicts
      const status = await execGit(['status', '--porcelain'], { cwd: projectPath })
      if (status.includes('UU') || status.includes('AA') || status.includes('DD')) {
        return {
          success: false,
          merged: false,
          conflicted: true,
          error: 'Merge conflicts detected'
        }
      }
      throw new Error('Merge failed')
    }
  } catch (err) {
    return {
      success: false,
      merged: false,
      conflicted: false,
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

export async function abortMerge(repoPath: string): Promise<void> {
  await execGit(['merge', '--abort'], { cwd: repoPath })
}

export async function getConflictedFiles(repoPath: string): Promise<string[]> {
  try {
    return execGitFileList(['diff', '--name-only', '--diff-filter=U'], { cwd: repoPath })
  } catch {
    return []
  }
}

export async function startMergeNoCommit(
  projectPath: string,
  parentBranch: string,
  sourceBranch: string
): Promise<{ clean: boolean; conflictedFiles: string[] }> {
  // Checkout parent branch
  const currentBranch = await getCurrentBranch(projectPath)
  if (currentBranch !== parentBranch) {
    try {
      await execGit(['checkout', parentBranch], { cwd: projectPath })
    } catch (err) {
      const msg =
        err instanceof Error && 'stderr' in err
          ? String((err as { stderr: unknown }).stderr)
          : String(err)
      throw new Error(`Cannot checkout ${parentBranch}: ${msg.trim()}`)
    }
  }

  // Attempt merge with --no-commit
  try {
    await execGit(['merge', sourceBranch, '--no-commit', '--no-ff'], { cwd: projectPath })
    // Clean merge - commit it
    await execGit(['commit', '--no-edit'], { cwd: projectPath })
    return { clean: true, conflictedFiles: [] }
  } catch (err) {
    // Check for conflicts
    const conflictedFiles = await getConflictedFiles(projectPath)
    if (conflictedFiles.length > 0) {
      return { clean: false, conflictedFiles }
    }
    // Some other error - include the actual message
    const msg =
      err instanceof Error && 'stderr' in err
        ? String((err as { stderr: unknown }).stderr)
        : String(err)
    throw new Error(`Merge failed: ${msg.trim()}`)
  }
}

export async function isMergeInProgress(repoPath: string): Promise<boolean> {
  try {
    await execGit(['rev-parse', '--verify', 'MERGE_HEAD'], { cwd: repoPath })
    return true
  } catch {
    return false
  }
}

export async function stageFile(repoPath: string, filePath: string): Promise<void> {
  await execGit(['add', '--', filePath], { cwd: repoPath })
}

export async function unstageFile(repoPath: string, filePath: string): Promise<void> {
  await execGit(['reset', 'HEAD', '--', filePath], { cwd: repoPath })
}

export async function discardFile(
  repoPath: string,
  filePath: string,
  untracked?: boolean
): Promise<void> {
  if (untracked) {
    await execGit(['clean', '-f', '--', filePath], { cwd: repoPath })
  } else {
    await execGit(['checkout', '--', filePath], { cwd: repoPath })
  }
}

export async function stageAll(repoPath: string): Promise<void> {
  await execGit(['add', '-A'], { cwd: repoPath })
}

export async function unstageAll(repoPath: string): Promise<void> {
  await execGit(['reset', 'HEAD'], { cwd: repoPath })
}

export async function getUntrackedFileDiff(repoPath: string, filePath: string): Promise<string> {
  if (!filePath) return ''
  const devNull = platform() === 'win32' ? 'NUL' : '/dev/null'
  // Exit 1 = the files differ: the normal answer for a new file, logged as such.
  const result = await execAsync(
    'git',
    ['diff', '--no-index', '--no-ext-diff', '--', devNull, filePath],
    { cwd: repoPath, okExitCodes: [0, 1] }
  )
  // Exit 1 with no patch is git's "could not access" (file gone meanwhile) — an error.
  if (result.status === 0 || result.stdout) return result.stdout
  throw new Error(
    result.stderr.trim() || `git command failed: git diff --no-index -- ${devNull} ${filePath}`
  )
}

/** Concurrent gits for one untracked-diff batch — a fresh dir of 500 files must not
 *  start 500 processes at once. */
const UNTRACKED_DIFF_CONCURRENCY = 8

/**
 * Patches for a batch of untracked files, keyed by path. A file that can't be read
 * (deleted meanwhile, unreadable) is left out rather than failing the batch.
 */
export async function getUntrackedFileDiffs(
  repoPath: string,
  filePaths: string[]
): Promise<Record<string, string>>
export async function getUntrackedFileDiffs(
  repoPath: string,
  filePaths: string[],
  opts: { paged: true; maxBytes?: number }
): Promise<{ $paged: true } & GitFileDiffsPage>
export async function getUntrackedFileDiffs(
  repoPath: string,
  filePaths: string[],
  opts?: { paged?: boolean; maxBytes?: number }
): Promise<Record<string, string> | ({ $paged: true } & GitFileDiffsPage)>
/**
 * With `paged`: one budgeted batch (`getFileDiffsPage`), marked `$paged` (a whole
 * answer is a record of strings, so `$paged: true` never occurs in one) — what an
 * older computer, which drops the unknown `paged`, never sends.
 */
export async function getUntrackedFileDiffs(
  repoPath: string,
  filePaths: string[],
  opts?: { paged?: boolean; maxBytes?: number }
): Promise<Record<string, string> | ({ $paged: true } & GitFileDiffsPage)> {
  if (opts?.paged)
    return {
      $paged: true,
      ...(await getFileDiffsPage(repoPath, {
        kind: 'untracked',
        filePaths,
        maxBytes: opts.maxBytes
      }))
    }
  const result: Record<string, string> = {}
  const queue = filePaths.filter(Boolean)
  const worker = async (): Promise<void> => {
    for (let filePath = queue.shift(); filePath !== undefined; filePath = queue.shift()) {
      try {
        result[filePath] = await getUntrackedFileDiff(repoPath, filePath)
      } catch {
        // left out — see doc
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(UNTRACKED_DIFF_CONCURRENCY, queue.length) }, worker)
  )
  return result
}

export async function getFileDiff(
  repoPath: string,
  filePath: string,
  staged: boolean,
  opts?: { contextLines?: string; ignoreWhitespace?: boolean }
): Promise<string> {
  const extraFlags: string[] = ['--no-ext-diff', ...diffDisplayFlags(opts)]

  const diffCmd = staged
    ? ['diff', '--cached', ...extraFlags, '--', filePath]
    : ['diff', ...extraFlags, '--', filePath]

  return execGit(diffCmd, { cwd: repoPath })
}

export async function getWorkingDiff(
  repoPath: string,
  opts?: {
    contextLines?: string
    ignoreWhitespace?: boolean
    fromSha?: string
    toSha?: string
    /** Cut each side's patch at {@link DIFF_PAGE_BYTES} between files; list the rest (`deferred`). */
    paged?: boolean
    /** A smaller budget than {@link DIFF_PAGE_BYTES} (never a larger one). */
    maxPatchBytes?: number
  }
): Promise<GitDiffSnapshot> {
  await execGit(['rev-parse', '--git-dir'], { cwd: repoPath }).catch(() => {
    throw new Error(`Not a git repository: ${repoPath}`)
  })

  // Build extra flags from diff settings
  const extraFlags = diffDisplayFlags(opts)
  if (opts?.paged) return getWorkingDiffPaged(repoPath, extraFlags, opts)

  // Range mode: diff two snapshot SHAs. Used by Turns feature to scope the diff
  // to a single agent turn. Everything reported as "unstaged" since the
  // staged/unstaged distinction is meaningless across two committed snapshots.
  if (opts?.fromSha && opts?.toSha) {
    const [files, patch] = await Promise.all([
      execGitFileList(['diff', '--name-only', opts.fromSha, opts.toSha], { cwd: repoPath }),
      execGit(['diff', '--no-ext-diff', ...extraFlags, opts.fromSha, opts.toSha], { cwd: repoPath })
    ])
    return {
      targetPath: repoPath,
      files: files.sort(),
      stagedFiles: [],
      unstagedFiles: files.sort(),
      untrackedFiles: [],
      unstagedPatch: patch,
      stagedPatch: '',
      generatedAt: new Date().toISOString(),
      isGitRepo: true
    }
  }

  // Run independent git queries in parallel
  const [unstagedFiles, stagedFiles, untrackedFiles, unstagedPatch, stagedPatch] =
    await Promise.all([
      execGitFileList(['diff', '--name-only'], { cwd: repoPath }),
      execGitFileList(['diff', '--cached', '--name-only'], { cwd: repoPath }),
      execGitFileList(['ls-files', '--others', '--exclude-standard'], { cwd: repoPath }),
      execGit(['diff', '--no-ext-diff', ...extraFlags], { cwd: repoPath }),
      execGit(['diff', '--cached', '--no-ext-diff', ...extraFlags], { cwd: repoPath })
    ])

  return {
    targetPath: repoPath,
    files: [...new Set([...unstagedFiles, ...stagedFiles, ...untrackedFiles])].sort(),
    stagedFiles: stagedFiles.sort(),
    unstagedFiles: unstagedFiles.sort(),
    untrackedFiles: untrackedFiles.sort(),
    unstagedPatch,
    stagedPatch,
    generatedAt: new Date().toISOString(),
    isGitRepo: true
  }
}

/** Byte budget of one side of a paged snapshot's patch, and of one batch of file patches. */
export const DIFF_PAGE_BYTES = PAGE_MAX_BYTES

function budgetOf(maxBytes: number | undefined): number {
  return Math.max(1, Math.min(maxBytes ?? DIFF_PAGE_BYTES, DIFF_PAGE_BYTES))
}

/** `-U…` / `-w` for a diff's display options, as the panel sends them. */
function diffDisplayFlags(opts?: GitDiffTextOpts): string[] {
  const flags: string[] = []
  if (opts?.contextLines === 'all') flags.push('-U99999')
  else if (opts?.contextLines && ['0', '3', '5'].includes(opts.contextLines))
    flags.push(`-U${opts.contextLines}`)
  if (opts?.ignoreWhitespace) flags.push('-w')
  return flags
}

/**
 * The files of a diff, in git's order — the order of the patch's file sections —
 * with a renamed/copied file's old path. Same args as the patch (so `-w` drops the
 * same files), as `--name-status -z`.
 */
async function diffNames(
  repoPath: string,
  patchArgs: string[]
): Promise<Array<{ path: string; from?: string }>> {
  const tokens = await execGitFileList(['diff', '--name-status', ...patchArgs.slice(1)], {
    cwd: repoPath
  })
  const out: Array<{ path: string; from?: string }> = []
  for (let i = 0; i < tokens.length; ) {
    const status = tokens[i]
    if (status.startsWith('R') || status.startsWith('C')) {
      out.push({ from: tokens[i + 1], path: tokens[i + 2] })
      i += 3
    } else {
      out.push({ path: tokens[i + 1] })
      i += 2
    }
  }
  return out
}

/** A path token as git writes it in a section header: C-quoted (`"…"`, with `\"`, `\\`,
 *  `\t`… and octal bytes) when it holds special bytes, else verbatim. */
function unquoteGitPath(token: string): string {
  if (!token.startsWith('"') || !token.endsWith('"') || token.length < 2) return token
  const escapes: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13 }
  const bytes: number[] = []
  for (let i = 1; i < token.length - 1; i++) {
    const c = token[i]
    if (c !== '\\') {
      bytes.push(...Buffer.from(c, 'utf8'))
      continue
    }
    const next = token[++i]
    if (next >= '0' && next <= '7') {
      bytes.push(Number.parseInt(token.slice(i, i + 3), 8))
      i += 2
    } else bytes.push(escapes[next] ?? next.charCodeAt(0))
  }
  return Buffer.from(bytes).toString('utf8')
}

/**
 * The files whose sections `patch` carries, read from the headers git actually wrote.
 * Not by position: during a merge git writes the unmerged `diff --cc` section first,
 * and `--name-status` lists an unmerged path twice (`U` and its worktree status).
 */
function emittedPaths(patch: string, names: Array<{ path: string; from?: string }>): Set<string> {
  const byHeader = new Map(names.map((n) => [`a/${n.from ?? n.path} b/${n.path}`, n.path]))
  const out = new Set<string>()
  for (const m of patch.matchAll(/^diff (--git|--cc|--combined) (.*)$/gm)) {
    const rest = m[2].replace(/"(?:[^"\\]|\\.)*"/g, unquoteGitPath)
    if (m[1] !== '--git') out.add(rest)
    else {
      const path = byHeader.get(rest)
      if (path !== undefined) out.add(path)
    }
  }
  return out
}

/** git's default prefixes, whatever the user's `diff.noprefix` / `diff.mnemonicPrefix`:
 *  the panel's parser and {@link emittedPaths} read `a/…` `b/…`. */
const DIFF_PREFIXES = ['--src-prefix=a/', '--dst-prefix=b/']

/** One side of a paged snapshot: whole files up to the budget, the rest named. */
async function pagedSide(
  repoPath: string,
  patchArgs: string[],
  maxBytes: number
): Promise<{ patch: string; deferred: Array<{ path: string; from?: string }> }> {
  const args = [patchArgs[0], ...DIFF_PREFIXES, ...patchArgs.slice(1)]
  const page = await readGitPatchFiles(args, { cwd: repoPath, maxBytes })
  if (page.complete) return { patch: page.text, deferred: [] }
  const names = await diffNames(repoPath, patchArgs)
  const emitted = emittedPaths(page.text, names)
  // Every name git did not write a section for, once (an unmerged path is listed twice).
  const seen = new Set<string>()
  const deferred = names.filter((n) => {
    if (emitted.has(n.path) || seen.has(n.path)) return false
    seen.add(n.path)
    return true
  })
  return { patch: page.text, deferred }
}

/** `git diff --raw -z <args>`'s entries by (new) path: `:<modes> <shas> <status>`
 *  and the path(s). An unstaged entry's src side is the file's index entry. */
async function rawEntries(repoPath: string, args: string[]): Promise<Map<string, string>> {
  // `:<modes> <shas> <status>\0<path>\0` (+ `<new path>\0` for a rename/copy).
  const raw = (await execGit(['diff', ...args, '--raw', '-z'], { cwd: repoPath })).split('\0')
  const entries = new Map<string, string>()
  for (let i = 0; i + 1 < raw.length; ) {
    const meta = raw[i]
    if (!meta.startsWith(':')) {
      i++
      continue
    }
    const pair = /\s[RC]\d*$/.test(meta)
    const target = pair ? raw[i + 2] : raw[i + 1]
    entries.set(target, `${meta}\0${raw[i + 1]}`)
    i += pair ? 3 : 2
  }
  return entries
}

/**
 * Each deferred file's fingerprint, and one over them all. Unstaged: the worktree
 * file's size+mtime AND its index entry (the unstaged diff is worktree vs index, so
 * a partial stage changes it too). Staged: its `--cached --raw` entry. Range diffs
 * are immutable: ''.
 */
async function deferredFingerprints(
  repoPath: string,
  unstaged: string[],
  staged: string[]
): Promise<{
  fingerprint: string
  fingerprints: { unstaged: Record<string, string>; staged: Record<string, string> }
}> {
  const fingerprints = {
    unstaged: {} as Record<string, string>,
    staged: {} as Record<string, string>
  }
  if (unstaged.length > 0) {
    const index = await rawEntries(repoPath, [])
    for (const f of unstaged) {
      const st = await stat(path.join(repoPath, f)).catch(() => null)
      fingerprints.unstaged[f] =
        `${st ? `${st.size}:${st.mtimeMs}` : 'gone'}\0${index.get(f) ?? 'none'}`
    }
  }
  if (staged.length > 0) {
    const entries = await rawEntries(repoPath, ['--cached'])
    for (const f of staged) fingerprints.staged[f] = entries.get(f) ?? 'gone'
  }
  const hash = createHash('sha256')
  for (const side of [fingerprints.unstaged, fingerprints.staged])
    for (const [f, fp] of Object.entries(side)) hash.update(`${f}\0${fp}\0`)
  hash.update('\0')
  return { fingerprint: hash.digest('hex'), fingerprints }
}

async function getWorkingDiffPaged(
  repoPath: string,
  flags: string[],
  opts: { fromSha?: string; toSha?: string; maxPatchBytes?: number }
): Promise<GitDiffSnapshot> {
  const maxBytes = budgetOf(opts.maxPatchBytes)
  const toDeferred = (
    unstaged: Array<{ path: string; from?: string }>,
    staged: Array<{ path: string; from?: string }>,
    prints: Pick<GitDiffDeferred, 'fingerprint' | 'fingerprints'>
  ): GitDiffDeferred | undefined => {
    if (unstaged.length === 0 && staged.length === 0) return undefined
    const renamedFrom: Record<string, string> = {}
    for (const n of [...unstaged, ...staged]) if (n.from) renamedFrom[n.path] = n.from
    return {
      unstaged: unstaged.map((n) => n.path),
      staged: staged.map((n) => n.path),
      renamedFrom,
      ...prints
    }
  }
  if (opts.fromSha && opts.toSha) {
    const [files, side] = await Promise.all([
      execGitFileList(['diff', '--name-only', opts.fromSha, opts.toSha], { cwd: repoPath }),
      pagedSide(repoPath, ['diff', '--no-ext-diff', ...flags, opts.fromSha, opts.toSha], maxBytes)
    ])
    const deferred = toDeferred(side.deferred, [], {
      fingerprint: '',
      fingerprints: {
        unstaged: Object.fromEntries(side.deferred.map((n) => [n.path, ''])),
        staged: {}
      }
    })
    return {
      targetPath: repoPath,
      files: files.sort(),
      stagedFiles: [],
      unstagedFiles: files.sort(),
      untrackedFiles: [],
      unstagedPatch: side.patch,
      stagedPatch: '',
      generatedAt: new Date().toISOString(),
      isGitRepo: true,
      ...(deferred && { deferred })
    }
  }
  const [unstagedFiles, stagedFiles, untrackedFiles, unstaged, staged] = await Promise.all([
    execGitFileList(['diff', '--name-only'], { cwd: repoPath }),
    execGitFileList(['diff', '--cached', '--name-only'], { cwd: repoPath }),
    execGitFileList(['ls-files', '--others', '--exclude-standard'], { cwd: repoPath }),
    pagedSide(repoPath, ['diff', '--no-ext-diff', ...flags], maxBytes),
    pagedSide(repoPath, ['diff', '--cached', '--no-ext-diff', ...flags], maxBytes)
  ])
  const deferred = toDeferred(
    unstaged.deferred,
    staged.deferred,
    unstaged.deferred.length || staged.deferred.length
      ? await deferredFingerprints(
          repoPath,
          unstaged.deferred.map((n) => n.path),
          staged.deferred.map((n) => n.path)
        )
      : { fingerprint: '' }
  )
  return {
    targetPath: repoPath,
    files: [...new Set([...unstagedFiles, ...stagedFiles, ...untrackedFiles])].sort(),
    stagedFiles: stagedFiles.sort(),
    unstagedFiles: unstagedFiles.sort(),
    untrackedFiles: untrackedFiles.sort(),
    unstagedPatch: unstaged.patch,
    stagedPatch: staged.patch,
    generatedAt: new Date().toISOString(),
    isGitRepo: true,
    ...(deferred && { deferred })
  }
}

/** A single file's diff command, as `getFileDiff` / `getUntrackedFileDiff` run it. */
export function fileDiffCommand(q: {
  kind: 'unstaged' | 'staged' | 'untracked' | 'range'
  filePath: string
  fromPath?: string
  opts?: GitDiffTextOpts
  fromSha?: string
  toSha?: string
}): { args: string[]; okExitCodes: number[] } {
  if (q.kind === 'untracked') {
    const devNull = platform() === 'win32' ? 'NUL' : '/dev/null'
    return {
      args: ['diff', '--no-index', '--no-ext-diff', '--', devNull, q.filePath],
      okExitCodes: [0, 1]
    }
  }
  // A rename's old path joins the pathspec so git pairs them as in the whole diff.
  const paths = q.fromPath ? [q.fromPath, q.filePath] : [q.filePath]
  const flags = ['--no-ext-diff', ...diffDisplayFlags(q.opts)]
  if (q.kind === 'range') {
    if (!q.fromSha || !q.toSha) throw new Error('a range diff needs fromSha and toSha')
    return { args: ['diff', ...flags, q.fromSha, q.toSha, '--', ...paths], okExitCodes: [0] }
  }
  return {
    args:
      q.kind === 'staged'
        ? ['diff', '--cached', ...flags, '--', ...paths]
        : ['diff', ...flags, '--', ...paths],
    okExitCodes: [0]
  }
}

/** Concurrent gits for one batch of file patches. */
const FILE_DIFFS_CONCURRENCY = 8

/**
 * Patches of `filePaths`, one git each, as a budgeted batch: files in order while
 * they fit (at least one); a file whose own patch is over the budget is `large`
 * (read it page by page); the rest `deferred` (ask again). A file that cannot be
 * read (gone meanwhile) is left out, as the whole-batch op does.
 */
export async function getFileDiffsPage(
  repoPath: string,
  q: {
    kind: 'unstaged' | 'staged' | 'untracked' | 'range'
    filePaths: string[]
    /** Per file, a rename's old path ('' / absent = none). */
    fromPaths?: string[]
    opts?: GitDiffTextOpts
    fromSha?: string
    toSha?: string
    maxBytes?: number
  }
): Promise<GitFileDiffsPage> {
  const budget = budgetOf(q.maxBytes)
  type Got = { kind: 'text'; text: string } | { kind: 'large' } | { kind: 'gone' }
  const got: Array<Got | undefined> = []
  let done = 0
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < q.filePaths.length && done < budget) {
      const i = next++
      const filePath = q.filePaths[i]
      const { args, okExitCodes } = fileDiffCommand({
        kind: q.kind,
        filePath,
        fromPath: q.fromPaths?.[i] || undefined,
        opts: q.opts,
        fromSha: q.fromSha,
        toSha: q.toSha
      })
      const r = await readCommandCapped('git', args, {
        cwd: repoPath,
        okExitCodes,
        maxBytes: budget
      }).catch(() => null)
      if (!r) got[i] = { kind: 'gone' }
      else if (!r.complete) got[i] = { kind: 'large' }
      // `--no-index` exit 1 with no patch = the file could not be read.
      else if (q.kind === 'untracked' && r.code !== 0 && !r.text) got[i] = { kind: 'gone' }
      else {
        got[i] = { kind: 'text', text: r.text }
        done += Buffer.byteLength(r.text)
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(FILE_DIFFS_CONCURRENCY, q.filePaths.length) }, worker)
  )

  const page: GitFileDiffsPage = { diffs: {}, deferred: [], large: [] }
  let bytes = 0
  let taken = 0
  let full = false
  q.filePaths.forEach((filePath, i) => {
    const g = got[i]
    if (g?.kind === 'large') page.large.push(filePath)
    else if (g?.kind === 'gone') return
    else if (!g || full) page.deferred.push(filePath)
    else {
      const size = Buffer.byteLength(g.text)
      if (taken > 0 && bytes + size > budget) {
        full = true
        page.deferred.push(filePath)
        return
      }
      page.diffs[filePath] = g.text
      bytes += size
      taken++
    }
  })
  return page
}

export async function getConflictContent(
  repoPath: string,
  filePath: string
): Promise<ConflictFileContent> {
  const gitShow = async (stage: string): Promise<string | null> => {
    try {
      return await execGit(['show', `${stage}:${filePath}`], { cwd: repoPath })
    } catch {
      return null
    }
  }

  let merged: string | null = null
  try {
    merged = readFileSync(path.join(repoPath, filePath), 'utf-8')
  } catch {
    // File may have been deleted
  }

  const [base, ours, theirs] = await Promise.all([gitShow(':1'), gitShow(':2'), gitShow(':3')])

  return { path: filePath, base, ours, theirs, merged }
}

export function writeResolvedFile(repoPath: string, filePath: string, content: string): void {
  writeFileSync(path.join(repoPath, filePath), content, 'utf-8')
}

export async function commitFiles(repoPath: string, message: string): Promise<void> {
  await execGit(['commit', '-m', message], { cwd: repoPath })
}

/** One file with uncommitted changes: its repo-relative path and porcelain status. */
export interface ChangedFile {
  path: string
  /** `M`, `A`, `D`, `R`, `??` (untracked), …: the index and worktree columns, trimmed. */
  status: string
}

/**
 * Every file with uncommitted changes, untracked ones listed one by one (`-uall`), from
 * `git status --porcelain -z` (NUL-separated, so any file name reads back as is). A
 * rename names its new path.
 */
export async function listChangedFiles(repoPath: string): Promise<ChangedFile[]> {
  const out = await execGit(['status', '--porcelain', '-z', '-uall'], { cwd: repoPath })
  const parts = out.split('\0')
  const files: ChangedFile[] = []
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i]
    if (entry.length < 4) continue
    const status = entry.slice(0, 2).trim()
    files.push({ path: entry.slice(3), status })
    // A rename or copy is followed by its old path: skip it.
    if (/[RC]/.test(entry.slice(0, 2))) i++
  }
  return files
}

/**
 * Commit exactly `filePaths` (new, changed or deleted) with `message`, leaving every
 * other change uncommitted. Hooks are skipped: this is a carrier commit SlayZone makes
 * and undoes (`uncommitLast`), never the user's commit.
 */
export async function commitPaths(
  repoPath: string,
  filePaths: string[],
  message: string
): Promise<void> {
  await execGit(['add', '-A', '--', ...filePaths], { cwd: repoPath })
  await execGit(['commit', '--no-verify', '-m', message, '--', ...filePaths], { cwd: repoPath })
}

/**
 * Undo the last commit, keeping its changes staged, but only when it is the one named
 * (`subject`): a commit someone made since is never touched. Answers whether it did.
 */
export async function uncommitLast(repoPath: string, subject: string): Promise<boolean> {
  const head = (await execGit(['log', '-1', '--format=%s'], { cwd: repoPath })).trim()
  if (head !== subject) return false
  await execGit(['reset', '--soft', 'HEAD~1'], { cwd: repoPath })
  return true
}

// --- General tab operations ---

function parseCommitOutput(output: string): CommitInfo[] {
  const lines = output.trim().split('\n')
  const commits: CommitInfo[] = []
  for (let i = 0; i + 4 < lines.length; i += 5) {
    commits.push({
      hash: lines[i],
      shortHash: lines[i + 1],
      message: lines[i + 2],
      author: lines[i + 3],
      relativeDate: lines[i + 4]
    })
  }
  return commits
}

export async function getRecentCommits(repoPath: string, count = 5): Promise<CommitInfo[]> {
  try {
    const output = await execGit(['log', `-${count}`, '--format=%H%n%h%n%s%n%an%n%ar'], {
      cwd: repoPath
    })
    return parseCommitOutput(output)
  } catch {
    return []
  }
}

export async function getAheadBehind(
  repoPath: string,
  branch: string,
  upstream: string
): Promise<AheadBehind> {
  try {
    const output = await execGit(
      ['rev-list', '--left-right', '--count', `${upstream}...${branch}`],
      { cwd: repoPath }
    )
    const [behind, ahead] = output.trim().split(/\s+/).map(Number)
    return { ahead: ahead || 0, behind: behind || 0 }
  } catch {
    return { ahead: 0, behind: 0 }
  }
}

function parseStatusOutput(output: string): StatusSummary {
  const lines = output.trim().split('\n').filter(Boolean)
  let staged = 0,
    unstaged = 0,
    untracked = 0
  for (const line of lines) {
    const x = line[0],
      y = line[1]
    if (x === '?') {
      untracked++
      continue
    }
    if (x !== ' ' && x !== '?') staged++
    if (y !== ' ' && y !== '?') unstaged++
  }
  return { staged, unstaged, untracked }
}

export async function getStatusSummary(repoPath: string): Promise<StatusSummary> {
  try {
    const output = await execGit(['status', '--porcelain'], { cwd: repoPath })
    return parseStatusOutput(output)
  } catch {
    return { staged: 0, unstaged: 0, untracked: 0 }
  }
}

// --- Rebase operations ---

async function getGitDir(repoPath: string): Promise<string> {
  const output = await execGit(['rev-parse', '--git-dir'], { cwd: repoPath })
  const dir = output.trim()
  return path.isAbsolute(dir) ? dir : path.join(repoPath, dir)
}

export async function isRebaseInProgress(repoPath: string): Promise<boolean> {
  try {
    const gitDir = await getGitDir(repoPath)
    return (
      existsSync(path.join(gitDir, 'rebase-merge')) || existsSync(path.join(gitDir, 'rebase-apply'))
    )
  } catch {
    return false
  }
}

export async function getRebaseProgress(repoPath: string): Promise<RebaseProgress | null> {
  try {
    const gitDir = await getGitDir(repoPath)
    const mergeDir = path.join(gitDir, 'rebase-merge')
    const applyDir = path.join(gitDir, 'rebase-apply')
    const dir = existsSync(mergeDir) ? mergeDir : existsSync(applyDir) ? applyDir : null
    if (!dir) return null

    const current = parseInt(readFileSync(path.join(dir, 'msgnum'), 'utf-8').trim(), 10)
    const total = parseInt(readFileSync(path.join(dir, 'end'), 'utf-8').trim(), 10)

    // Parse done file (applied commits)
    const commits: RebaseCommitInfo[] = []
    try {
      const doneContent = readFileSync(path.join(dir, 'done'), 'utf-8').trim()
      for (const line of doneContent.split('\n').filter(Boolean)) {
        const match = line.match(
          /^(?:pick|reword|edit|squash|fixup|exec|drop)\s+([a-f0-9]+)\s+(.*)/
        )
        if (match) {
          const idx = commits.length + 1
          commits.push({
            hash: match[1],
            shortHash: match[1].slice(0, 7),
            message: match[2],
            status: idx < current ? 'applied' : 'current'
          })
        }
      }
    } catch {
      /* no done file yet */
    }

    // Parse todo file (pending commits)
    try {
      const todoContent = readFileSync(path.join(dir, 'git-rebase-todo'), 'utf-8').trim()
      for (const line of todoContent.split('\n').filter(Boolean)) {
        if (line.startsWith('#')) continue
        const match = line.match(
          /^(?:pick|reword|edit|squash|fixup|exec|drop)\s+([a-f0-9]+)\s+(.*)/
        )
        if (match) {
          commits.push({
            hash: match[1],
            shortHash: match[1].slice(0, 7),
            message: match[2],
            status: 'pending'
          })
        }
      }
    } catch {
      /* no todo file */
    }

    return { current, total, commits }
  } catch {
    return null
  }
}

export async function abortRebase(repoPath: string): Promise<void> {
  await execGit(['rebase', '--abort'], { cwd: repoPath })
}

export async function continueRebase(
  repoPath: string
): Promise<{ done: boolean; conflictedFiles: string[] }> {
  try {
    await execGit(['rebase', '--continue'], { cwd: repoPath })
    // Check if rebase is still in progress
    if (await isRebaseInProgress(repoPath)) {
      const files = await getConflictedFiles(repoPath)
      return { done: false, conflictedFiles: files }
    }
    return { done: true, conflictedFiles: [] }
  } catch {
    const files = await getConflictedFiles(repoPath)
    return { done: false, conflictedFiles: files }
  }
}

export async function skipRebaseCommit(
  repoPath: string
): Promise<{ done: boolean; conflictedFiles: string[] }> {
  try {
    await execGit(['rebase', '--skip'], { cwd: repoPath })
    if (await isRebaseInProgress(repoPath)) {
      const files = await getConflictedFiles(repoPath)
      return { done: false, conflictedFiles: files }
    }
    return { done: true, conflictedFiles: [] }
  } catch {
    const files = await getConflictedFiles(repoPath)
    return { done: false, conflictedFiles: files }
  }
}

export async function getMergeContext(repoPath: string): Promise<MergeContext | null> {
  try {
    const gitDir = await getGitDir(repoPath)

    // Check for rebase
    const mergeDir = path.join(gitDir, 'rebase-merge')
    const applyDir = path.join(gitDir, 'rebase-apply')
    if (existsSync(mergeDir) || existsSync(applyDir)) {
      const dir = existsSync(mergeDir) ? mergeDir : applyDir
      let sourceBranch = 'unknown'
      let targetBranch = 'unknown'
      try {
        sourceBranch = readFileSync(path.join(dir, 'head-name'), 'utf-8')
          .trim()
          .replace('refs/heads/', '')
      } catch {
        /* fallback */
      }
      try {
        const ontoHash = readFileSync(path.join(dir, 'onto'), 'utf-8').trim()
        const name = await execGit(['name-rev', '--name-only', ontoHash], { cwd: repoPath })
        targetBranch = name.trim().replace(/~\d+$/, '')
      } catch {
        /* fallback */
      }
      return { type: 'rebase', sourceBranch, targetBranch }
    }

    // Check for merge
    if (await isMergeInProgress(repoPath)) {
      const targetBranch = (await getCurrentBranch(repoPath)) ?? 'unknown'
      let sourceBranch = 'unknown'
      try {
        const name = await execGit(['name-rev', '--name-only', 'MERGE_HEAD'], { cwd: repoPath })
        sourceBranch = name.trim().replace(/~\d+$/, '')
      } catch {
        /* fallback */
      }
      return { type: 'merge', sourceBranch, targetBranch }
    }

    return null
  } catch {
    return null
  }
}

// --- Remote operations ---

export async function getRemoteUrl(repoPath: string): Promise<string | null> {
  try {
    const output = await execGit(['remote', 'get-url', 'origin'], { cwd: repoPath })
    return output.trim() || null
  } catch {
    return null
  }
}

export async function getAheadBehindUpstream(
  repoPath: string,
  branch: string
): Promise<AheadBehind | null> {
  try {
    const output = await execGit(
      ['rev-list', '--left-right', '--count', `${branch}...${branch}@{upstream}`],
      { cwd: repoPath }
    )
    const [ahead, behind] = output.trim().split(/\s+/).map(Number)
    return { ahead: ahead || 0, behind: behind || 0 }
  } catch {
    return null
  }
}

export async function gitFetch(repoPath: string): Promise<void> {
  await execGit(['fetch'], { cwd: repoPath })
}

/**
 * Push the branch checked out at `repoPath`. Which branch is decided here, from git —
 * never from a name the client sends: a stale or wrong name pushed another branch
 * (`git push -u origin main` from a checkout on a feature branch). With an upstream,
 * a plain push honors it; without one, HEAD is published to origin under its own
 * name and tracked.
 */
export async function gitPush(repoPath: string, force?: boolean): Promise<GitSyncResult> {
  try {
    const head = (await execGit(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repoPath })).trim()
    if (head === 'HEAD') {
      return { success: false, error: 'Not on a branch (detached HEAD) — nothing to push' }
    }
    const hasUpstream = await execGit(
      ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'],
      { cwd: repoPath }
    ).then(
      () => true,
      () => false
    )
    const args = ['push']
    if (force) args.push('--force-with-lease')
    if (!hasUpstream) args.push('-u', 'origin', 'HEAD')
    await execGit(args, { cwd: repoPath })
    return { success: true }
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export async function gitPull(repoPath: string): Promise<GitSyncResult> {
  try {
    await execGit(['pull'], { cwd: repoPath })
    return { success: true }
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) }
  }
}

// --- Branch tab operations ---

export async function getDefaultBranch(
  repoPath: string,
  knownBranches?: string[]
): Promise<string> {
  try {
    const output = await execGit(['symbolic-ref', 'refs/remotes/origin/HEAD'], { cwd: repoPath })
    return output.trim().replace('refs/remotes/origin/', '')
  } catch {
    // Fallback: check for main/master using provided list (avoids extra spawn)
    const branches = knownBranches ?? (await listBranches(repoPath))
    if (branches.includes('main')) return 'main'
    if (branches.includes('master')) return 'master'
    return branches[0] ?? 'main'
  }
}

/** `%(upstream:track,nobracket)` → ahead/behind vs upstream; null when the upstream is
 *  gone (matches getAheadBehindUpstream, whose rev-list fails then). */
function parseUpstreamTrack(track: string): AheadBehind | null {
  if (track === 'gone') return null
  const ahead = /ahead (\d+)/.exec(track)
  const behind = /behind (\d+)/.exec(track)
  return { ahead: ahead ? Number(ahead[1]) : 0, behind: behind ? Number(behind[1]) : 0 }
}

export async function listBranchesDetailed(repoPath: string): Promise<BranchListResult> {
  try {
    const fields =
      '%(refname:short)%00%(objectname:short)%00%(objectname)%00%(subject)%00%(authorname)%00%(committerdate:relative)%00%(upstream:short)%00%(upstream:track,nobracket)'
    const listRefs = (extra: string): Promise<string> =>
      execGit(
        ['for-each-ref', '--sort=-committerdate', `--format=${fields}${extra}`, 'refs/heads/'],
        {
          cwd: repoPath
        }
      )
    const [defaultBranch, currentBranch] = await Promise.all([
      getDefaultBranch(repoPath),
      getCurrentBranch(repoPath)
    ])

    // One process for every branch's ahead/behind vs default (`%(ahead-behind:)`, git
    // ≥ 2.41). Older git (or a default branch with no local ref) → per-branch rev-list,
    // the first 10 branches only, as before.
    let output: string
    let batchedDefault = true
    try {
      output = await listRefs(`%00%(ahead-behind:${defaultBranch})`)
    } catch {
      batchedDefault = false
      output = await listRefs('')
    }

    const parsed = output
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [name, shortHash, hash, message, author, relativeDate, upstream, track, ab] =
          line.split('\0')
        return {
          name,
          shortHash,
          hash,
          message,
          author,
          relativeDate,
          upstream: upstream || null,
          track: track ?? '',
          ab: ab ?? ''
        }
      })

    const fallbackDefault = batchedDefault
      ? []
      : await Promise.all(
          parsed.slice(0, 10).map((b) =>
            b.name !== defaultBranch
              ? getAheadBehind(repoPath, b.name, defaultBranch).catch(() => ({
                  ahead: 0,
                  behind: 0
                }))
              : Promise.resolve(null)
          )
        )

    const branches: BranchDetail[] = parsed.map((b, i) => {
      let aheadBehindDefault: AheadBehind | null = null
      if (b.name !== defaultBranch) {
        if (batchedDefault) {
          const [ahead, behind] = b.ab.split(' ').map(Number)
          aheadBehindDefault = { ahead: ahead || 0, behind: behind || 0 }
        } else {
          aheadBehindDefault = fallbackDefault[i] ?? null
        }
      }
      return {
        name: b.name,
        lastCommit: {
          hash: b.hash,
          shortHash: b.shortHash,
          message: b.message,
          author: b.author,
          relativeDate: b.relativeDate
        },
        upstream: b.upstream,
        aheadBehindUpstream: b.upstream ? parseUpstreamTrack(b.track) : null,
        aheadBehindDefault,
        isDefault: b.name === defaultBranch,
        isCurrent: b.name === currentBranch
      }
    })

    return { branches, defaultBranch }
  } catch {
    return { branches: [], defaultBranch: 'main' }
  }
}

export async function listRemoteBranches(repoPath: string): Promise<string[]> {
  try {
    const output = await execGit(['branch', '-r', '--list', '--no-color'], { cwd: repoPath })
    return output
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.includes(' -> '))
  } catch {
    return []
  }
}

export async function getMergeBase(
  repoPath: string,
  branch1: string,
  branch2: string
): Promise<string | null> {
  try {
    const output = await execGit(['merge-base', branch1, branch2], { cwd: repoPath })
    return output.trim() || null
  } catch {
    return null
  }
}

export async function getCommitsSince(
  repoPath: string,
  sinceRef: string,
  branch: string
): Promise<CommitInfo[]> {
  try {
    const output = await execGit(
      ['log', `${sinceRef}..${branch}`, '--format=%H%n%h%n%s%n%an%n%ar'],
      { cwd: repoPath }
    )
    return parseCommitOutput(output)
  } catch {
    return []
  }
}

/** Most commits one page of `getCommitsSincePage` carries (its byte budget applies too). */
export const COMMITS_PAGE_ITEMS = 2000

/**
 * {@link getCommitsSince} in bounded pages: newest first, at most
 * {@link COMMITS_PAGE_ITEMS} commits and {@link PAGE_MAX_BYTES} per page. The cursor
 * pins both ends as they were at the first page (the branch's tip and `sinceRef`'s
 * commit), so one read's pages describe one history even when either ref moves. The
 * first page reads errors as empty, as the whole read answers them; a later page's
 * error is an error (never a silently short list).
 */
export async function getCommitsSincePage(
  repoPath: string,
  sinceRef: string,
  branch: string,
  cursor: string | null,
  opts: { maxItems?: number } = {}
): Promise<Page<CommitInfo>> {
  let tip: string
  let since: string
  let skip: number
  if (cursor === null) {
    const commitOf = (ref: string) =>
      execGit(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd: repoPath })
        .then((out) => out.trim())
        .catch(() => '')
    const [resolvedTip, resolvedSince] = await Promise.all([commitOf(branch), commitOf(sinceRef)])
    if (!resolvedTip || !resolvedSince) return { items: [], nextCursor: null }
    tip = resolvedTip
    since = resolvedSince
    skip = 0
  } else {
    // `tip:since:skip`; an older computer's `tip:skip` keeps its `sinceRef` by name.
    const m = /^([0-9a-f]{40,64}):(?:([0-9a-f]{40,64}):)?(\d+)$/.exec(cursor)
    if (!m) throw new Error(`invalid commits cursor '${cursor}'`)
    tip = m[1]
    since = m[2] ?? sinceRef
    skip = Number(m[3])
  }
  const maxItems = Math.max(1, Math.min(opts.maxItems ?? COMMITS_PAGE_ITEMS, COMMITS_PAGE_ITEMS))
  let commits: CommitInfo[]
  try {
    const output = await execGit(
      [
        'log',
        `${since}..${tip}`,
        `--skip=${skip}`,
        `-${maxItems + 1}`,
        '--format=%H%n%h%n%s%n%an%n%ar'
      ],
      { cwd: repoPath }
    )
    commits = parseCommitOutput(output)
  } catch (err) {
    if (cursor !== null) throw err
    return { items: [], nextCursor: null }
  }
  const n = pageCut(commits.slice(0, maxItems), { maxItems })
  const more = n < commits.length
  return { items: commits.slice(0, n), nextCursor: more ? `${tip}:${since}:${skip + n}` : null }
}

export async function getCommitsBeforeRef(
  repoPath: string,
  ref: string,
  count = 3
): Promise<CommitInfo[]> {
  try {
    // Use -n + --skip instead of ref~count range — works even when history is shorter than count
    const output = await execGit(
      ['log', ref, '--skip=1', `-${count}`, '--format=%H%n%h%n%s%n%an%n%ar'],
      { cwd: repoPath }
    )
    return parseCommitOutput(output)
  } catch {
    return []
  }
}

export async function deleteBranch(
  repoPath: string,
  branch: string,
  force?: boolean
): Promise<DeleteBranchResult> {
  try {
    await execGit(['branch', force ? '-D' : '-d', branch], { cwd: repoPath })
    return { success: true }
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export async function pruneRemote(repoPath: string): Promise<PruneResult> {
  try {
    const output = await execGit(['remote', 'prune', 'origin'], { cwd: repoPath })
    const pruned = output
      .split('\n')
      .filter((line) => line.includes('[pruned]'))
      .map((line) => line.replace(/.*\[pruned\]\s*/, '').trim())
    return { pruned }
  } catch {
    return { pruned: [] }
  }
}

// --- Worktree tab operations ---

export async function rebaseOnto(
  worktreePath: string,
  ontoBranch: string
): Promise<RebaseOntoResult> {
  try {
    await execGit(['rebase', ontoBranch], { cwd: worktreePath })
    return { success: true }
  } catch (err) {
    const inProgress = await isRebaseInProgress(worktreePath)
    if (inProgress) {
      return {
        success: false,
        conflicted: true,
        error: 'Rebase has conflicts — resolve in terminal'
      }
    }
    return { success: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export async function mergeFrom(worktreePath: string, branch: string): Promise<MergeResult> {
  try {
    await execGit(['merge', branch, '--no-edit'], { cwd: worktreePath })
    return { success: true, merged: true, conflicted: false }
  } catch (err) {
    const conflicted = await isMergeInProgress(worktreePath)
    if (conflicted) {
      const files = await getConflictedFiles(worktreePath)
      return {
        success: false,
        merged: false,
        conflicted: true,
        error: `Conflicts in ${files.length} file(s)`
      }
    }
    return {
      success: false,
      merged: false,
      conflicted: false,
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

export async function getDiffStats(repoPath: string, ref: string): Promise<DiffStatsSummary> {
  try {
    const output = await execGit(['diff', '--numstat', `${ref}...HEAD`], { cwd: repoPath })
    const lines = output.trim().split('\n').filter(Boolean)
    let filesChanged = 0,
      insertions = 0,
      deletions = 0
    for (const line of lines) {
      const [ins, del] = line.split('\t')
      filesChanged++
      if (ins !== '-') insertions += parseInt(ins, 10) || 0
      if (del !== '-') deletions += parseInt(del, 10) || 0
    }
    return { filesChanged, insertions, deletions }
  } catch {
    return { filesChanged: 0, insertions: 0, deletions: 0 }
  }
}

// --- DAG graph operations ---

export async function getCommitDag(
  repoPath: string,
  limit: number,
  branches?: string[]
): Promise<DagCommit[]> {
  try {
    const args = [
      'log',
      '--topo-order',
      '--ignore-missing',
      `-${limit}`,
      '--decorate=full',
      '--format=%H%n%h%n%P%n%s%n%an%n%ar%n%D%x00'
    ]
    if (branches && branches.length > 0) {
      args.push(...branches)
    } else {
      args.push('--all')
    }
    const output = await execGit(args, { cwd: repoPath })
    const commits: DagCommit[] = []
    for (const record of output.split('\x00')) {
      const lines = record.trim().split('\n')
      if (lines.length < 6 || !lines[0]) continue
      commits.push({
        hash: lines[0],
        shortHash: lines[1],
        parents: lines[2] ? lines[2].split(' ').filter(Boolean) : [],
        message: lines[3],
        author: lines[4],
        relativeDate: lines[5],
        refs: lines[6]
          ? lines[6]
              .split(', ')
              .map((r) => r.trim())
              .filter(Boolean)
          : []
      })
    }
    return commits
  } catch {
    return []
  }
}

export interface ResolvedBranches {
  /** Branches that forked from baseBranch (direct children) */
  children: string[]
  /** Branches already merged into baseBranch */
  merged: string[]
}

export async function resolveChildBranches(
  repoPath: string,
  baseBranch: string
): Promise<ResolvedBranches> {
  // Constant process count whatever the branch count (a per-branch merge-base fan-out
  // spawned ~200 gits per poll on a busy repo and starved every other git call).
  // A "child" is an unmerged local branch sharing history with baseBranch, i.e. one
  // that contains a root commit of baseBranch.
  try {
    const [rootsOutput, mergedOutput] = await Promise.all([
      execGit(['rev-list', '--max-parents=0', baseBranch], { cwd: repoPath }),
      execGit(['branch', '--merged', baseBranch, '--no-color'], { cwd: repoPath })
    ])
    const roots = rootsOutput.split('\n').filter(Boolean)
    const childrenOutput = await execGit(
      [
        'for-each-ref',
        `--no-merged=${baseBranch}`,
        ...roots.map((r) => `--contains=${r}`),
        '--format=%(refname:short)',
        'refs/heads/'
      ],
      { cwd: repoPath }
    )

    const mergedBranches = mergedOutput
      .split('\n')
      .map((l) => l.replace(/^[*+]?\s+/, '').trim())
      .filter(Boolean)

    return {
      children: childrenOutput
        .split('\n')
        .filter(Boolean)
        .filter((b) => b !== baseBranch),
      merged: mergedBranches.filter((b) => b !== baseBranch)
    }
  } catch {
    return { children: [], merged: [] }
  }
}

export async function getWorktreeMetadata(worktreePath: string): Promise<WorktreeMetadata> {
  const [diskResult, createdAt] = await Promise.all([
    execAsync('du', ['-sh', worktreePath])
      .then((r) => r.stdout.trim().split(/\s+/)[0] || '?')
      .catch(() => '?'),
    // Use first commit date on this branch as proxy for worktree creation
    execGit(['log', '--reverse', '--format=%aI', '-1'], { cwd: worktreePath })
      .then((out) => out.trim() || null)
      .catch(() => null)
  ])
  return { path: worktreePath, diskSize: diskResult, createdAt }
}

// ─── Commit graph normalization ─────────────────────────────────

/**
 * Parse a single ref from git's `%D` output with `--decorate=full`.
 * Full paths are unambiguous: refs/heads/ = local, refs/remotes/ = remote, refs/tags/ = tag.
 */
function parseRef(raw: string): {
  type: 'branch' | 'remote' | 'tag' | 'head'
  name: string
  isHead: boolean
} {
  const trimmed = raw.trim()
  if (trimmed === 'HEAD') return { type: 'head', name: 'HEAD', isHead: true }
  if (trimmed.startsWith('HEAD -> ')) {
    const refPath = trimmed.slice(8) // e.g. 'refs/heads/main'
    const name = refPath.replace(/^refs\/heads\//, '')
    return { type: 'branch', name, isHead: true }
  }
  if (trimmed.startsWith('tag: ')) {
    const refPath = trimmed.slice(5) // e.g. 'refs/tags/v1.0'
    const name = refPath.replace(/^refs\/tags\//, '')
    return { type: 'tag', name, isHead: false }
  }
  if (trimmed.startsWith('refs/remotes/')) {
    const name = trimmed.slice(13) // e.g. 'origin/main'
    return { type: 'remote', name, isHead: false }
  }
  if (trimmed.startsWith('refs/heads/')) {
    const name = trimmed.slice(11) // e.g. 'feature/api-v2'
    return { type: 'branch', name, isHead: false }
  }
  // Fallback for bare names (shouldn't happen with --decorate=full)
  return { type: 'branch', name: trimmed, isHead: false }
}

/**
 * Resolve raw DagCommit[] into a ResolvedGraph with all git-ref semantics pre-processed.
 * Pure function — no git calls. When diverged, `localOnlyHashes` (from `git rev-list`)
 * enables accurate shared-commit detection that the truncated DAG alone can't provide.
 */
export function resolveCommitGraph(
  commits: DagCommit[],
  baseBranch: string,
  requestedBranches?: string[],
  localOnlyHashes?: Set<string>
): ResolvedGraph {
  if (commits.length === 0) return { commits: [], baseBranch, branches: [] }

  // Collect all known local branch names (from refs)
  const localBranchNames = new Set<string>()
  for (const c of commits) {
    for (const raw of c.refs) {
      const parsed = parseRef(raw)
      if (parsed.type === 'branch') localBranchNames.add(parsed.name)
    }
  }

  // Parse refs for each commit
  const commitParsedRefs = new Map<
    string,
    { branchRefs: string[]; tags: string[]; isHead: boolean }
  >()
  for (const c of commits) {
    const branchRefs: string[] = []
    const tags: string[] = []
    let isHead = false
    for (const raw of c.refs) {
      const parsed = parseRef(raw)
      if (parsed.isHead) isHead = true
      if (parsed.type === 'branch') {
        branchRefs.push(parsed.name)
      } else if (parsed.type === 'remote') {
        const parts = parsed.name.split('/')
        const remoteName = parts[0]
        const localName = parts.slice(1).join('/')
        if (localName === 'HEAD') {
          // Skip origin/HEAD — it's not a real branch
        } else if (remoteName !== 'origin') {
          // Skip non-origin remotes (forks) — they clutter the graph
        } else if (!localBranchNames.has(localName)) {
          // No local branch — show as the local name
          branchRefs.push(localName)
        } else {
          // Local exists — show origin/X so user can see remote tip position
          branchRefs.push(`origin/${localName}`)
        }
      } else if (parsed.type === 'tag') {
        tags.push(parsed.name)
      }
    }
    // Deduplicate (multiple remotes can map to same display name)
    const uniqueRefs = [...new Set(branchRefs)]
    // Filter out branch refs not in the requested set (git %D shows ALL refs)
    const filteredRefs = requestedBranches
      ? uniqueRefs.filter(
          (r) =>
            requestedBranches.includes(r) || requestedBranches.includes(r.replace(/^origin\//, ''))
        )
      : uniqueRefs
    commitParsedRefs.set(c.hash, { branchRefs: filteredRefs, tags, isHead })
  }

  // --- 3-pass branch ownership ---
  const commitBranchName = new Map<string, string>()

  // Pass 1: map branch-tip commits to their branch name (skip origin/ display refs).
  // Prefer baseBranch when multiple refs point at the same commit.
  for (const c of commits) {
    const parsed = commitParsedRefs.get(c.hash)!
    const localRefs = parsed.branchRefs.filter((r) => !r.startsWith('origin/'))
    if (localRefs.length === 0) continue
    const ownerRef = localRefs.includes(baseBranch) ? baseBranch : localRefs[0]
    commitBranchName.set(c.hash, ownerRef)
  }

  // Pass 1b: detect diverged local/remote — promote origin/X to a real branch.
  // For each origin/X display ref where local X exists: check if origin/X's commit
  // is reachable from local X's tip (or vice versa). If neither, they've diverged.
  const localTipHashes = new Map<string, string>()
  for (const c of commits) {
    const parsed = commitParsedRefs.get(c.hash)!
    for (const ref of parsed.branchRefs) {
      if (!ref.startsWith('origin/') && !localTipHashes.has(ref)) {
        localTipHashes.set(ref, c.hash)
      }
    }
  }
  const hashToCommit = new Map<string, DagCommit>()
  for (const c of commits) hashToCommit.set(c.hash, c)
  let originBaseDiverged = false
  for (const c of commits) {
    const parsed = commitParsedRefs.get(c.hash)!
    for (const ref of parsed.branchRefs) {
      if (!ref.startsWith('origin/')) continue
      const localName = ref.slice(7)
      const localTipHash = localTipHashes.get(localName)
      if (!localTipHash) continue
      let localReachesOrigin = false
      let walker: DagCommit | undefined = hashToCommit.get(localTipHash)
      while (walker) {
        if (walker.hash === c.hash) {
          localReachesOrigin = true
          break
        }
        walker = walker.parents.length > 0 ? hashToCommit.get(walker.parents[0]) : undefined
      }
      let originReachesLocal = false
      walker = hashToCommit.get(c.hash)
      while (walker) {
        if (walker.hash === localTipHash) {
          originReachesLocal = true
          break
        }
        walker = walker.parents.length > 0 ? hashToCommit.get(walker.parents[0]) : undefined
      }
      if (!localReachesOrigin && !originReachesLocal) {
        commitBranchName.set(c.hash, ref)
        if (localName === baseBranch) originBaseDiverged = true
      } else if (originReachesLocal && !localReachesOrigin) {
        if (!commitBranchName.has(c.hash)) {
          commitBranchName.set(c.hash, localName)
        }
      }
    }
  }

  // Pass 2: for merge commits, extract source branch name for display (mergedFrom).
  // These are NOT real branches — just metadata for the commit row label.
  // mergedFrom commits get their parents overridden to the merge's first parent
  // so they render as a simple bump (merge → side dot → back to main) with no long edges.
  const mergedFromMap = new Map<string, string>()
  const mergedFromParentOverride = new Map<string, string[]>()
  for (const c of commits) {
    if (c.parents.length < 2) continue
    const mergeMatch =
      c.message.match(/from\s+\S+\/(.+)$/) ?? c.message.match(/Merge branch '([^']+)'/)
    if (!mergeMatch) continue
    // Skip "merge main into feature" — reparenting a main-branch commit breaks the base chain
    if (mergeMatch[1] === baseBranch) continue
    for (let p = 1; p < c.parents.length; p++) {
      const parentHash = c.parents[p]
      if (!commitBranchName.has(parentHash)) {
        mergedFromMap.set(parentHash, mergeMatch[1])
        // mergedFrom commit → merge's first parent (stays on main track)
        mergedFromParentOverride.set(parentHash, [c.parents[0]])
        // merge commit → mergedFrom commit (no bypassing edge)
        mergedFromParentOverride.set(c.hash, [parentHash])
      }
    }
  }

  // Pass 3: propagate branch name down through first-parent chain
  // Base branch gets priority: it skips past other branch tips to claim shared ancestry.
  // When diverged, origin/<baseBranch> acts as the canonical trunk for shared commits.
  const originBaseName = `origin/${baseBranch}`
  for (const c of commits) {
    if (!commitBranchName.has(c.hash)) continue
    const name = commitBranchName.get(c.hash)!
    const isBase = name === baseBranch || (originBaseDiverged && name === originBaseName)
    let current = c
    while (current.parents.length > 0) {
      const parent = hashToCommit.get(current.parents[0])
      if (!parent) break
      const existing = commitBranchName.get(parent.hash)
      if (existing && existing !== name) {
        if (isBase) {
          // Base branch: skip explicit branch tips but keep claiming ancestors
          const parentParsed = commitParsedRefs.get(parent.hash)
          if (parentParsed && parentParsed.branchRefs.length > 0) {
            current = parent
            continue
          }
        } else {
          break
        }
      }
      commitBranchName.set(parent.hash, name)
      current = parent
    }
  }

  // Pass 4: when diverged and localOnlyHashes is available, reclaim shared commits.
  // Any commit owned by baseBranch that is NOT in localOnlyHashes is shared history
  // and should belong to origin/<baseBranch> (the trunk).
  if (originBaseDiverged && localOnlyHashes) {
    for (const c of commits) {
      const owner = commitBranchName.get(c.hash)
      if (owner !== baseBranch && owner !== undefined) continue
      if (localOnlyHashes.has(c.hash)) continue
      commitBranchName.set(c.hash, originBaseName)
    }
  }

  // Collect all unique branch names in priority order (base first)
  const branchOrder: string[] = []
  const branchSeen = new Set<string>()
  if (baseBranch) {
    branchOrder.push(baseBranch)
    branchSeen.add(baseBranch)
  }
  for (const c of commits) {
    const name = commitBranchName.get(c.hash)
    if (name && !branchSeen.has(name)) {
      branchOrder.push(name)
      branchSeen.add(name)
    }
  }

  // Build resolved commits
  const resolved: ResolvedCommit[] = commits.map((c) => {
    const parsed = commitParsedRefs.get(c.hash)!
    const commitBranch = commitBranchName.get(c.hash) ?? baseBranch
    return {
      hash: c.hash,
      shortHash: c.shortHash,
      message: c.message,
      author: c.author,
      relativeDate: c.relativeDate,
      parents: mergedFromParentOverride.get(c.hash) ?? c.parents,
      branch: commitBranch,
      branchRefs: parsed.branchRefs,
      tags: parsed.tags,
      isBranchTip:
        parsed.branchRefs.some((r) => !r.startsWith('origin/')) ||
        parsed.branchRefs.some(
          (r) => r.startsWith('origin/') && commitBranchName.get(c.hash) === r
        ),
      isHead: parsed.isHead,
      ...(mergedFromMap.has(c.hash) ? { mergedFrom: mergedFromMap.get(c.hash) } : {})
    }
  })

  return { commits: resolved, baseBranch, branches: branchOrder }
}

/**
 * Build a ResolvedGraph from pre-separated fork data.
 * Fork graphs use simple sequential layout — no parent hashes needed.
 */
/** IPC-ready: fetch DAG + resolve in one call */
export async function getResolvedCommitDag(
  repoPath: string,
  limit: number,
  branches: string[] | undefined,
  baseBranch: string
): Promise<ResolvedGraph> {
  // Include origin/ tracking refs so diverged remote commits appear in the DAG
  const expandedBranches = branches
    ? [...branches, ...branches.map((b) => `origin/${b}`)]
    : undefined
  const raw = await getCommitDag(repoPath, limit, expandedBranches)

  // Detect local-only commits: commits on baseBranch that are NOT ancestors of origin/baseBranch.
  // This requires actual git calls — the DAG alone can't determine this with truncated history.
  let localOnlyHashes: Set<string> | undefined
  try {
    const output = await execGit(['rev-list', baseBranch, '--not', `origin/${baseBranch}`], {
      cwd: repoPath
    })
    localOnlyHashes = new Set(output.trim().split('\n').filter(Boolean))
  } catch {
    /* no upstream or other error — skip */
  }

  return resolveCommitGraph(raw, baseBranch, branches, localOnlyHashes)
}

/** IPC-ready: fetch fork comparison data + resolve in one call */
export async function getResolvedForkGraph(
  targetPath: string,
  repoPath: string,
  activeBranch: string,
  compareBranch: string,
  activeBranchLabel: string,
  compareBranchLabel: string
): Promise<ForkGraphResult | null> {
  const mergeBase = await getMergeBase(repoPath, activeBranch, compareBranch)
  if (!mergeBase) return null

  const [baseCommits, featureCommits, preFork] = await Promise.all([
    getCommitsSince(repoPath, mergeBase, compareBranch),
    getCommitsSince(targetPath, mergeBase, activeBranch),
    getCommitsBeforeRef(repoPath, mergeBase, 3)
  ])

  const graph = resolveForkGraph({
    baseBranchCommits: baseCommits,
    baseBranchName: compareBranchLabel,
    featureBranchCommits: featureCommits,
    featureBranchName: activeBranchLabel,
    forkPoint: mergeBase,
    preForkCommits: preFork
  })

  return {
    graph,
    forkPoint: mergeBase,
    featureCount: featureCommits.length,
    baseCount: baseCommits.length
  }
}

/** IPC-ready: fetch upstream fork graph — resolves @{upstream} server-side */
export async function getResolvedUpstreamGraph(
  repoPath: string,
  branch: string
): Promise<ForkGraphResult | null> {
  const upstreamRef = `${branch}@{upstream}`
  return getResolvedForkGraph(repoPath, repoPath, branch, upstreamRef, branch, `origin/${branch}`)
}

/** IPC-ready: build a simple single-branch ResolvedGraph from recent commits */
export async function getResolvedRecentCommits(
  repoPath: string,
  count: number,
  branchName: string
): Promise<ResolvedGraph> {
  const commits = await getRecentCommits(repoPath, count)
  const resolved: ResolvedCommit[] = commits.map((c, i) => ({
    ...c,
    parents: [],
    branch: branchName,
    branchRefs: i === 0 ? [branchName] : [],
    tags: [],
    isBranchTip: i === 0,
    isHead: i === 0
  }))
  return { commits: resolved, baseBranch: branchName, branches: [branchName] }
}

// --- Stash ---

const STASH_FIELD_SEP = '\x1f'

function parseStashLine(
  line: string,
  index: number
): Omit<StashEntry, 'filesChanged' | 'insertions' | 'deletions' | 'includesUntracked'> | null {
  const parts = line.split(STASH_FIELD_SEP)
  if (parts.length < 3) return null
  const [sha, rawMessage, timestamp] = parts
  const createdAt = Number(timestamp) || 0
  // rawMessage format: "WIP on <branch>: <sha> <subject>" or "On <branch>: <user-msg>"
  let branch = 'unknown'
  let message = rawMessage
  const onMatch = rawMessage.match(/^(?:WIP )?[Oo]n ([^:]+): (.*)$/)
  if (onMatch) {
    branch = onMatch[1]
    message = onMatch[2]
  }
  return { index, sha, rawMessage, message, branch, createdAt }
}

export async function listStashes(repoPath: string): Promise<StashEntry[]> {
  try {
    const format = ['%H', '%gs', '%ct'].join(STASH_FIELD_SEP)
    const out = await execGit(['reflog', 'show', 'stash', `--format=${format}`], { cwd: repoPath })
    const lines = out.split('\n').filter(Boolean)
    const entries: StashEntry[] = []
    for (let i = 0; i < lines.length; i++) {
      const base = parseStashLine(lines[i], i)
      if (!base) continue
      let filesChanged = 0
      let insertions = 0
      let deletions = 0
      let includesUntracked = false
      try {
        const stats = await execGit(['stash', 'show', '--shortstat', `stash@{${i}}`], {
          cwd: repoPath
        })
        // e.g. " 3 files changed, 42 insertions(+), 18 deletions(-)"
        const fc = stats.match(/(\d+)\s+files?\s+changed/)
        const ins = stats.match(/(\d+)\s+insertions?/)
        const del = stats.match(/(\d+)\s+deletions?/)
        if (fc) filesChanged = Number(fc[1])
        if (ins) insertions = Number(ins[1])
        if (del) deletions = Number(del[1])
      } catch {
        /* empty stash or no diff */
      }
      try {
        // stash^3 exists iff untracked files were included
        await execGit(['rev-parse', '--verify', `stash@{${i}}^3`], { cwd: repoPath })
        includesUntracked = true
      } catch {
        /* no untracked */
      }
      entries.push({ ...base, filesChanged, insertions, deletions, includesUntracked })
    }
    return entries
  } catch {
    return []
  }
}

export async function createStash(
  repoPath: string,
  message: string,
  includeUntracked: boolean,
  keepIndex: boolean
): Promise<GitSyncResult> {
  const args = ['stash', 'push']
  if (includeUntracked) args.push('-u')
  if (keepIndex) args.push('-k')
  if (message) args.push('-m', message)
  try {
    const result = await execAsync('git', args, { cwd: repoPath })
    if (result.status !== 0) {
      return { success: false, error: result.stderr.trim() || 'stash push failed' }
    }
    // "No local changes to save" comes back with status 0 — detect it
    if (/No local changes to save/.test(result.stdout)) {
      return { success: false, error: 'No local changes to save' }
    }
    return { success: true }
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) }
  }
}

async function runStashApplyOrPop(
  repoPath: string,
  subcommand: 'apply' | 'pop',
  index: number
): Promise<StashApplyResult> {
  const result = await execAsync('git', ['stash', subcommand, `stash@{${index}}`], {
    cwd: repoPath
  })
  if (result.status === 0) return { success: true, conflicted: false }
  const combined = `${result.stdout}\n${result.stderr}`
  const conflicted = /CONFLICT|needs merge|could not (?:restore|apply)/i.test(combined)
  return {
    success: false,
    conflicted,
    error: result.stderr.trim() || result.stdout.trim() || `stash ${subcommand} failed`
  }
}

export function applyStash(repoPath: string, index: number): Promise<StashApplyResult> {
  return runStashApplyOrPop(repoPath, 'apply', index)
}

export function popStash(repoPath: string, index: number): Promise<StashApplyResult> {
  return runStashApplyOrPop(repoPath, 'pop', index)
}

export async function dropStash(repoPath: string, index: number): Promise<GitSyncResult> {
  try {
    await execGit(['stash', 'drop', `stash@{${index}}`], { cwd: repoPath })
    return { success: true }
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export async function branchFromStash(
  repoPath: string,
  index: number,
  branchName: string
): Promise<GitSyncResult> {
  try {
    await execGit(['stash', 'branch', branchName, `stash@{${index}}`], { cwd: repoPath })
    return { success: true }
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export async function getStashDiff(repoPath: string, index: number): Promise<string> {
  try {
    return await execGit(['stash', 'show', '-p', '--no-color', `stash@{${index}}`], {
      cwd: repoPath
    })
  } catch {
    return ''
  }
}

/** Whether the checkout has a github.com remote (false when git cannot tell). */
export async function hasGithubRemote(repoPath: string): Promise<boolean> {
  try {
    const output = await execGit(['remote', '-v'], { cwd: repoPath })
    return /github\.com/i.test(output)
  } catch {
    return false
  }
}

/** Publish the checked-out branch to `origin` unless it already has an upstream. */
export async function ensureBranchPushed(repoPath: string): Promise<void> {
  try {
    await execGit(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], { cwd: repoPath })
    return // upstream exists
  } catch {
    // no upstream — push
  }

  const branchOutput = await execGit(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repoPath })
  const branch = branchOutput.trim()

  const push = await execAsync('git', ['push', '-u', 'origin', branch], {
    cwd: repoPath,
    timeout: 30000
  })
  if (push.status !== 0) {
    const stderr = push.stderr?.trim() || 'Unknown error'
    throw new Error(`Failed to push branch: ${stderr}`)
  }
}

export { resolveForkGraph }
