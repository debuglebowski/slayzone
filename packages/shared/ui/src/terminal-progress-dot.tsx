import * as React from 'react'
import { Loader2, Pause } from 'lucide-react'
import { cn } from './utils'
import { getTerminalStateStyle } from './terminal-state'
import { ProgressRing } from './progress-ring'
import { Tooltip, TooltipTrigger, TooltipContent } from './tooltip'

/**
 * The task's MAIN agent at a glance: working / starting (spinners), stopped (idle,
 * error, dead), paused (pause icon), or no agent (muted dot, `alwaysShow`). Nothing
 * else: unread is the unread diamond (`UnreadMark`), subagents and background jobs
 * the background marker (`BackgroundWorkMarker`). `background` (the main agent
 * stopped, only subagents left) therefore looks stopped (idle).
 */
export interface TerminalProgressDotProps {
  state: string | undefined
  progress?: number | null
  isDone?: boolean
  /** Render muted fallback dot when no state. Default: false (renders nothing). */
  alwaysShow?: boolean
  tooltipSide?: 'top' | 'right' | 'bottom' | 'left'
  /** Render bare blob without Tooltip wrapper. Default: false. */
  noTooltip?: boolean
  size?: number
  /** Larger footprint while running. Default: same as `size`. */
  activeSize?: number
  className?: string
}

export function TerminalProgressDot({
  state,
  progress,
  isDone,
  alwaysShow = false,
  tooltipSide,
  noTooltip = false,
  size = 14,
  activeSize = size,
  className
}: TerminalProgressDotProps): React.JSX.Element | null {
  const stateStyle = getTerminalStateStyle(state)
  const showProgress = !isDone && progress != null && progress > 0
  const showState = !!stateStyle || alwaysShow
  if (!showState && !showProgress) return null

  const dotColor = stateStyle?.color ?? 'bg-muted-foreground/40'
  const stateLabel = stateStyle?.label ?? 'No session'
  const isRunning = state === 'running'
  // Starting: queued for a start slot on its computer, or booting until its first
  // output. A slow muted spinner — work is under way, but it isn't the agent
  // working, so it must not look like `running`.
  const isStarting = state === 'starting'
  // Hibernated (paused / idle-closed) sessions show a pause icon instead of a dot.
  const isHibernated = state === 'hibernated'

  // Wrapper footprint is the constant max of size/activeSize, so the row layout
  // never shifts when a terminal goes active. The indicator renders at `size`
  // normally and `activeSize` while running. A mere progress value does not
  // enlarge it. Always <= footprint, so it sits inside the wrapper (no
  // flex-shrink, no clipping). Blob and ring stay even-sized; with an even
  // footprint the free space splits to whole pixels — pixel-perfect concentric.
  const renderSize = isRunning ? activeSize : size
  const footprint = Math.max(size, activeSize)
  const innerSize = Math.round((renderSize * 0.85) / 2) * 2
  // Progress ring is sized off `size`, not `renderSize`, so its radius stays
  // fixed regardless of terminal state.
  const ringSize = size + 6
  const ringInset = (footprint - ringSize) / 2

  const blob = (
    <span
      className={cn('relative inline-flex items-center justify-center shrink-0', className)}
      style={{ width: footprint, height: footprint }}
    >
      {showProgress && (
        <ProgressRing
          value={progress!}
          size={ringSize}
          strokeWidth={1.5}
          className="absolute"
          style={{ left: ringInset, top: ringInset }}
        />
      )}
      {showState &&
        (isHibernated ? (
          <Pause
            size={footprint}
            strokeWidth={1.5}
            className={cn('relative z-10 shrink-0 fill-current', stateStyle?.textColor)}
            aria-label={stateLabel}
          />
        ) : isStarting ? (
          <Loader2
            size={innerSize}
            strokeWidth={2.75}
            className="relative z-10 shrink-0 animate-spin [animation-duration:2s] text-muted-foreground"
            aria-label={stateLabel}
          />
        ) : isRunning ? (
          <Loader2
            size={innerSize}
            strokeWidth={2.75}
            className={cn('relative z-10 shrink-0 animate-spin', stateStyle?.textColor)}
            aria-label={stateLabel}
          />
        ) : (
          <span
            className={cn('relative z-10 shrink-0 rounded-full', dotColor)}
            style={{ width: innerSize, height: innerSize }}
            aria-label={stateLabel}
          />
        ))}
    </span>
  )

  if (noTooltip) return blob

  const tooltipText = [
    showState ? stateLabel : null,
    showProgress ? `${Math.round(progress!)}%` : null
  ]
    .filter(Boolean)
    .join(' - ')

  return (
    <Tooltip>
      <TooltipTrigger asChild>{blob}</TooltipTrigger>
      <TooltipContent side={tooltipSide}>{tooltipText}</TooltipContent>
    </Tooltip>
  )
}
