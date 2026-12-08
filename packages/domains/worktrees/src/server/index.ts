// Server-side op surface for the tRPC `worktrees` router (transport layer).
// Re-exports the pure git/worktree operations the router wraps — same set the
// legacy `git:*` IPC handlers call. Main-process only (spawns git/gh, touches db).
export {
  isGitRepo,
  detectWorktrees,
  createWorktree,
  removeWorktree,
  runWorktreeSetupScript,
  runWorktreeSetupScriptSync,
  initRepo,
  getCurrentBranch,
  listBranches,
  checkoutBranch,
  createBranch,
  hasUncommittedChanges,
  mergeIntoParent,
  abortMerge,
  startMergeNoCommit,
  isMergeInProgress,
  getConflictedFiles,
  getConflictContent,
  writeResolvedFile,
  commitFiles,
  getWorkingDiff,
  stageFile,
  unstageFile,
  discardFile,
  stageAll,
  unstageAll,
  getFileDiff,
  getUntrackedFileDiff,
  getUntrackedFileDiffs,
  isRebaseInProgress,
  getRebaseProgress,
  abortRebase,
  continueRebase,
  skipRebaseCommit,
  getMergeContext,
  getRecentCommits,
  getAheadBehind,
  getAheadBehindUpstream,
  getStatusSummary,
  getRemoteUrl,
  gitFetch,
  gitPush,
  gitPull,
  getDefaultBranch,
  listBranchesDetailed,
  listRemoteBranches,
  getMergeBase,
  getCommitsSince,
  getCommitsBeforeRef,
  deleteBranch,
  pruneRemote,
  rebaseOnto,
  mergeFrom,
  getDiffStats,
  getWorktreeMetadata,
  getCommitDag,
  resolveChildBranches,
  copyIgnoredFiles,
  getIgnoredFileTree,
  initSubmodules,
  initSubmodulesSync,
  getResolvedCommitDag,
  getResolvedForkGraph,
  getResolvedUpstreamGraph,
  getResolvedRecentCommits,
  listStashes,
  createStash,
  applyStash,
  popStash,
  dropStash,
  branchFromStash,
  getStashDiff,
  hasGithubRemote,
  ensureBranchPushed
} from './git-worktree'
export {
  checkGhInstalled,
  listOpenPrs,
  getPrByUrl,
  getPrForCheckout,
  createPr,
  getPrComments,
  addPrComment,
  mergePr,
  getPrDiff,
  getGhUser,
  editPrComment,
  getPrDetail,
  getPrBehindBy,
  getPrRangeDiff,
  submitPrReview,
  setPrThreadResolved,
  replyToPrThread,
  addPrLineComment,
  updatePrBranch,
  setPrAutoMerge,
  markPrReady,
  setPrFileViewed,
  requestPrReviewers,
  addPrDraftComment,
  discardPrPendingReview,
  deletePrReviewComment,
  parseGhPrDetail,
  setGhExecutor,
  type GhExecutor
} from './gh-cli'
export { runGhLocally } from './gh-local'
export { hubWorktreeExecAdapters } from './hub-task-adapters'
export { runAiCommand, setAiCommandRunner, type AiCommandRunner } from './merge-ai'
export {
  listProjectRepos,
  detectChildRepos,
  invalidateProjectReposCache
} from './list-project-repos'
export {
  ensureColors,
  ensureColors as ensureWorktreeColors,
  getColor as getWorktreeColor,
  getProjectColors as getProjectWorktreeColors,
  __resetForTests as resetWorktreeColorsForTest
} from './color-registry'
export { getGitWatcher, closeGitWatcher } from './git-watcher'
// In-process implementations of task's injected worktree seams — passed to
// `configureTaskRuntimeAdapters` by the composition roots.
export { defaultWorktreeExecAdapters, defaultWorktreePolicyAdapters } from './task-adapters'
export type { GitDiffChangedPayload } from './git-watcher'
export { worktreesEvents, type WorktreesEventMap } from './events'
// Composite orchestrations + behavior resolvers shared with the IPC handlers.
export {
  detectWorktreesWithColors,
  createDbWorktreePolicyOps,
  resolveCopyBehavior,
  resolveSubmoduleInitBehavior,
  createWorktreeWithSetup,
  createWorktreeWithSetupWith,
  mergeWithAI,
  analyzeConflict,
  type WorktreePolicyOps
} from './composite-ops'
// `worktrees.*` tRPC router + the host seam it reads. Composed by `@slayzone/api`,
// which also wires the seam from its workspace/app registries.
export { worktreesRouter, type WorktreesRouter, type WorktreesMounts } from './worktrees-router'
export {
  setGitOpTransport,
  executeGitOp,
  deliverGitWatchEvent,
  gitWatchComputerGone,
  type GitOpTransport,
  type GitScope
} from './git-op-routing'
// aiConfig's path routing only, until §9 Phase 7c gives it a scope.
export {
  setWorktreesRouterDeps,
  getWorktreesRouterDeps,
  type WorktreesRouterDeps,
  type WorktreesComputerTarget
} from './worktrees-router-deps'
