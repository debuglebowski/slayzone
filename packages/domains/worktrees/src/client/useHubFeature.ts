/**
 * The PR panel's feature gate: the shared `useHubHasFeature` (one hook, one query cache
 * key per feature), under the name worktrees' tests mock (`vi.mock('./useHubFeature')`).
 * It asks the scoped hub, the one the panel's reads and actions go to.
 */
export { useHubHasFeature as useHubFeature } from '@slayzone/transport/client'
