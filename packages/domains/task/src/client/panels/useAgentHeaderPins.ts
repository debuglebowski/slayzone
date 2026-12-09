import { useTabStore } from '@slayzone/tabs-state'
import type { AgentHeaderPins } from '@slayzone/task-terminals'

/** The agent ⋯ items pinned to the header: one list for every agent panel. */
export function useAgentHeaderPins(): AgentHeaderPins {
  const pins = useTabStore((s) => s.agentHeaderPins)
  const toggle = useTabStore((s) => s.toggleAgentHeaderPin)
  const move = useTabStore((s) => s.moveAgentHeaderPin)
  return { pins, toggle, move }
}
