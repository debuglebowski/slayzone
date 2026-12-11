import { getClientForHub, hubHasFeature } from '@slayzone/transport/client'

/**
 * Whether the default hub keeps SuperSlay history (`superslay-history`): an older one
 * has no `history.superslay`, so nothing calls it there (`pnpm check:api-compat`).
 */
export function hubKeepsSuperSlayHistory(): Promise<boolean> {
  return hubHasFeature(getClientForHub(null), 'superslay-history')
}
