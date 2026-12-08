import type { ReactNode } from 'react'
import type { TerminalState } from '@slayzone/terminal-contracts'
import { SquareTerminal } from 'lucide-react'
import { FloatingStatusDot } from './FloatingGlobalAgentPanelCollapsed'

/** Collapsed, icon style: the whole window is one button that expands the panel. */
export function FloatingGlobalAgentPanelCollapsedIcon({
  state,
  onExpand
}: {
  state: TerminalState
  onExpand: () => void
}): ReactNode {
  return (
    <button
      type="button"
      onClick={onExpand}
      aria-label="Expand global agent"
      className="relative flex h-screen w-screen items-center justify-center overflow-hidden rounded-lg border border-border bg-surface-1 text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground"
    >
      <SquareTerminal className="size-6" />
      <FloatingStatusDot state={state} className="absolute right-1.5 top-1.5 size-2" />
    </button>
  )
}
