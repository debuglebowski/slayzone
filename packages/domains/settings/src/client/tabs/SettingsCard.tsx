import type { ReactNode } from 'react'
import { cn } from '@slayzone/ui'

/**
 * One topic of a settings page as a card: an icon, a title and a line saying what
 * it does, a control at the right (a switch, a mode toggle), and the topic's body
 * under a divider. `badge` sits beside the title (how many projects use their own
 * value).
 */
export function SettingsCard({
  icon,
  title,
  description,
  action,
  children,
  badge,
  className,
  testId
}: {
  icon: ReactNode
  title: ReactNode
  description?: ReactNode
  /** Sits at the header's right: the card's main switch or mode toggle. */
  action?: ReactNode
  children?: ReactNode
  /** Beside the title: a small note such as the project override count. */
  badge?: ReactNode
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
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="text-sm font-semibold">{title}</h3>
            {badge}
          </div>
          {description && <div className="text-xs text-muted-foreground">{description}</div>}
        </div>
        {action && <div className="flex shrink-0 items-center gap-3 pt-0.5">{action}</div>}
      </header>
      {children && <div className="border-t px-5 py-4">{children}</div>}
    </section>
  )
}
