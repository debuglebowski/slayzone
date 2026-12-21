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

/** Whether the default hub keeps Back to Todo entries (`back-to-todo`, the same release). */
export function hubKeepsSlayModeBackToTodo(): Promise<boolean> {
  return hubHasFeature(getClientForHub(null), 'back-to-todo')
}

/** Whether the default hub keeps triage entries: tasks in triage sorted from the queue. */
export function hubKeepsSlayModeTriage(): Promise<boolean> {
  return hubHasFeature(getClientForHub(null), 'slay-mode-history-triage')
}
