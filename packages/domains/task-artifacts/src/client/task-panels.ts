import { lazyWithPreload } from '@slayzone/ui'
import type { TaskPanels } from '@slayzone/task/client/TaskPanels'
import { useArtifacts } from './useArtifacts'

/**
 * This feature's half of the task page's injected panels (see task's
 * panels/registry.ts). The app spreads it into what it passes to registerTaskPanels.
 * The panel stays a lazy chunk; `.preload()` warms it (useIdlePreload).
 */
export const ArtifactsPanel = lazyWithPreload(() =>
  import('./index').then((m) => ({ default: m.ArtifactsPanel }))
)

/** The chat's inline artifact card: a lazy chunk too, loaded once a turn made an artifact. */
export const ChatArtifactCard = lazyWithPreload(() =>
  import('./ChatArtifactCard').then((m) => ({ default: m.ChatArtifactCard }))
)

export const artifactsTaskPanels = {
  ArtifactsPanel,
  useArtifacts,
  ChatArtifactCard
} satisfies Pick<TaskPanels, 'ArtifactsPanel' | 'useArtifacts' | 'ChatArtifactCard'>
