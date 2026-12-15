/**
 * The git panel's operations, declared ONCE: each op's input schema and which of
 * its fields are filesystem paths. The hub's `worktrees` router validates with it,
 * and the computer's `git.op` handler validates the same input again and jails
 * every path it names before running the op (`@slayzone/worktrees/git-ops`).
 *
 * `paths`: absolute paths on the machine that runs the op (a checkout, a worktree).
 * `repoRelative`: paths INSIDE the op's repo (a file to stage, a conflict to write) —
 * each must stay inside it, never `../` out of it.
 *
 * Pure data + zod: lean enough for the renderer and the computer to import.
 */
import { z } from 'zod'

const s = z.string()
const b = z.boolean()
const n = z.number()
const u = z.unknown()

type Fields<I extends z.ZodObject> = keyof z.infer<I> & string

export interface GitOpDef<I extends z.ZodObject = z.ZodObject> {
  readonly input: I
  readonly paths: readonly Fields<I>[]
  readonly repoRelative: readonly Fields<I>[]
  /**
   * Absolute paths the op makes a NEW root of (`git worktree add`'s target): under a
   * path scope they may lie outside the scope, never inside someone else's root.
   */
  readonly newRoots: readonly Fields<I>[]
}

function op<I extends z.ZodObject>(
  input: I,
  paths: readonly Fields<I>[],
  repoRelative: readonly Fields<I>[] = [],
  newRoots: readonly Fields<I>[] = []
): GitOpDef<I> {
  return { input, paths, repoRelative, newRoots }
}

const at = z.object({ path: s })
/** A diff's display options (as `getFileDiff`'s `opts` carries them). */
const diffTextOpts = z.object({ contextLines: s.max(8).optional(), ignoreWhitespace: b.optional() })
/** A commit id: hex only, so it can never be taken for an option. */
const sha = s.regex(/^[0-9a-fA-F]{4,64}$/)
const repo = z.object({ repoPath: s })

export const gitOpsContract = {
  isGitRepo: op(at, ['path']),
  init: op(at, ['path']),
  getCurrentBranch: op(at, ['path']),
  listBranches: op(at, ['path']),
  checkoutBranch: op(z.object({ path: s, branch: s }), ['path']),
  createBranch: op(z.object({ path: s, branch: s }), ['path']),
  hasUncommittedChanges: op(at, ['path']),
  mergeIntoParent: op(z.object({ projectPath: s, parentBranch: s, sourceBranch: s }), [
    'projectPath'
  ]),
  abortMerge: op(at, ['path']),
  isMergeInProgress: op(at, ['path']),
  getConflictedFiles: op(at, ['path']),
  getWorkingDiff: op(z.object({ path: s, opts: u.optional() }), ['path']),
  stageFile: op(z.object({ path: s, filePath: s }), ['path'], ['filePath']),
  unstageFile: op(z.object({ path: s, filePath: s }), ['path'], ['filePath']),
  discardFile: op(
    z.object({ path: s, filePath: s, untracked: b.optional() }),
    ['path'],
    ['filePath']
  ),
  stageAll: op(at, ['path']),
  unstageAll: op(at, ['path']),
  getFileDiff: op(
    z.object({ repoPath: s, filePath: s, staged: b, opts: u.optional() }),
    ['repoPath'],
    ['filePath']
  ),
  getUntrackedFileDiff: op(z.object({ repoPath: s, filePath: s }), ['repoPath'], ['filePath']),
  getUntrackedFileDiffs: op(
    // `paged`: a budgeted batch marked `$paged` (an older computer drops the key and
    // answers the whole record).
    z.object({ repoPath: s, filePaths: z.array(s), paged: b.optional() }),
    ['repoPath'],
    ['filePaths']
  ),
  // Bounded diffs (`boundedReads` computers): the files a paged working-diff snapshot
  // deferred, in budgeted batches; `fromPaths[i]` = a rename's old path ('' = none).
  getFileDiffsPage: op(
    z.object({
      repoPath: s,
      kind: z.enum(['unstaged', 'staged', 'untracked', 'range']),
      filePaths: z.array(s).max(10_000),
      fromPaths: z.array(s).max(10_000).optional(),
      opts: diffTextOpts.optional(),
      fromSha: sha.optional(),
      toSha: sha.optional()
    }),
    ['repoPath'],
    ['filePaths', 'fromPaths']
  ),
  // One large git text, page by page (`cursor` null = the first page).
  readGitText: op(
    z.object({
      repoPath: s,
      kind: z.enum(['fileDiff', 'rangeFileDiff', 'untrackedDiff', 'stashDiff']),
      filePath: s.optional(),
      fromPath: s.optional(),
      staged: b.optional(),
      index: z.number().int().nonnegative().optional(),
      fromSha: sha.optional(),
      toSha: sha.optional(),
      opts: diffTextOpts.optional(),
      cursor: s.max(100).nullable()
    }),
    ['repoPath'],
    ['filePath', 'fromPath']
  ),
  getConflictContent: op(z.object({ repoPath: s, filePath: s }), ['repoPath'], ['filePath']),
  writeResolvedFile: op(
    z.object({ repoPath: s, filePath: s, content: s }),
    ['repoPath'],
    ['filePath']
  ),
  commitFiles: op(z.object({ repoPath: s, message: s }), ['repoPath']),

  isRebaseInProgress: op(at, ['path']),
  getRebaseProgress: op(repo, ['repoPath']),
  abortRebase: op(at, ['path']),
  continueRebase: op(at, ['path']),
  skipRebaseCommit: op(at, ['path']),
  getMergeContext: op(repo, ['repoPath']),

  getRecentCommits: op(z.object({ repoPath: s, count: n.optional() }), ['repoPath']),
  getAheadBehind: op(z.object({ repoPath: s, branch: s, upstream: s }), ['repoPath']),
  getStatusSummary: op(repo, ['repoPath']),
  isDirty: op(at, ['path']),
  // What removing this worktree would lose (a Done removing it: worktree-loss.ts).
  getWorktreeLossReport: op(at, ['path']),
  getRemoteUrl: op(at, ['path']),
  getAheadBehindUpstream: op(z.object({ path: s, branch: s }), ['path']),
  fetch: op(at, ['path']),
  // No branch input: pushes what is checked out at `path` (see gitPush).
  push: op(z.object({ path: s, force: b.optional() }), ['path']),
  pull: op(at, ['path']),

  getDefaultBranch: op(at, ['path']),
  listBranchesDetailed: op(at, ['path']),
  listRemoteBranches: op(at, ['path']),
  getMergeBase: op(z.object({ path: s, branch1: s, branch2: s }), ['path']),
  getCommitsSince: op(z.object({ path: s, sinceRef: s, branch: s }), ['path']),
  // `getCommitsSince` in bounded pages (`boundedReads` computers); the hub reads it
  // for `getCommitsSince` and builds `getResolvedForkGraph` from it.
  getCommitsSincePage: op(
    z.object({ path: s, sinceRef: s, branch: s, cursor: s.max(200).nullable() }),
    ['path']
  ),
  getCommitsBeforeRef: op(z.object({ path: s, ref: s, count: n.optional() }), ['path']),
  deleteBranch: op(z.object({ path: s, branch: s, force: b.optional() }), ['path']),
  pruneRemote: op(at, ['path']),

  rebaseOnto: op(z.object({ path: s, ontoBranch: s }), ['path']),
  mergeFrom: op(z.object({ path: s, branch: s }), ['path']),
  getDiffStats: op(z.object({ path: s, ref: s }), ['path']),
  getWorktreeMetadata: op(at, ['path']),
  getCommitDag: op(z.object({ path: s, limit: n, branches: z.array(s).optional() }), ['path']),
  resolveChildBranches: op(z.object({ path: s, baseBranch: s }), ['path']),
  getIgnoredFileTree: op(repo, ['repoPath']),
  // The copy dialog's lazy tree (bounded pages; `boundedReads` computers only — the
  // hub answers older ones from `getIgnoredFileTree`). `dir` names a node of the
  // index, never a path the op touches.
  openIgnoredTree: op(repo, ['repoPath']),
  listIgnoredTree: op(
    z.object({ repoPath: s, treeId: s.max(200), dir: s.max(4096), cursor: s.max(32).nullable() }),
    ['repoPath']
  ),
  matchIgnoredTree: op(
    z.object({
      repoPath: s,
      treeId: s.max(200),
      globs: z.array(s.max(1000)).max(200),
      cursor: s.max(32).nullable()
    }),
    ['repoPath']
  ),
  copyIgnoredFiles: op(
    z.object({
      repoPath: s,
      worktreePath: s,
      paths: z.array(s),
      mode: z.enum(['all', 'custom']).optional()
    }),
    ['repoPath'],
    ['paths'],
    // The worktree being set up: a root in the making (the task records it after).
    ['worktreePath']
  ),

  getResolvedCommitDag: op(
    z.object({ path: s, limit: n, branches: z.array(s).optional(), baseBranch: s }),
    ['path']
  ),
  getResolvedForkGraph: op(
    z.object({
      targetPath: s,
      repoPath: s,
      activeBranch: s,
      compareBranch: s,
      activeBranchLabel: s,
      compareBranchLabel: s
    }),
    ['targetPath', 'repoPath']
  ),
  getResolvedUpstreamGraph: op(z.object({ repoPath: s, branch: s }), ['repoPath']),
  // The panel's batched reads (`gitPanelReads` computers; the hub assembles them from
  // the single ops for older ones — see panel-reads.ts). The header: repo check →
  // branch / remote / checkout branch / status → upstream of the active branch.
  getGitSummary: op(z.object({ path: s, checkoutPath: s.optional(), statusPath: s.optional() }), [
    'path',
    'checkoutPath',
    'statusPath'
  ]),
  // The commit graph: branch → child branches → the graph of all of them.
  getBranchGraph: op(z.object({ path: s, limit: n, showBranches: b, baseBranch: s.optional() }), [
    'path'
  ]),
  getResolvedRecentCommits: op(z.object({ path: s, count: n, branchName: s }), ['path']),

  listStashes: op(repo, ['repoPath']),
  createStash: op(z.object({ repoPath: s, message: s, includeUntracked: b, keepIndex: b }), [
    'repoPath'
  ]),
  applyStash: op(z.object({ repoPath: s, index: n }), ['repoPath']),
  popStash: op(z.object({ repoPath: s, index: n }), ['repoPath']),
  dropStash: op(z.object({ repoPath: s, index: n }), ['repoPath']),
  branchFromStash: op(z.object({ repoPath: s, index: n, branchName: s }), ['repoPath']),
  getStashDiff: op(z.object({ repoPath: s, index: n }), ['repoPath']),

  hasGithubRemote: op(repo, ['repoPath']),
  removeWorktree: op(z.object({ repoPath: s, worktreePath: s, branchHint: s.optional() }), [
    'repoPath',
    'worktreePath'
  ]),

  // Internal steps of composite procedures (no procedure of their own):
  // `createPr`'s push,
  ensureBranchPushed: op(repo, ['repoPath']),
  // `createWorktree`'s steps (the procedure adds policy + phase events),
  addWorktree: op(
    z.object({ repoPath: s, targetPath: s, branch: s.optional(), sourceBranch: s.optional() }),
    ['repoPath'],
    [],
    ['targetPath']
  ),
  initSubmodules: op(z.object({ worktreePath: s }), [], [], ['worktreePath']),
  runWorktreeSetupScript: op(
    z.object({ worktreePath: s, repoPath: s, sourceBranch: s.nullable().optional() }),
    ['repoPath'],
    [],
    ['worktreePath']
  ),
  // `detectWorktrees`' git (the procedure adds the hub's worktree colors),
  listWorktrees: op(repo, ['repoPath']),
  // `mergeWithAI`'s merge (the procedure builds the agent's prompt).
  startMergeNoCommit: op(z.object({ projectPath: s, parentBranch: s, sourceBranch: s }), [
    'projectPath'
  ]),
  // Task findings' "Move to task worktree" (task findings-router, run by the hub through
  // executeGitOp; no procedure of their own): the files the agent left uncommitted in a
  // shared folder, the ones the user picked committed onto its branch so they travel
  // with it, and that commit undone in the new worktree.
  listChangedFiles: op(repo, ['repoPath']),
  commitPaths: op(
    z.object({ repoPath: s, filePaths: z.array(s).min(1).max(5000), message: s }),
    ['repoPath'],
    ['filePaths']
  ),
  uncommitLast: op(z.object({ repoPath: s, subject: s }), ['repoPath'])
} as const

/** Ops that are steps of a composite procedure, not procedures themselves. */
export const GIT_INTERNAL_OPS: ReadonlySet<string> = new Set([
  'getCommitsSincePage',
  'getWorktreeLossReport',
  'ensureBranchPushed',
  'addWorktree',
  'initSubmodules',
  'runWorktreeSetupScript',
  'listWorktrees',
  'startMergeNoCommit',
  'listChangedFiles',
  'commitPaths',
  'uncommitLast'
])

export type GitOpName = keyof typeof gitOpsContract
export type GitOpInput<K extends GitOpName> = z.infer<(typeof gitOpsContract)[K]['input']>

function fieldValues(input: Record<string, unknown>, fields: readonly string[]): string[] {
  const out: string[] = []
  for (const f of fields) {
    const v = input[f]
    if (typeof v === 'string') out.push(v)
    else if (Array.isArray(v)) for (const x of v) if (typeof x === 'string') out.push(x)
  }
  return out
}

/** The absolute paths `input` names for `op`, in contract order (the repo first). */
export function gitOpAbsolutePaths<K extends GitOpName>(op: K, input: GitOpInput<K>): string[] {
  const def = gitOpsContract[op] as GitOpDef
  return fieldValues(input as Record<string, unknown>, [...def.paths, ...def.newRoots])
}

/** The repo-relative paths `input` names for `op`. */
export function gitOpRepoRelativePaths<K extends GitOpName>(op: K, input: GitOpInput<K>): string[] {
  return fieldValues(input as Record<string, unknown>, gitOpsContract[op].repoRelative)
}

/**
 * `input` with every path field replaced: absolute ones by `absolute(p)`, repo-
 * relative ones by `repoRelative(p)`. The computer runs an op on the paths its jail
 * judged, never on the raw ones the hub sent.
 */
export function mapGitOpPaths<K extends GitOpName>(
  op: K,
  input: GitOpInput<K>,
  map: {
    absolute: (p: string) => string
    repoRelative: (p: string) => string
    /** A new root's path (default: as `absolute`). */
    newRoot?: (p: string) => string
  }
): GitOpInput<K> {
  const out: Record<string, unknown> = { ...(input as Record<string, unknown>) }
  const apply = (fields: readonly string[], fn: (p: string) => string) => {
    for (const f of fields) {
      const v = out[f]
      if (typeof v === 'string') out[f] = fn(v)
      else if (Array.isArray(v)) out[f] = v.map((x) => (typeof x === 'string' ? fn(x) : x))
    }
  }
  apply(gitOpsContract[op].paths, map.absolute)
  apply(gitOpsContract[op].repoRelative, map.repoRelative)
  apply((gitOpsContract[op] as GitOpDef).newRoots, map.newRoot ?? map.absolute)
  return out as GitOpInput<K>
}

export function isGitOpName(name: string): name is GitOpName {
  return Object.hasOwn(gitOpsContract, name)
}

/**
 * How long one op's request may take on its computer. Explicit for every op — the
 * gateway's 30 s default cut off hooks and network ops while the work kept running
 * there. Ops that run hooks (commit, merge, rebase, checkout), the network (fetch,
 * push, pull, prune) or setup scripts (worktree, submodules — 5 min each on the
 * computer) get minutes; reads get two.
 */
const LONG_GIT_OPS: ReadonlySet<string> = new Set([
  'init',
  'checkoutBranch',
  'mergeIntoParent',
  'commitFiles',
  'commitPaths',
  'continueRebase',
  'skipRebaseCommit',
  'fetch',
  'push',
  'pull',
  'pruneRemote',
  'rebaseOnto',
  'mergeFrom',
  'copyIgnoredFiles',
  'applyStash',
  'popStash',
  'branchFromStash',
  'removeWorktree',
  'ensureBranchPushed',
  'addWorktree',
  'initSubmodules',
  'runWorktreeSetupScript',
  'startMergeNoCommit'
])
export const LONG_GIT_OP_TIMEOUT_MS = 15 * 60_000
export const GIT_OP_TIMEOUT_MS = 2 * 60_000
export function gitOpTimeoutMs(op: GitOpName): number {
  return LONG_GIT_OPS.has(op) ? LONG_GIT_OP_TIMEOUT_MS : GIT_OP_TIMEOUT_MS
}
