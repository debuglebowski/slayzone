import { useLayoutEffect, useSyncExternalStore } from 'react'

/**
 * Where a task's main agent shows in this window (docs/plans/spaces-and-views.md,
 * phase 4). Besides its task tab, a task's agent can show in a view: the Orchestrator
 * panel, the chat beside an Inbox question. A session has one live terminal or chat
 * here, so only one place mounts it; the others say where it is, with "Show here".
 *
 * Each mounted place registers with the lowest priority, so a place that mounts out of
 * sight never takes the agent from one that has it. A place coming on screen claims it
 * (top priority). The top place holds the agent; when it unmounts, the next one does.
 */
export interface AgentPlace {
  /** Unique per place in this window. */
  id: string
  /** Where it is, for the others: "Shown in <label>". */
  label: string
}

/** The task's own tab. */
export const TASK_TAB_PLACE: AgentPlace = { id: 'tab', label: 'its task tab' }

/** Mounted places per task, lowest priority first: the last one holds the agent. */
const places = new Map<string, AgentPlace[]>()
const listeners = new Set<() => void>()

function emit(): void {
  for (const l of listeners) l()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The place holding `taskId`'s agent: null while no place is mounted. */
export function agentHolderOf(taskId: string): AgentPlace | null {
  const list = places.get(taskId)
  return list?.[list.length - 1] ?? null
}

export function registerAgentPlace(taskId: string, place: AgentPlace): void {
  const list = places.get(taskId) ?? []
  if (list.some((p) => p.id === place.id)) return
  places.set(taskId, [{ ...place }, ...list])
  // Only a first place changes who holds it.
  if (list.length === 0) emit()
}

export function unregisterAgentPlace(taskId: string, placeId: string): void {
  const list = places.get(taskId)
  if (!list) return
  const held = list[list.length - 1]?.id === placeId
  const next = list.filter((p) => p.id !== placeId)
  if (next.length) places.set(taskId, next)
  else places.delete(taskId)
  if (held) emit()
}

/** `placeId` takes the agent (it must be registered). */
export function claimAgent(taskId: string, placeId: string): void {
  const list = places.get(taskId)
  const place = list?.find((p) => p.id === placeId)
  if (!list || !place || list[list.length - 1] === place) return
  places.set(taskId, [...list.filter((p) => p !== place), place])
  emit()
}

/**
 * This place's view of `taskId`'s agent: `holds` (mount it here), else `elsewhere` (the
 * place that holds it). Before any place has registered, the task tab holds it (its page
 * mounts the agent at once, as it always has) and any other place shows nothing yet: two
 * places mounting together must never both mount the session. On screen, a place takes
 * the agent itself — in a layout effect, so the old place lets go in the same commit.
 */
export function useAgentPlace(
  taskId: string | null,
  place: AgentPlace,
  onScreen: boolean
): { holds: boolean; elsewhere: AgentPlace | null; take: () => void } {
  const holder = useSyncExternalStore(subscribe, () => (taskId ? agentHolderOf(taskId) : null))
  const { id, label } = place
  useLayoutEffect(() => {
    if (!taskId) return
    registerAgentPlace(taskId, { id, label })
    return () => unregisterAgentPlace(taskId, id)
  }, [taskId, id, label])
  useLayoutEffect(() => {
    if (taskId && onScreen) claimAgent(taskId, id)
  }, [taskId, id, onScreen])
  return {
    holds: holder ? holder.id === id : id === TASK_TAB_PLACE.id,
    elsewhere: holder && holder.id !== id ? holder : null,
    take: () => {
      if (taskId) claimAgent(taskId, id)
    }
  }
}
