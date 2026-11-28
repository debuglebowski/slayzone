import { useQuery } from '@tanstack/react-query'
import { hubHasFeature } from '@slayzone/transport/client'
import { useTRPCClient } from '../trpc'

/**
 * Whether the hub has task panel layouts (`task-layout`): `task.onLayoutChanged`
 * exists there. An older hub lacks the procedure, so its subscription stays off.
 */
export function useHubHasTaskLayout(): boolean {
  const client = useTRPCClient()
  const { data } = useQuery({
    queryKey: ['hub-feature', 'task-layout'],
    queryFn: () =>
      hubHasFeature(client as unknown as Parameters<typeof hubHasFeature>[0], 'task-layout'),
    staleTime: Infinity
  })
  return data === true
}
