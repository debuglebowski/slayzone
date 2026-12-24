import { useQuery } from '@tanstack/react-query'
import type { ProviderUsage } from '@slayzone/terminal-contracts'
import { useTRPC } from '../trpc'

const NONE: readonly ProviderUsage[] = []

/**
 * The ambient hub's provider usage (its server caches it). Empty while loading, and on
 * a hub that cannot read any: only the desktop app's own hub can.
 */
export function useProviderUsage(enabled: boolean): readonly ProviderUsage[] {
  const trpc = useTRPC()
  const query = useQuery(trpc.app.usage.fetch.queryOptions({}, { enabled, retry: false }))
  return query.data ?? NONE
}
