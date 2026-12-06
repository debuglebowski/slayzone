/**
 * The PR picked in the review inbox, shared by every surface: the Reviews space block
 * (and anything else that opens the inbox at one PR) writes it, the Pull requests view
 * panel reads it to show that PR. Keyed by the PR's canonical url (`ReviewPr.url`).
 *
 * Session-only, in memory: which PR was last opened is not worth saving.
 *
 * @module worktrees/client/reviews/selection
 */
import { useSyncExternalStore } from 'react'

let selected: string | null = null
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const snapshot = (): string | null => selected

/** The picked PR's url (null: none); re-renders when it changes. */
export function useReviewSelection(): string | null {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

/** Pick `url` (null: none). */
export function selectReviewPr(url: string | null): void {
  if (selected === url) return
  selected = url
  for (const l of listeners) l()
}

/** The picked PR's url now (event handlers; render code uses {@link useReviewSelection}). */
export function getReviewSelection(): string | null {
  return selected
}
