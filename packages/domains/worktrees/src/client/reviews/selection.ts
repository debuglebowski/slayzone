/**
 * The PR picked in the review inbox, shared by every surface, keyed by the PR's
 * canonical url (`ReviewPr.url`):
 *
 * - **The selection** — the PR the Pull requests panel shows. The panel writes it on a
 *   pick (row, card, J/K); the Reviews space block reads it to mark that PR's row.
 * - **A request** — "show this PR", from outside the panel (a Reviews block row, a
 *   notification): it also selects the PR, and the panel answers it once — switches to
 *   the PR's tab, opens its section, scrolls to it — then clears it
 *   ({@link clearReviewRequest}). One-shot, so a panel mounted later doesn't flip the
 *   tab back to an old request.
 *
 * Session-only, in memory: which PR was last opened is not worth saving.
 *
 * @module worktrees/client/reviews/selection
 */
import { useSyncExternalStore } from 'react'

let selected: string | null = null
let request: string | null = null
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function emit(): void {
  for (const l of listeners) l()
}

const selectedSnapshot = (): string | null => selected
const requestSnapshot = (): string | null => request

/** The picked PR's url (null: none); re-renders when it changes. */
export function useReviewSelection(): string | null {
  return useSyncExternalStore(subscribe, selectedSnapshot, selectedSnapshot)
}

/** Pick `url` (null: none): the panel's own pick. */
export function selectReviewPr(url: string | null): void {
  if (selected === url) return
  selected = url
  emit()
}

/** The picked PR's url now (event handlers; render code uses {@link useReviewSelection}). */
export function getReviewSelection(): string | null {
  return selected
}

/** Show `url` in the Pull requests panel: pick it and ask the panel to bring it into view. */
export function requestReviewPr(url: string): void {
  if (selected === url && request === url) return
  selected = url
  request = url
  emit()
}

/** The PR a surface asked the panel to show, not yet answered (null: none). */
export function useReviewRequest(): string | null {
  return useSyncExternalStore(subscribe, requestSnapshot, requestSnapshot)
}

/** The panel answered the request (or it can't be: the PR is gone or hidden). */
export function clearReviewRequest(): void {
  if (request === null) return
  request = null
  emit()
}
