import { FlaskConical } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from './utils'

/**
 * A warning-toned note marking a feature as experimental: its configuration and behavior
 * may still change between releases. `children` names what is experimental.
 */
export function ExperimentalNote({
  children,
  className
}: {
  children: ReactNode
  className?: string
}): React.JSX.Element {
  return (
    <div
      role="note"
      data-testid="experimental-note"
      className={cn(
        'flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning-foreground',
        className
      )}
    >
      <FlaskConical className="mt-px size-3.5 shrink-0" />
      <p>{children}</p>
    </div>
  )
}
