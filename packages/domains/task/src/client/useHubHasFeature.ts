import { useQuery } from '@tanstack/react-query'
import { hubFeatureOrThrow } from '@slayzone/transport/client'
import type { HubFeature } from '@slayzone/trpc-server/api-version'
import { useTRPCClient } from './trpc'

/**
 * Whether the scoped hub has `feature` (`hub.describe` → `features`); undefined until it
 * answers. A client gates every procedure an older hub lacks on it, so it hides the
 * feature there instead of calling into a NOT_FOUND (`pnpm check:api-compat`).
 */
export function useHubHasFeature(feature: HubFeature): boolean | undefined {
  const client = useTRPCClient()
  return useQuery({
    queryKey: ['hub-feature', feature],
    // Rejects while the hub cannot be asked (retried): a passing outage must not stick
    // as "this hub lacks it" (staleTime Infinity).
    queryFn: () =>
      hubFeatureOrThrow(client as unknown as Parameters<typeof hubFeatureOrThrow>[0], feature),
    staleTime: Infinity,
    retry: 3,
    retryDelay: 1_000
  }).data
}
