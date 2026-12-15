import { useQuery } from '@tanstack/react-query'
import { useTRPC } from '../trpc'

/**
 * Under a hub setting a project may override (plans/settings-by-scope.md): how many
 * of this hub's projects use their own value. Nothing when none do, or on a hub too
 * old to say.
 */
export function OverrideCount({ settingKey }: { settingKey: string }) {
  const trpc = useTRPC()
  const overrides = useQuery(
    trpc.settings.overridesOfKey.queryOptions({ key: settingKey }, { retry: false })
  )
  const n = overrides.data?.length ?? 0
  if (n === 0) return null
  return (
    <span
      className="inline-flex rounded-full border px-2 text-[11px] leading-5 text-muted-foreground"
      data-testid={`override-count-${settingKey}`}
    >
      {n} project{n === 1 ? '' : 's'} use{n === 1 ? 's' : ''} its own value
    </span>
  )
}
