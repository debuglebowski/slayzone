import { useEffect, useSyncExternalStore } from 'react'

/**
 * Which task page in this window owns the task keys (panel keys, layouts, ⌘W, the
 * palette's task commands). Unclaimed: the active tab's page, as usual. A place that
 * shows a task page over the tabs (SuperSlay) claims them while it is up: its page takes
 * the keys and the page of the tab it covers lets them be. The latest claim wins.
 */

let claims: { placeId: string }[] = []
const listeners = new Set<() => void>()

const emit = (): void => {
  for (const listener of listeners) listener()
}

/** The place whose task page owns the task keys; null: unclaimed (the active tab's). */
export function taskKeysOwner(): string | null {
  return claims.at(-1)?.placeId ?? null
}

/** `placeId` takes the task keys until the returned release. */
export function claimTaskKeys(placeId: string): () => void {
  const claim = { placeId }
  claims = [...claims, claim]
  emit()
  return () => {
    if (!claims.includes(claim)) return
    claims = claims.filter((c) => c !== claim)
    emit()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useTaskKeysOwner(): string | null {
  return useSyncExternalStore(subscribe, taskKeysOwner)
}

/** `placeId` holds the task keys while mounted (and `on`). */
export function useClaimTaskKeys(placeId: string, on = true): void {
  useEffect(() => (on ? claimTaskKeys(placeId) : undefined), [placeId, on])
}

/**
 * Whether a task page owns the task keys. `place`: the place it shows in (an embedded
 * page's); `tabKeys`: what it would own unclaimed — a tab's page its focus, an embedded
 * page nothing (its keys are its tab's, or the view's around it).
 */
export function ownsTaskKeys(
  owner: string | null,
  place: string,
  isActive: boolean,
  tabKeys: boolean
): boolean {
  return owner === null ? tabKeys : owner === place && isActive
}
