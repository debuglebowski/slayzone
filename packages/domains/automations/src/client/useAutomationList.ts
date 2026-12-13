import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSubscription } from '@slayzone/transport/client'
import { useTRPC } from './trpc'

export function useAutomationList(projectId: string, enabled = true) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const active = enabled && Boolean(projectId)
  useSubscription(
    trpc.automations.onChanged.subscriptionOptions(undefined, {
      enabled: active,
      onData: () =>
        void queryClient.invalidateQueries(trpc.automations.getByProject.queryFilter({ projectId }))
    })
  )
  return useQuery(
    trpc.automations.getByProject.queryOptions({ projectId }, { enabled: active, retry: false })
  )
}
