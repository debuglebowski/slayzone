import { useQuery } from '@slayzone/transport/client/pane-queries'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  parseSlayModeSettings,
  SLAY_MODE_SETTING_KEY,
  toggleLeftOut,
  type SlayModeSettings
} from '@slayzone/tabs-state'
import { toast, useStableCallback } from '@slayzone/ui'
import { useTRPC } from '../trpc'

export type SlayModeSettingsPatch =
  | Partial<SlayModeSettings>
  | ((current: SlayModeSettings) => Partial<SlayModeSettings>)

function useSettingsQuery() {
  const trpc = useTRPC()
  return trpc.settings.get.queryOptions({ key: SLAY_MODE_SETTING_KEY })
}

/**
 * Saves a patch to Slay Mode's settings: shown at once, saved behind it. The setting is
 * one value that every change rewrites whole, so a change made before the stored value
 * has loaded (Slay Mode reopens on launch; a key pressed at once) waits for it: merged
 * into the defaults instead, it would save them over everything stored.
 */
function useUpdateSlayModeSettings(): (patch: SlayModeSettingsPatch) => void {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const options = useSettingsQuery()
  const { mutateAsync: save } = useMutation(trpc.settings.set.mutationOptions())
  const apply = (patch: SlayModeSettingsPatch): void => {
    // From the newest value, not this render's: two quick changes both land.
    const current = parseSlayModeSettings(queryClient.getQueryData(options.queryKey))
    const value = JSON.stringify({
      ...current,
      ...(typeof patch === 'function' ? patch(current) : patch)
    })
    queryClient.setQueryData(options.queryKey, value)
    save({ key: SLAY_MODE_SETTING_KEY, value }).catch(() => {
      toast.error("Couldn't save the Slay Mode setting")
      void queryClient.invalidateQueries({ queryKey: options.queryKey })
    })
  }
  return useStableCallback((patch: SlayModeSettingsPatch) => {
    if (queryClient.getQueryState(options.queryKey)?.status === 'success') return apply(patch)
    // Changes made while it loads land in the order made: each waits on the same fetch.
    queryClient
      .fetchQuery(options)
      .then(() => apply(patch))
      .catch(() => toast.error("Couldn't save the Slay Mode setting"))
  })
}

/**
 * Slay Mode's settings (Settings › Slay Mode, and its header's choices): one per-user
 * setting, JSON. A change shows at once and is saved behind it.
 */
export function useSlayModeSettings(): {
  settings: SlayModeSettings
  /**
   * The stored value has loaded (or failed to: the defaults then stand). Until then
   * `settings` are the defaults (the spotlight off, the default layout), not the user's.
   */
  loaded: boolean
  /** A patch, or one made from the newest settings (a nested value to merge into). */
  update: (patch: SlayModeSettingsPatch) => void
} {
  const { data, isPending } = useQuery(useSettingsQuery())
  const settings = parseSlayModeSettings(data)
  return { settings, loaded: !isPending, update: useUpdateSlayModeSettings() }
}

/**
 * Whether `taskId` is left out of Slay Mode (`leftOutTaskIds`), and leaving it out or
 * bringing it back. Re-renders only when that changes.
 */
export function useSlayModeLeftOut(taskId: string): {
  leftOut: boolean
  /** Leave it out (true), bring it back (false); absent: the other way from now. */
  setLeftOut: (leave?: boolean) => void
} {
  const { data: leftOut = false } = useQuery({
    ...useSettingsQuery(),
    select: (raw) => parseSlayModeSettings(raw).leftOutTaskIds.includes(taskId)
  })
  const update = useUpdateSlayModeSettings()
  const setLeftOut = useStableCallback((leave?: boolean) =>
    update((s) => ({ leftOutTaskIds: toggleLeftOut(s.leftOutTaskIds, taskId, leave) }))
  )
  return { leftOut, setLeftOut }
}
