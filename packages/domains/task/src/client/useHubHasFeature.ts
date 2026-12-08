/**
 * Whether the scoped hub has a feature (`hub.describe` → `features`); undefined until it
 * answers. Lives in `@slayzone/transport/client` so every domain can gate on it; this
 * module keeps the task domain's import path.
 */
export { useHubHasFeature } from '@slayzone/transport/client'
