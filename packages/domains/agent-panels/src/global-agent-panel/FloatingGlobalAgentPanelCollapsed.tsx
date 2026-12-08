import type { ReactNode } from 'react'
import type { TerminalState } from '@slayzone/terminal-contracts'
import { Maximize2, RotateCcw, X } from 'lucide-react'
import { FloatingPanelIconButton } from './FloatingPanelIconButton'

/** How the collapsed widgets show an agent state: dot colour, pulse, words. */
export interface FloatingStatusLook {
  dotClass: string
  pulses: boolean
  caption: string
}

// `background` shares the working hue but does not pulse: subagents are busy,
// nothing is asked of the person, so it must not read as needing attention.
const LOOK_BY_STATE: Record<TerminalState, FloatingStatusLook> = {
  starting: { dotClass: 'bg-warning', pulses: true, caption: 'starting...' },
  running: { dotClass: 'bg-warning', pulses: true, caption: 'working...' },
  background: { dotClass: 'bg-warning', pulses: false, caption: 'background work' },
  idle: { dotClass: 'bg-success', pulses: false, caption: 'idle' },
  error: { dotClass: 'bg-destructive', pulses: false, caption: 'error' },
  dead: { dotClass: 'bg-muted-foreground', pulses: false, caption: 'session ended' },
  hibernated: { dotClass: 'bg-agent', pulses: false, caption: 'paused' }
}

/** Unknown states read as an ended session. */
export function floatingStatusLook(state: TerminalState): FloatingStatusLook {
  return Object.hasOwn(LOOK_BY_STATE, state) ? LOOK_BY_STATE[state] : LOOK_BY_STATE.dead
}

/** The round status dot both collapsed widgets show. */
export function FloatingStatusDot({
  state,
  className = ''
}: {
  state: TerminalState
  className?: string
}): ReactNode {
  const look = floatingStatusLook(state)
  return (
    <span
      aria-hidden
      className={`shrink-0 rounded-full ${look.dotClass} ${look.pulses ? 'animate-pulse' : ''} ${className}`}
    />
  )
}

export function FloatingGlobalAgentPanelCollapsed({
  state,
  onExpand,
  onResetSize,
  onClose,
  showClose,
  showReset
}: {
  state: TerminalState
  onExpand: () => void
  onResetSize: () => void
  onClose: () => void
  showClose: boolean
  showReset: boolean
}): ReactNode {
  const { caption } = floatingStatusLook(state)
  return (
    <div className="flex h-screen w-screen select-none flex-col overflow-hidden rounded-lg border border-border bg-surface-1 text-foreground transition-colors hover:bg-surface-2">
      <header className="flex h-7 shrink-0 items-center gap-2 pl-2.5 pr-1.5 [-webkit-app-region:drag]">
        <FloatingStatusDot state={state} className="size-2" />
        <span className="truncate text-xs font-medium">Global Agent</span>
        <div className="ml-auto flex items-center gap-0.5 [-webkit-app-region:no-drag]">
          {showReset ? (
            <FloatingPanelIconButton
              label="Reset size and position"
              hint="Reset size & position"
              onPress={onResetSize}
            >
              <RotateCcw className="size-3" />
            </FloatingPanelIconButton>
          ) : null}
          <FloatingPanelIconButton label="Expand" hint="Expand" onPress={onExpand}>
            <Maximize2 className="size-3" />
          </FloatingPanelIconButton>
          {showClose ? (
            <FloatingPanelIconButton
              label="Close (reattach to sidebar)"
              hint="Close"
              onPress={onClose}
              danger
            >
              <X className="size-3" />
            </FloatingPanelIconButton>
          ) : null}
        </div>
      </header>
      <button
        type="button"
        onClick={onExpand}
        className="flex min-h-0 flex-1 items-center px-2.5 text-left font-mono text-[11px] text-muted-foreground [-webkit-app-region:no-drag]"
      >
        {caption}
      </button>
    </div>
  )
}
