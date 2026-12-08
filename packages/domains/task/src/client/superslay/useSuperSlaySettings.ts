import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  parseSuperSlaySettings,
  SUPERSLAY_SETTING_KEY,
  type SuperSlaySettings
} from '@slayzone/tabs-state'
import { toast, useStableCallback } from '@slayzone/ui'
import { useTRPC } from '../trpc'

export type SuperSlaySettingsPatch =
  | Partial<SuperSlaySettings>
  | ((current: SuperSlaySettings) => Partial<SuperSlaySettings>)

/**
 * SuperSlay's settings (Settings › SuperSlay, and its header's choices): one per-user
 * setting, JSON. A change shows at once and is saved behind it.
 */
export function useSuperSlaySettings(): {
  settings: SuperSlaySettings
  /** A patch, or one made from the newest settings (a nested value to merge into). */
  update: (patch: SuperSlaySettingsPatch) => void
} {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const options = trpc.settings.get.queryOptions({ key: SUPERSLAY_SETTING_KEY })
  const { data } = useQuery(options)
  const settings = parseSuperSlaySettings(data)
  const { mutateAsync: save } = useMutation(trpc.settings.set.mutationOptions())
  const update = useStableCallback((patch: SuperSlaySettingsPatch) => {
    // From the newest value, not this render's: two quick changes both land.
    const current = parseSuperSlaySettings(queryClient.getQueryData(options.queryKey))
    const value = JSON.stringify({
      ...current,
      ...(typeof patch === 'function' ? patch(current) : patch)
    })
    queryClient.setQueryData(options.queryKey, value)
    save({ key: SUPERSLAY_SETTING_KEY, value }).catch(() => {
      toast.error("Couldn't save the SuperSlay setting")
      void queryClient.invalidateQueries({ queryKey: options.queryKey })
    })
  })
  return { settings, update }
}
