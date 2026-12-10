import {
  BackgroundWorkMarker,
  TerminalProgressDot,
  type TerminalProgressDotProps
} from '@slayzone/ui'
import {
  backgroundMarkerLabel,
  backgroundMarkerOf,
  type TerminalState
} from '@slayzone/terminal-contracts'
import {
  useSessionBackgroundWork,
  useSessionState,
  useSessionStateRaw
} from './useTerminalStateStore'

/** Per-session terminal state. Backed by the reactive store (single source of
 *  truth); name/signature kept so existing callers are unchanged. */
export function useTerminalState(sessionId: string): TerminalState {
  return useSessionState(sessionId)
}

// The dots read the RAW state: a session the store doesn't know is "no session",
// not "starting" — the starting spinner must only mean an agent really is starting.
export function PtyStateDot({ sessionId }: { sessionId: string }): React.JSX.Element | null {
  const state = useSessionStateRaw(sessionId)
  return <TerminalProgressDot state={state} alwaysShow />
}

export interface PtyProgressDotProps extends Omit<TerminalProgressDotProps, 'state'> {
  sessionId: string
}

export function PtyProgressDot({
  sessionId,
  ...rest
}: PtyProgressDotProps): React.JSX.Element | null {
  const state = useSessionStateRaw(sessionId)
  return <TerminalProgressDot state={state} {...rest} />
}

/**
 * The row's background marker for a session (the task's main one, `${taskId}:${taskId}`):
 * a spinner + the count of subagents, Monitors and background jobs running beside the
 * main agent (dev servers not counted), the breakdown as its tooltip. Nothing when
 * there is nothing to count.
 */
export function SessionBackgroundMarker({
  sessionId,
  tooltipSide,
  className
}: {
  sessionId: string
  tooltipSide?: 'top' | 'right' | 'bottom' | 'left'
  className?: string
}): React.JSX.Element | null {
  const marker = backgroundMarkerOf(useSessionBackgroundWork(sessionId))
  if (!marker) return null
  return (
    <BackgroundWorkMarker
      count={marker.count}
      label={backgroundMarkerLabel(marker)}
      tooltipSide={tooltipSide}
      className={className}
    />
  )
}
