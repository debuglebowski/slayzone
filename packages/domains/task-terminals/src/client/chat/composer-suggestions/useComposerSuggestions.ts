import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@slayzone/transport/client/pane-queries'
import { useQueryClient } from '@tanstack/react-query'
import { hubAllows, primedQuery, useSubscription } from '@slayzone/transport/client'
import {
  COMPOSER_SUGGESTIONS_SETTING,
  type ComposerSuggestion,
  parseComposerSuggestions
} from '@slayzone/terminal-contracts'
import { useTRPC, useTRPCClient } from '../../trpc'

const EVENTS_PATH = 'notify.onSettingsChanged'

/**
 * The suggestion badges configured for this task's chats: its project's own list,
 * else the hub's (`settings.effective` resolves it on the hub). Re-read when the
 * setting is written anywhere — this window's Settings, another window, the phone.
 * A hub that does not know the key (older than the feature) answers an error:
 * no badges.
 */
export function useComposerSuggestions(taskId: string): readonly ComposerSuggestion[] {
  const trpc = useTRPC()
  const trpcClient = useTRPCClient()
  const queryClient = useQueryClient()
  const input = { key: COMPOSER_SUGGESTIONS_SETTING, taskId }
  // The first read: the page open's answer when one is under way (task/client/taskPage.ts).
  const { data } = useQuery(
    primedQuery(
      trpcClient,
      'settings.effective',
      input,
      trpc.settings.effective.queryOptions(input, { retry: false })
    )
  )

  // A web session may not subscribe — the hub refuses it — so ask first.
  const [eventsAllowed, setEventsAllowed] = useState(false)
  useEffect(() => {
    let disposed = false
    void hubAllows(trpcClient, EVENTS_PATH).then((allowed) => {
      if (!disposed) setEventsAllowed(allowed)
    })
    return () => {
      disposed = true
    }
  }, [trpcClient])
  useSubscription(
    trpc.notify.onSettingsChanged.subscriptionOptions(undefined, {
      enabled: eventsAllowed,
      onData: (event) => {
        // `keys: null` = any setting may have changed.
        if (event.keys && !event.keys.includes(COMPOSER_SUGGESTIONS_SETTING)) return
        void queryClient.invalidateQueries(
          trpc.settings.effective.queryFilter({ key: COMPOSER_SUGGESTIONS_SETTING, taskId })
        )
      }
    })
  )

  const value = data?.value ?? null
  return useMemo(() => parseComposerSuggestions(value), [value])
}
