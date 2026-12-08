import type { ReactNode } from 'react'

/** A small icon button in a floating-panel header (collapsed bar and expanded title bar). */
export function FloatingPanelIconButton({
  label,
  hint,
  onPress,
  danger = false,
  children
}: {
  label: string
  hint: string
  onPress: () => void
  /** Red hover, for the button that closes the floating panel. */
  danger?: boolean
  children: ReactNode
}): ReactNode {
  const tone = danger
    ? 'hover:bg-destructive hover:text-destructive-foreground'
    : 'hover:bg-muted hover:text-foreground'
  return (
    <button
      type="button"
      aria-label={label}
      title={hint}
      onClick={onPress}
      className={`flex size-5 items-center justify-center rounded text-muted-foreground transition-colors ${tone}`}
    >
      {children}
    </button>
  )
}
