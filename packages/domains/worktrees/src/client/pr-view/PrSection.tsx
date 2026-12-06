import { ChevronRight } from 'lucide-react'
import { cn } from '@slayzone/ui'

/** A collapsible section's header: chevron + label. Collapsed shows nothing else. */
export function SectionToggle({
  label,
  open,
  onToggle,
  trailing
}: {
  label: string
  open: boolean
  onToggle: () => void
  trailing?: React.ReactNode
}) {
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        title={open ? `Minimize ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
        className="-ml-1.5 inline-flex h-7 items-center gap-1.5 rounded-md px-1.5 text-[13px] font-semibold hover:bg-accent/50"
      >
        <ChevronRight
          className={cn(
            'h-3.5 w-3.5 text-muted-foreground transition-transform',
            open && 'rotate-90'
          )}
        />
        {label}
      </button>
      {trailing && <div className="ml-auto flex items-center gap-1">{trailing}</div>}
    </div>
  )
}
