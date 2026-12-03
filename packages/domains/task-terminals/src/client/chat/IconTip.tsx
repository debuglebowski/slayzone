import type { ReactNode } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@slayzone/ui'

/**
 * Tooltip for an icon-only chat control. The trigger is a wrapping span, not the
 * control: a disabled button gets no pointer events, and its tooltip must still show.
 */
export function IconTip({
  label,
  side = 'top',
  children
}: {
  label: string
  side?: 'top' | 'bottom' | 'left' | 'right'
  children: ReactNode
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex">{children}</span>
      </TooltipTrigger>
      <TooltipContent side={side}>{label}</TooltipContent>
    </Tooltip>
  )
}
