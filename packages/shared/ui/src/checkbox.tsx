import type * as React from 'react'
import * as CheckboxPrimitive from '@radix-ui/react-checkbox'
import { CheckIcon, MinusIcon } from 'lucide-react'

import { cn } from './utils'

type CheckboxProps = React.ComponentProps<typeof CheckboxPrimitive.Root>

const boxClasses = [
  // Shape + resting (unchecked) look.
  'peer size-4 shrink-0 rounded-[4px] border border-input shadow-xs outline-none transition-shadow dark:bg-input/30',
  // Checked and indeterminate share the primary fill. The `dark:` repeats are needed:
  // `dark:bg-input/30` has the same specificity and comes later, so it would win.
  'data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground dark:data-[state=checked]:bg-primary',
  'data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary data-[state=indeterminate]:text-primary-foreground dark:data-[state=indeterminate]:bg-primary',
  // Keyboard focus.
  'focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50',
  // Validation.
  'aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40',
  'disabled:cursor-not-allowed disabled:opacity-50'
].join(' ')

/** Radix checkbox with checked, indeterminate (minus mark) and unchecked looks. */
function Checkbox({ className, ...rest }: CheckboxProps) {
  return (
    <CheckboxPrimitive.Root data-slot="checkbox" className={cn(boxClasses, className)} {...rest}>
      <CheckboxPrimitive.Indicator
        data-slot="checkbox-indicator"
        className="group/mark flex items-center justify-center text-current [&>svg]:size-3.5"
      >
        {/* The indicator mirrors the root's state, so one mark shows per state. */}
        <CheckIcon className="group-data-[state=indeterminate]/mark:hidden" />
        <MinusIcon className="hidden group-data-[state=indeterminate]/mark:block" />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  )
}

export { Checkbox }
