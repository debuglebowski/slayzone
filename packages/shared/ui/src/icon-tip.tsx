import type { ReactNode } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip'

/**
 * App tooltip for a compact control (icon button, switch, split button). The trigger
 * is a wrapping span, not the control: a disabled button gets no pointer events, and
 * its tooltip must still show.
 */
export function IconTip({
  label,
  side = 'top',
  children
}: {
  label: ReactNode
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
