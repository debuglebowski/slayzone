import { getClientForHub, hubHasFeature } from '@slayzone/transport/client'

/**
 * Whether the default hub keeps Slay Mode history (`slay-mode-history`): an older one
 * has no `history.slayMode`, so nothing calls it there (`pnpm check:api-compat`).
 */
export function hubKeepsSlayModeHistory(): Promise<boolean> {
  return hubHasFeature(getClientForHub(null), 'slay-mode-history')
}

/** Whether the default hub keeps Slay Mode's field edits and queue actions. */
export function hubKeepsSlayModeEditAndQueue(): Promise<boolean> {
  return hubHasFeature(getClientForHub(null), 'slay-mode-history-edit-and-queue')
}
