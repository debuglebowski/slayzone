import { createContext, useContext } from 'react'

/**
 * A host's own header for the agent panel under it: a compact panel (SuperSlay's Agent
 * panel, a view's Orchestrator panel) has a header row of its own above the agent.
 * Given (an element, or null until it mounts), the agent drops its tab bar while it has
 * one session and puts its header's right end there instead: the pinned items (History
 * among them by default) and ⋯. A second session brings the tab bar back. Not given (undefined, a task's tab): the tab bar always shows.
 */
export const AgentHeaderSlotContext = createContext<HTMLElement | null | undefined>(undefined)

export function useAgentHeaderSlot(): HTMLElement | null | undefined {
  return useContext(AgentHeaderSlotContext)
}
