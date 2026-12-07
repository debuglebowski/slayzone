import { useEffectEvent, useLayoutEffect, useSyncExternalStore } from 'react'

/**
 * Where something of a task shows in this window, when it can live in one place only.
 * Two kinds use it: a task's main agent (agentPlace.ts: its tab, an Orchestrator panel,
 * the chat beside an Inbox question) and a task's whole page (taskPagePlace.ts: its tab,
 * a Portal panel). Each kind is its own store; a place of one says nothing of the other.
 *
 * Each mounted place registers with the lowest priority, so a place that mounts later
 * never takes the thing from one that has it — unless a claim waits for it (`request`).
 * A claim gives a place top priority. The top place holds the thing; when it unmounts,
 * the next one does.
 */
export interface Place {
  /** Unique per place in this window. */
  id: string
  /** Where it is, for the others: "Shown in <label>". */
  label: string
}

/** The task's own tab: the default holder of everything of a task. */
export const TASK_TAB_PLACE: Place = { id: 'tab', label: 'its task tab' }

export interface PlaceStore {
  /** The place holding `taskId`'s thing: null while no place is mounted. */
  holderOf: (taskId: string) => Place | null
  register: (taskId: string, place: Place) => void
  unregister: (taskId: string, placeId: string) => void
  /** A registered place's new label (its priority stays). */
  relabel: (taskId: string, place: Place) => void
  /** `placeId` takes it (it must be registered; otherwise nothing happens). */
  claim: (taskId: string, placeId: string) => void
  /**
   * `placeId` takes it: at once when registered, else as it registers (a place about to
   * mount: a panel just pointed at the task, a tab about to open). The newest request
   * per task wins; a claim drops a waiting one.
   */
  request: (taskId: string, placeId: string) => void
  subscribe: (listener: () => void) => () => void
}

export function createPlaceStore(): PlaceStore {
  /** Mounted places per task, lowest priority first: the last one holds it. */
  const places = new Map<string, Place[]>()
  /** A claim waiting for its place to register, per task. */
  const waiting = new Map<string, string>()
  const listeners = new Set<() => void>()

  const emit = (): void => {
    for (const l of listeners) l()
  }
  const holderOf = (taskId: string): Place | null => {
    const list = places.get(taskId)
    return list?.[list.length - 1] ?? null
  }
  const claim = (taskId: string, placeId: string): void => {
    const list = places.get(taskId)
    const place = list?.find((p) => p.id === placeId)
    if (!list || !place) return
    waiting.delete(taskId)
    if (list[list.length - 1] === place) return
    places.set(taskId, [...list.filter((p) => p !== place), place])
    emit()
  }
  return {
    holderOf,
    register: (taskId, place) => {
      const list = places.get(taskId) ?? []
      if (list.some((p) => p.id === place.id)) return
      if (waiting.get(taskId) === place.id) {
        waiting.delete(taskId)
        places.set(taskId, [...list, { ...place }])
        emit()
        return
      }
      places.set(taskId, [{ ...place }, ...list])
      // Only a first place changes who holds it.
      if (list.length === 0) emit()
    },
    unregister: (taskId, placeId) => {
      const list = places.get(taskId)
      if (!list) return
      const held = list[list.length - 1]?.id === placeId
      const next = list.filter((p) => p.id !== placeId)
      if (next.length) places.set(taskId, next)
      else places.delete(taskId)
      if (held) emit()
    },
    relabel: (taskId, place) => {
      const list = places.get(taskId)
      const at = list?.findIndex((p) => p.id === place.id) ?? -1
      if (!list || at < 0 || list[at].label === place.label) return
      places.set(
        taskId,
        list.map((p, i) => (i === at ? { ...place } : p))
      )
      emit()
    },
    claim,
    request: (taskId, placeId) => {
      if (places.get(taskId)?.some((p) => p.id === placeId)) claim(taskId, placeId)
      else waiting.set(taskId, placeId)
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
}

export interface PlaceState {
  /** This place mounts it. */
  holds: boolean
  /** The place that holds it instead (null: this one, or none registered yet). */
  elsewhere: Place | null
  /** This place takes it. */
  take: () => void
}

/**
 * This place's view of `taskId`'s thing in `store`: `holds` (mount it here), else
 * `elsewhere` (the place that holds it). Before any place has registered, the task tab
 * holds it (its page mounts at once, as it always has) and any other place shows
 * nothing yet: two places mounting together must never both mount it. With `claimOnScreen`,
 * a place coming on screen takes it itself — in a layout effect, so the old place lets go
 * in the same commit.
 */
export function usePlace(
  store: PlaceStore,
  taskId: string | null,
  place: Place,
  claimOnScreen: boolean
): PlaceState {
  const holder = useSyncExternalStore(store.subscribe, () =>
    taskId ? store.holderOf(taskId) : null
  )
  const { id, label } = place
  // The label at registration; a new one is passed on below without re-registering
  // (which would lose the hold).
  const labelNow = useEffectEvent(() => label)
  useLayoutEffect(() => {
    if (!taskId) return
    store.register(taskId, { id, label: labelNow() })
    return () => store.unregister(taskId, id)
  }, [store, taskId, id])
  useLayoutEffect(() => {
    if (taskId) store.relabel(taskId, { id, label })
  }, [store, taskId, id, label])
  useLayoutEffect(() => {
    if (taskId && claimOnScreen) store.claim(taskId, id)
  }, [store, taskId, id, claimOnScreen])
  return {
    holds: holder ? holder.id === id : id === TASK_TAB_PLACE.id,
    elsewhere: holder && holder.id !== id ? holder : null,
    take: () => {
      if (taskId) store.claim(taskId, id)
    }
  }
}
