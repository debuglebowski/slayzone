import { lazyWithPreload } from '@slayzone/ui'
import type { TaskPanels } from '@slayzone/task/client/TaskPanels'
import { useProjectRepos } from './useProjectRepos'
import { useDetectedRepos } from './useDetectedRepos'

/**
 * This feature's half of the task page's injected panels (see task's
 * panels/registry.ts). The app spreads it into what it passes to registerTaskPanels.
 * The panel stays a lazy chunk; `.preload()` warms it (useIdlePreload).
 */
export const UnifiedGitPanel = lazyWithPreload(() =>
  import('../index').then((m) => ({ default: m.UnifiedGitPanel }))
)

/** The title row's PR chip: a lazy chunk too (nothing shows until the PR is read). */
export const TaskPrChip = lazyWithPreload(() =>
  import('./TaskPrChip').then((m) => ({ default: m.TaskPrChip }))
)

export const worktreesTaskPanels = {
  UnifiedGitPanel,
  TaskPrChip,
  useProjectRepos,
  useDetectedRepos
} satisfies Pick<
  TaskPanels,
  'UnifiedGitPanel' | 'TaskPrChip' | 'useProjectRepos' | 'useDetectedRepos'
>
