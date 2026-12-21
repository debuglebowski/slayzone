import { useQuery } from '@slayzone/transport/client/pane-queries'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  NEEDS_YOU_RULES_SETTING,
  parseNeedsYouRules,
  usesOrchestrated,
  type NeedsYouRules,
  type NeedsYouRulesInput
} from '@slayzone/task-contracts'
import { toast, useStableCallback } from '@slayzone/ui'
import { useTRPC } from '../trpc'
import { useBoardReports } from '../views/useBoardReports'

function useRulesQuery() {
  const trpc = useTRPC()
  return trpc.settings.get.queryOptions({ key: NEEDS_YOU_RULES_SETTING })
}

/** The saved Needs you rules (Settings › Needs you; unset: the default ones). */
export function useNeedsYouRulesSetting(): {
  rules: NeedsYouRules
  /** The stored value has loaded (or failed to: the default rules then stand). */
  loaded: boolean
  save: (rules: NeedsYouRules) => void
  /**
   * A change made from the newest saved rules, not this render's (two quick changes both
   * land). Made before the stored value has loaded, it waits for it: made from the
   * default rules instead, it would save them over the user's.
   */
  update: (edit: (current: NeedsYouRules) => NeedsYouRules) => void
} {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const options = useRulesQuery()
  const { data, isPending } = useQuery(options)
  const { mutateAsync } = useMutation(trpc.settings.set.mutationOptions())
  const save = useStableCallback((rules: NeedsYouRules) => {
    const value = JSON.stringify(rules)
    queryClient.setQueryData(options.queryKey, value)
    mutateAsync({ key: NEEDS_YOU_RULES_SETTING, value }).catch(() => {
      toast.error("Couldn't save the Needs you rules")
      void queryClient.invalidateQueries({ queryKey: options.queryKey })
    })
  })
  const update = useStableCallback((edit: (current: NeedsYouRules) => NeedsYouRules) => {
    const apply = (): void =>
      save(edit(parseNeedsYouRules(queryClient.getQueryData(options.queryKey))))
    if (queryClient.getQueryState(options.queryKey)?.status === 'success') return apply()
    // Changes made while it loads land in the order made: each waits on the same fetch.
    queryClient
      .fetchQuery(options)
      .then(apply)
      .catch(() => toast.error("Couldn't save the Needs you rules"))
  })
  return { rules: parseNeedsYouRules(data), loaded: !isPending, save, update }
}

const NONE_ORCHESTRATED = (): boolean => false

/**
 * What every surface needs besides its own board to tell who is in Needs you
 * (`taskNeedsYouScope`): the user's rules and, only while they ask about it, which tasks
 * another task orchestrates (`controls.list` from every hub).
 */
export function useNeedsYouRules(): NeedsYouRulesInput {
  const { rules } = useNeedsYouRulesSetting()
  const wantsControls = usesOrchestrated(rules)
  const { controls } = useBoardReports({ digest: false, controls: wantsControls })
  const orchestrated = new Set(controls.map((c) => c.taskId))
  return {
    rules,
    isOrchestrated: wantsControls ? (taskId) => orchestrated.has(taskId) : NONE_ORCHESTRATED
  }
}
