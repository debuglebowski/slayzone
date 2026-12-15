import type { ReactNode } from 'react'
import { cn } from '@slayzone/ui'

/**
 * One topic of a settings page as a card: an icon, a title and a line saying what
 * it does, a control at the right (a switch, a mode toggle), and the topic's body
 * under a divider, and an optional footer strip.
 */
export function SettingsCard({
  icon,
  title,
  description,
  action,
  children,
  footer,
  className,
  testId
}: {
  icon: ReactNode
  title: ReactNode
  description?: ReactNode
  /** Sits at the header's right: the card's main switch or mode toggle. */
  action?: ReactNode
  children?: ReactNode
  /** A muted strip under the body for where the setting applies (the project lock). */
  footer?: ReactNode
  className?: string
  testId?: string
}) {
  return (
    <section
      className={cn('overflow-hidden rounded-xl border bg-card text-card-foreground', className)}
      data-testid={testId}
    >
      <header className="flex items-start gap-4 px-5 py-4">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-muted-foreground [&_svg]:size-[18px]">
          {icon}
        </span>
        <div className="min-w-0 flex-1 space-y-0.5 pt-0.5">
          <h3 className="text-sm font-semibold">{title}</h3>
          {description && <div className="text-xs text-muted-foreground">{description}</div>}
        </div>
        {action && <div className="flex shrink-0 items-center gap-3 pt-0.5">{action}</div>}
      </header>
      {children && <div className="border-t px-5 py-4">{children}</div>}
      {footer && (
        <footer className="flex min-h-10 items-center border-t bg-surface-1 px-5 py-2">
          {footer}
        </footer>
      )}
    </section>
  )
}
