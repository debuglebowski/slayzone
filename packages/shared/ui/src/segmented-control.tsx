import * as React from 'react'
import { cn } from './utils'

export interface SegmentedControlProps<T extends string> {
  /** Names the group for assistive tech. */
  label: string
  value: T
  options: ReadonlyArray<readonly [T, React.ReactNode]>
  onChange: (value: T) => void
  /** The options share the full width. */
  fill?: boolean
  className?: string
  /** Per-option test id: `${testIdPrefix}-${value}`. */
  testIdPrefix?: string
  /** Options shown but not choosable. */
  disabled?: readonly T[]
}

/**
 * A segmented control: one radio button per option, the selected one raised on a
 * recessed track.
 */
export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
  fill = false,
  className,
  testIdPrefix,
  disabled
}: SegmentedControlProps<T>): React.JSX.Element {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn(
        'shrink-0 gap-0.5 rounded-lg bg-background p-[3px]',
        fill ? 'flex w-full' : 'inline-flex',
        className
      )}
    >
      {options.map(([v, l]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          disabled={disabled?.includes(v)}
          onClick={() => onChange(v)}
          data-testid={testIdPrefix ? `${testIdPrefix}-${v}` : undefined}
          className={cn(
            'rounded-md px-2.5 py-1 text-xs whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
            fill && 'flex-1',
            'disabled:pointer-events-none disabled:opacity-40',
            value === v
              ? 'bg-surface-3 text-foreground shadow-sm ring-1 ring-border'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          {l}
        </button>
      ))}
    </div>
  )
}
