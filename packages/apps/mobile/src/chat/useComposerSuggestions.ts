/**
 * The composer suggestions configured for a task's chats (desktop's
 * `useComposerSuggestions`): the project's own list, else the hub's — resolved by
 * the hub (`settings.effective`), followed live when either changes. None on a hub
 * too old to resolve it.
 */
import {
  COMPOSER_SUGGESTIONS_SETTING,
  parseComposerSuggestions,
  type ComposerSuggestion
} from '@slayzone/terminal-contracts'
import { useSubscription } from '@slayzone/transport/client'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useTRPC } from '../trpc'

export function useComposerSuggestions(taskId: string): ComposerSuggestion[] {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const key = COMPOSER_SUGGESTIONS_SETTING
  const effective = useQuery(
    trpc.settings.effective.queryOptions({ key, taskId }, { retry: false })
  )
  useSubscription(
    trpc.notify.onSettingsChanged.subscriptionOptions(undefined, {
      onData: (event) => {
        if (event.keys && !event.keys.includes(key)) return
        void queryClient.invalidateQueries(trpc.settings.effective.queryFilter({ key, taskId }))
      }
    })
  )
  const value = effective.data?.value
  return useMemo(() => parseComposerSuggestions(value), [value])
}
