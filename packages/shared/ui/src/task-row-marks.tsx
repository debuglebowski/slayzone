import * as React from 'react'
import { Loader2 } from 'lucide-react'
import { cn } from './utils'
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip'

type Side = 'top' | 'right' | 'bottom' | 'left'

/** What the unread diamond says (`UNREAD_LABEL` in terminal-contracts, pinned equal). */
export const UNREAD_MARK_LABEL = 'Unread'

/**
 * Unread (`needs_attention`, masked while snoozed — `isUnread`): a small diamond after
 * a task's title. Its own fact: it never changes the status dot or the agent group.
 */
export function UnreadMark({
  tooltipSide = 'top',
  className
}: {
  tooltipSide?: Side
  className?: string
}): React.JSX.Element {
  return (
    <Tooltip delayDuration={500}>
      <TooltipTrigger asChild>
        <span
          data-testid="unread-mark"
          role="img"
          aria-label={UNREAD_MARK_LABEL}
          className={cn(
            'inline-block size-1.5 shrink-0 rotate-45 rounded-[1px] bg-info',
            className
          )}
        />
      </TooltipTrigger>
      <TooltipContent side={tooltipSide}>{UNREAD_MARK_LABEL}</TooltipContent>
    </Tooltip>
  )
}

/**
 * Work running beside the task's main agent — subagents, Monitors, background jobs
 * (dev servers not counted): one small spinner and the count; the breakdown is its
 * tooltip (`backgroundMarkerOf` / `backgroundMarkerLabel` in terminal-contracts).
 * Nothing when there is nothing to count.
 */
export function BackgroundWorkMarker({
  count,
  label,
  tooltipSide = 'top',
  className
}: {
  count: number
  /** The breakdown: "2 subagents working · 1 monitor". */
  label: string
  tooltipSide?: Side
  className?: string
}): React.JSX.Element | null {
  if (count <= 0) return null
  return (
    <Tooltip delayDuration={500}>
      <TooltipTrigger asChild>
        <span
          data-testid="background-work-marker"
          role="img"
          aria-label={label}
          className={cn(
            'inline-flex shrink-0 items-center gap-0.5 text-[10px] tabular-nums text-muted-foreground',
            className
          )}
        >
          <Loader2 aria-hidden className="size-2.5 animate-spin [animation-duration:1.5s]" />
          {count}
        </span>
      </TooltipTrigger>
      <TooltipContent side={tooltipSide}>{label}</TooltipContent>
    </Tooltip>
  )
}
