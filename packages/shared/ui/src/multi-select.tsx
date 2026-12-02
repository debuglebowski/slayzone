import type { ReactNode } from 'react'
import { ChevronDownIcon } from 'lucide-react'
import { cn } from './utils'
import { selectTriggerClasses } from './select'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger
} from './dropdown-menu'

export interface MultiSelectOption<V extends string | number> {
  value: V
  label: string
  icon?: ReactNode
  /** The item's accessible name when the label alone is ambiguous ("Status Todo"). */
  ariaLabel?: string
}

/**
 * Pick any number of options from a list: a select-style trigger that sums up what is
 * picked, and a menu of checkbox items that stays open while you tick them. `onChange`
 * gets the picked values in the options' order.
 */
export function MultiSelect<V extends string | number>({
  label,
  options,
  value,
  onChange,
  emptyLabel = 'None',
  className
}: {
  /** The trigger's accessible name. */
  label: string
  options: ReadonlyArray<MultiSelectOption<V>>
  value: readonly V[]
  onChange: (next: V[]) => void
  /** What the trigger says while nothing is picked. */
  emptyLabel?: string
  className?: string
}): React.JSX.Element {
  const picked = options.filter((o) => value.includes(o.value))
  const names = picked.map((o) => o.label)
  const summary =
    picked.length === 0
      ? emptyLabel
      : picked.length <= 2
        ? names.join(', ')
        : `${names.slice(0, 2).join(', ')} +${picked.length - 2}`
  const toggle = (option: V, on: boolean): void => {
    const next = new Set(value)
    if (on) next.add(option)
    else next.delete(option)
    onChange(options.filter((o) => next.has(o.value)).map((o) => o.value))
  }
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={label}
          title={names.length > 0 ? names.join(', ') : emptyLabel}
          data-size="sm"
          data-empty={picked.length === 0 || undefined}
          className={cn(
            selectTriggerClasses,
            'h-8 max-w-56 gap-1.5 px-2.5 text-xs data-[empty]:text-muted-foreground',
            className
          )}
        >
          <span className="flex min-w-0 flex-1 items-center gap-1.5">
            {picked.length > 0 && picked.length <= 3 && picked.some((o) => o.icon) && (
              <span aria-hidden className="flex shrink-0 items-center gap-0.5">
                {picked.map((o) => (
                  <span key={String(o.value)} className="flex items-center">
                    {o.icon}
                  </span>
                ))}
              </span>
            )}
            <span className="min-w-0 truncate">{summary}</span>
          </span>
          <ChevronDownIcon className="size-3.5 opacity-60" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44">
        {options.map((o) => (
          <DropdownMenuCheckboxItem
            key={String(o.value)}
            aria-label={o.ariaLabel ?? o.label}
            checked={value.includes(o.value)}
            onCheckedChange={(on) => toggle(o.value, on === true)}
            // Stay open: several are picked in one go.
            onSelect={(e) => e.preventDefault()}
          >
            {o.icon}
            <span>{o.label}</span>
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
