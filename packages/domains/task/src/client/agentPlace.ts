import { createPlaceStore, usePlace, TASK_TAB_PLACE, type Place, type PlaceState } from './places'

/**
 * Where a task's main agent shows in this window (docs/plans/spaces-and-views.md,
 * phase 4). Besides its task tab, a task's agent can show in a view: the Orchestrator
 * panel, the chat beside an Inbox question, a Portal panel's page. A session has one
 * live terminal or chat here, so only one place mounts it; the others say where it is,
 * with "Show here". A place coming on screen claims it (./places).
 */
export type AgentPlace = Place

export { TASK_TAB_PLACE }

const agents = createPlaceStore()

/** The place holding `taskId`'s agent: null while no place is mounted. */
export const agentHolderOf = (taskId: string): AgentPlace | null => agents.holderOf(taskId)
export const registerAgentPlace = (taskId: string, place: AgentPlace): void =>
  agents.register(taskId, place)
export const unregisterAgentPlace = (taskId: string, placeId: string): void =>
  agents.unregister(taskId, placeId)
/** `placeId` takes the agent (it must be registered). */
export const claimAgent = (taskId: string, placeId: string): void => agents.claim(taskId, placeId)

/** This place's view of `taskId`'s agent; on screen it takes the agent (./places). */
export function useAgentPlace(
  taskId: string | null,
  place: AgentPlace,
  onScreen: boolean
): PlaceState {
  return usePlace(agents, taskId, place, onScreen)
}
