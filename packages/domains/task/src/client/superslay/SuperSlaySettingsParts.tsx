import { useState, type ReactNode } from 'react'
import { ChevronRight, Info } from 'lucide-react'
import {
  cn,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from '@slayzone/ui'

/**
 * A section of the rules card: a title that folds it, an ⓘ for the why, a summary while
 * folded and an action while open. Sections sit apart by a rule the card's full width.
 */
export function Section({
  id,
  title,
  tip,
  summary,
  action,
  defaultOpen = true,
  children
}: {
  id: string
  title: string
  tip: string
  summary?: ReactNode
  action?: ReactNode
  defaultOpen?: boolean
  children: ReactNode
}): React.JSX.Element {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <section
      data-testid={`superslay-section-${id}`}
      data-open={open}
      className="-mr-4 -ml-6 pt-1.5 pr-4 pl-6 [&+&]:mt-2 [&+&]:border-t [&+&]:border-border/50"
    >
      <div className="flex h-8 items-center gap-2">
        <span className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
            className="relative flex items-center text-[13px] font-semibold text-foreground outline-none focus-visible:underline"
          >
            <ChevronRight
              aria-hidden
              className={cn(
                'absolute -left-4 size-3 text-muted-foreground transition-transform duration-150',
                open && 'rotate-90'
              )}
            />
            {title}
          </button>
          <Tooltip>
            <TooltipTrigger asChild>
              <Info className="size-3 shrink-0 cursor-default text-muted-foreground/50 hover:text-muted-foreground" />
            </TooltipTrigger>
            <TooltipContent side="top" className="max-w-64 text-xs leading-relaxed">
              {tip}
            </TooltipContent>
          </Tooltip>
        </span>
        <span className="min-w-0 flex-1" />
        {open
          ? action
          : summary && (
              <span className="min-w-0 truncate text-xs text-muted-foreground">{summary}</span>
            )}
      </div>
      {open && <div className="pb-1.5">{children}</div>}
    </section>
  )
}

/** One setting: its label on the left, its control on the right. */
export function Line({
  label,
  children
}: {
  label: string
  children: ReactNode
}): React.JSX.Element {
  return (
    <div className="flex min-h-9 items-center justify-between gap-4">
      <span className="text-sm">{label}</span>
      {children}
    </div>
  )
}

export function Choice<K extends string>({
  value,
  options,
  onChange,
  testId,
  className
}: {
  value: K
  options: ReadonlyArray<{ key: K; label: string }>
  onChange: (value: K) => void
  testId: string
  /** The trigger's width; default `w-48`. */
  className?: string
}): React.JSX.Element {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as K)}>
      <SelectTrigger size="sm" className={cn('text-xs', className ?? 'w-48')} data-testid={testId}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" side="bottom" className="max-h-none">
        {options.map((o) => (
          <SelectItem key={o.key} value={o.key} className="text-xs">
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** A small icon button in a settings row (edit, remove, move). */
export function IconAction({
  label,
  onClick,
  testId,
  children
}: {
  label: string
  onClick: () => void
  testId?: string
  children: ReactNode
}): React.JSX.Element {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      data-testid={testId}
      className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
    >
      {children}
    </button>
  )
}

/** A plain tooltip around one element. */
export function Tip({
  tip,
  children
}: {
  tip: string
  children: React.JSX.Element
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="top" className="text-xs">
        {tip}
      </TooltipContent>
    </Tooltip>
  )
}
