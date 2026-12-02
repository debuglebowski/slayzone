import { useHubHasFeature } from '../useHubHasFeature'

/**
 * Whether the hub has task panel layouts (`task-layout`): `task.onLayoutChanged`
 * exists there. An older hub lacks the procedure, so its subscription stays off.
 */
export function useHubHasTaskLayout(): boolean {
  return useHubHasFeature('task-layout') === true
}
