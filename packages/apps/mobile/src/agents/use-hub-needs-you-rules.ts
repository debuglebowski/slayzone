/**
 * Which of one hub's tasks can need the user: their Needs you rules there (the per-user
 * setting `needs_you_rules`; unset or unreadable: the default ones, `parseNeedsYouRules`)
 * and — only while the rules ask about it — who orchestrates whom there
 * (`controls.list`). `hub-agents.ts` judges the hub's tasks by them (`feedNeedsYouContext`),
 * as the hub does for its own pushes. Desktop's twin: `@slayzone/task`'s
 * `useNeedsYouRules`. The rules are edited on desktop; the phone only reads them.
 *
 * Followed live: a written setting (`notify.onSettingsChanged`) re-reads the rules, any
 * task change (`notify.onTasksChanged`: a controller set, a controlling task gone) the
 * controls. Until the rules load (or on a hub that can't answer), the default rules
 * stand. Must sit inside that hub's `HubScope`.
 */
import {
  NEEDS_YOU_RULES_SETTING,
  type NeedsYouRulesInput,
  parseNeedsYouRules,
  usesOrchestrated
} from '@slayzone/task-contracts'
import { useSubscription } from '@slayzone/transport/client'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useTRPC } from '../trpc'

const RULES_INPUT = { key: NEEDS_YOU_RULES_SETTING }
const NONE_ORCHESTRATED = (): boolean => false

export function useHubNeedsYouRules(): NeedsYouRulesInput {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const stored = useQuery(trpc.settings.get.queryOptions(RULES_INPUT))
  const rules = useMemo(() => parseNeedsYouRules(stored.data), [stored.data])
  const wantsControls = usesOrchestrated(rules)
  const controls = useQuery(trpc.controls.list.queryOptions(undefined, { enabled: wantsControls }))

  useSubscription(
    trpc.notify.onSettingsChanged.subscriptionOptions(undefined, {
      onData: (event) => {
        // `keys`: the settings written (null: any).
        if (event.keys && !event.keys.includes(NEEDS_YOU_RULES_SETTING)) return
        void queryClient.invalidateQueries(trpc.settings.get.queryFilter(RULES_INPUT))
      }
    })
  )
  useSubscription(
    trpc.notify.onTasksChanged.subscriptionOptions(undefined, {
      enabled: wantsControls,
      onData: () => void queryClient.invalidateQueries(trpc.controls.list.queryFilter())
    })
  )

  const list = wantsControls ? controls.data : undefined
  return useMemo<NeedsYouRulesInput>(() => {
    if (!list) return { rules, isOrchestrated: NONE_ORCHESTRATED }
    const orchestrated = new Set(list.map((c) => c.taskId))
    return { rules, isOrchestrated: (taskId) => orchestrated.has(taskId) }
  }, [rules, list])
}
