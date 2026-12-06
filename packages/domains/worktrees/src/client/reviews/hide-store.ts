/**
 * "Hide until it changes" for the review inbox: PR url → its `updatedAt` when hidden.
 * A PR stays hidden while GitHub reports that same `updatedAt`; any change to it (a
 * push, a review, a comment) brings it back.
 *
 * Kept per device in localStorage (like the hub-issue banners' choices): it is the
 * user's view of GitHub, not hub data, and must not depend on a hub being reachable.
 * Storage failures degrade to in-memory for the session.
 *
 * @module worktrees/client/reviews/hide-store
 */
import { useSyncExternalStore } from 'react'
import {
  isReviewPrHidden,
  pruneReviewHidden,
  type ReviewHidden,
  type ReviewPr
} from '../../shared/review-prs'

export const REVIEW_HIDDEN_STORAGE_KEY = 'slayzone:review-hidden'

function load(): ReviewHidden {
  try {
    const raw = globalThis.localStorage?.getItem(REVIEW_HIDDEN_STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : {}
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(
      Object.entries(parsed).filter((e): e is [string, string] => typeof e[1] === 'string')
    )
  } catch {
    return {}
  }
}

let hidden: ReviewHidden = load()
const listeners = new Set<() => void>()

function set(next: ReviewHidden): void {
  hidden = next
  try {
    globalThis.localStorage?.setItem(REVIEW_HIDDEN_STORAGE_KEY, JSON.stringify(next))
  } catch {
    /* storage unavailable: in-memory for this session */
  }
  for (const l of listeners) l()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const snapshot = (): ReviewHidden => hidden

/** The hide entries (url → updatedAt at hide time); re-renders when they change. */
export function useReviewHidden(): ReviewHidden {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

/** Hide `pr` until its `updatedAt` moves. */
export function hideReviewPr(pr: Pick<ReviewPr, 'url' | 'updatedAt'>): void {
  if (hidden[pr.url] === pr.updatedAt) return
  // Re-inserted last: the newest entries survive the cap.
  const { [pr.url]: _old, ...rest } = hidden
  set({ ...rest, [pr.url]: pr.updatedAt })
}

/** Show a hidden PR again now. */
export function unhideReviewPr(url: string): void {
  if (!(url in hidden)) return
  const { [url]: _gone, ...rest } = hidden
  set(rest)
}

/** Whether `pr` is hidden now (event handlers; render code uses {@link useReviewHidden}). */
export function isReviewPrHiddenNow(pr: Pick<ReviewPr, 'url' | 'updatedAt'>): boolean {
  return isReviewPrHidden(hidden, pr)
}

/** Drop entries whose PR changed since (it shows again): called with each fresh list. */
export function pruneReviewHiddenFor(prs: readonly Pick<ReviewPr, 'url' | 'updatedAt'>[]): void {
  const next = pruneReviewHidden(hidden, prs)
  if (next) set(next)
}

/** Test seam: replace the entries (and storage). */
export function __setReviewHiddenForTest(next: ReviewHidden): void {
  set(next)
}
