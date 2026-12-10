import type { ReactElement } from 'react'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useShortcutDisplay,
  withShortcut
} from '@slayzone/ui'

/** As the app's other hover tips: a sweep across the header doesn't flash a row of them. */
const DELAY_MS = 500

/**
 * SuperSlay's tooltip: what a control is or does, then its keys — `keys`, SuperSlay's own
 * single key (A, J, Esc: fixed), and `shortcut`, a registry shortcut as the user bound it
 * (Settings › Shortcuts; unbound: left out). "Next task (J or ⌘])".
 */
export function SuperSlayTip({
  tip,
  keys,
  shortcut,
  side = 'bottom',
  wrap = false,
  children
}: {
  tip: string
  /** SuperSlay's own key, written in (it can't be rebound). */
  keys?: string
  /** A shortcut's registry id (`superslay-next`), shown as bound. */
  shortcut?: string
  side?: 'top' | 'bottom' | 'left' | 'right'
  /** The child can be disabled (a disabled button gets no hover): the tip hangs on a span around it. */
  wrap?: boolean
  /** One element that takes a ref and the trigger's props (a button, a span). */
  children: ReactElement
}): React.JSX.Element {
  // No id: the empty one, which nothing binds.
  const bound = useShortcutDisplay(shortcut ?? '')
  const allKeys = [keys, bound].filter(Boolean).join(' or ')
  return (
    <Tooltip delayDuration={DELAY_MS}>
      <TooltipTrigger asChild>
        {wrap ? <span className="inline-flex shrink-0">{children}</span> : children}
      </TooltipTrigger>
      <TooltipContent side={side} className="max-w-72 text-xs text-balance">
        {withShortcut(tip, allKeys || null)}
      </TooltipContent>
    </Tooltip>
  )
}
