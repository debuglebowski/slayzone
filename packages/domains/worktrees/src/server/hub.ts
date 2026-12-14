/**
 * `@slayzone/worktrees/hub`: what the HUB uses of this domain — the router, the
 * routing to computers, and the hub-owned pieces (colors, policy, events). Nothing
 * here runs git or `gh` or reads a checkout (asserted by lint:server-boundary: the
 * hub bundle must not reach exec-async). The `./server` barrel keeps the local
 * implementations for hosts and tests that run git themselves.
 */
export { worktreesRouter, type WorktreesRouter, type WorktreesMounts } from './worktrees-router'
export {
  setWorktreesRouterDeps,
  getWorktreesRouterDeps,
  type WorktreesRouterDeps,
  type WorktreesComputerTarget
} from './worktrees-router-deps'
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
  setGhExecutor,
  setGhAccountRoute,
  type GhExecutor,
  type GhAccountRoute,
  type GhAccountComputer
} from './gh-cli'
// What the hub knows of each computer's gh sign-in (background reads skip a signed-out one).
export { runGhChecked, clearGhHealth } from './gh-health'
// The review inbox (account-level: my PRs across GitHub, repos, task links).
export { reviewsRouter, type ReviewsRouter, type ReviewsMounts } from './reviews-router'
export {
  setReviewProjectOriginReader,
  clearReviewRepoCache,
  type ProjectOriginReader,
  type ReviewProjectRepo,
  type ReviewTaskLink
} from './review-links'
export { clearReviewPrsCache } from './review-prs-gh'
export { setAiCommandRunner, type AiCommandRunner } from './merge-ai'
export { hubWorktreeExecAdapters, defaultWorktreePolicyAdapters } from './hub-task-adapters'
export { __resetForTests as resetWorktreeColorsForTest } from './color-registry'
export { detectChildRepos, invalidateProjectReposCache } from './list-project-repos'
export { getGitWatcher, closeGitWatcher } from './git-watcher'
export { worktreesEvents, type WorktreesEventMap } from './events'
export {
  createCompletionLinksAdapter,
  type CompletionLinksDeps
} from './completion-links'
export {
  startPrMergeDoneWatcher,
  setActivePrMergeDoneWatcher,
  type PrMergeDoneHubDeps,
  type PrMergeDoneWatcher
} from './pr-merge-done-watcher'
