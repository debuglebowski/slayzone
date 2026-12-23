import { useQueryClient } from '@tanstack/react-query'
import { HubScope, useFederationOrNull, useSubscription } from '@slayzone/transport/client'
import { useTRPC } from './trpc'

/**
 * Keeps every shown list of computers current (a task's Computer menu and field, the
 * Change computer dialog, project settings): read again when a computer connects, drops
 * or becomes unusable. Without it a list read while a computer was away kept saying
 * "Offline" after it came back, and the other way round.
 *
 * Mounted once per window, for EVERY hub it is signed in to: one read per hub and
 * change, however many tasks show the list, and none while nothing shows it.
 */
export function ComputerListFresh(): React.JSX.Element {
  const fed = useFederationOrNull()
  // No federation (a task's own window): the ambient client is the only hub.
  if (!fed) return <HubComputerListFresh />
  return (
    <>
      {fed.hubs.map((hub) => (
        <HubScope key={hub.id} hubId={hub.id}>
          <HubComputerListFresh />
        </HubScope>
      ))}
    </>
  )
}

/** One hub's; renders nothing. Runs inside that hub's HubScope. */
function HubComputerListFresh(): null {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const refetch = (): void => {
    void queryClient.invalidateQueries(trpc.computers.list.queryFilter())
  }
  useSubscription(
    trpc.computers.onStatusChange.subscriptionOptions(undefined, {
      // It sends no snapshot: a change from before it (re)started was missed.
      onStarted: refetch,
      onData: refetch
    })
  )
  return null
}
