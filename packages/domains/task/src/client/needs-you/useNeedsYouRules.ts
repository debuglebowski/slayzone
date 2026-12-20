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
  return { rules: parseNeedsYouRules(data), loaded: !isPending, save }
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
