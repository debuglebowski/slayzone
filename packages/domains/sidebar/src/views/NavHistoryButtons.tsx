import type { ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { cn, Tooltip, TooltipContent, TooltipTrigger, useShortcutDisplay } from '@slayzone/ui'
import { navigateBack, navigateForward, useNavHistory } from '@slayzone/tabs-state'

/** Back / forward through the places this window showed (`nav-history.ts`). */
export function NavHistoryButtons() {
  const canGoBack = useNavHistory((s) => s.canGoBack)
  const canGoForward = useNavHistory((s) => s.canGoForward)
  const backShortcut = useShortcutDisplay('nav-back')
  const forwardShortcut = useShortcutDisplay('nav-forward')
  return (
    <div className="window-no-drag flex items-center">
      <NavButton
        label="Back"
        shortcut={backShortcut}
        disabled={!canGoBack}
        onClick={navigateBack}
        testId="nav-back"
      >
        <ChevronLeft className="size-4" />
      </NavButton>
      <NavButton
        label="Forward"
        shortcut={forwardShortcut}
        disabled={!canGoForward}
        onClick={navigateForward}
        testId="nav-forward"
      >
        <ChevronRight className="size-4" />
      </NavButton>
    </div>
  )
}

function NavButton({
  label,
  shortcut,
  disabled,
  onClick,
  testId,
  children
}: {
  label: string
  shortcut: string | null
  disabled: boolean
  onClick: () => void
  testId: string
  children: ReactNode
}) {
  return (
    <Tooltip delayDuration={500}>
      <TooltipTrigger asChild>
        {/* aria-disabled, not disabled: a disabled button gets no hover, so no tooltip. */}
        <button
          type="button"
          aria-label={label}
          aria-disabled={disabled || undefined}
          data-testid={testId}
          onClick={disabled ? undefined : onClick}
          className={cn(
            'inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors',
            disabled ? 'opacity-40 cursor-default' : 'hover:bg-accent/50 hover:text-foreground'
          )}
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="text-xs">
        {shortcut ? `${label} (${shortcut})` : label}
      </TooltipContent>
    </Tooltip>
  )
}
