import { useEffect, useRef } from 'react'
import { useQueryClient, type QueryKey } from '@tanstack/react-query'

/**
 * A poller that stops while hidden (its tab off screen) catches up the moment it is
 * shown again: the queries of `keys` that went stale meanwhile refetch at once,
 * rather than at the next poll tick. Only on the hidden → shown edge, never on mount
 * (a mounting query already fetches what is stale).
 */
export function useCatchUpOnReveal(shown: boolean, keys: readonly QueryKey[]): void {
  const queryClient = useQueryClient()
  const wasShown = useRef(shown)
  const keysJson = JSON.stringify(keys)
  useEffect(() => {
    const revealed = shown && !wasShown.current
    wasShown.current = shown
    if (!revealed) return
    for (const queryKey of JSON.parse(keysJson) as QueryKey[]) {
      void queryClient.refetchQueries({ queryKey, exact: true, stale: true, type: 'active' })
    }
  }, [shown, keysJson, queryClient])
}
