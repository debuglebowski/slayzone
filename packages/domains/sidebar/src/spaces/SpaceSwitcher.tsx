import { cn } from '@slayzone/ui'
import { useTabStore, visibleSpaces } from '@slayzone/tabs-state'
import { SpaceIconView, useSpaceShortcutLabel } from './space-icons'

/**
 * The spaces as a segmented control, at the top or bottom of the tree sidebar (the
 * `spaceSwitcher` setting): one segment per visible space, the shown one with its name,
 * the segments sharing the bar's whole width on a recessed track.
 * `activeId` overrides the shown space (a builder artboard); `preview` makes it inert.
 */
export function SpaceSwitcher({
  activeId,
  position,
  preview = false
}: {
  activeId: string
  position: 'top' | 'bottom'
  preview?: boolean
}): React.JSX.Element | null {
  const spaces = useTabStore((s) => s.spaces)
  const shortcutOf = useSpaceShortcutLabel()
  const shown = visibleSpaces(spaces)
  if (shown.length < 2) return null
  return (
    <div
      role="tablist"
      aria-label="Spaces"
      data-testid="space-switcher"
      data-position={position}
      className={cn(
        'mx-1 flex shrink-0 items-center gap-0.5 overflow-x-auto rounded-lg bg-surface-0 p-[3px] scrollbar-hide',
        // At the bottom: room between it and the footer below.
        position === 'bottom' && 'mb-2'
      )}
    >
      {shown.map((space, i) => {
        const active = space.id === activeId
        const shortcut = shortcutOf(i)
        return (
          <button
            key={space.id}
            type="button"
            role="tab"
            aria-selected={active}
            aria-label={space.name}
            title={shortcut ? `${space.name} (${shortcut})` : space.name}
            data-testid="space-switcher-item"
            data-space-id={space.id}
            onClick={() => !preview && !active && useTabStore.getState().applySpace(space.id)}
            className={cn(
              'flex h-7 min-w-7 items-center justify-center gap-1.5 rounded-md px-1.5 text-xs transition-colors',
              // Equal shares of the width; the shown one never narrower than its name.
              active
                ? 'flex-[1_0_auto] bg-tab-active text-foreground shadow-sm'
                : 'flex-1 text-muted-foreground hover:bg-accent/50 hover:text-foreground'
            )}
          >
            <SpaceIconView icon={space.icon} className="size-3.5 shrink-0" />
            {active && <span className="max-w-[140px] truncate">{space.name}</span>}
          </button>
        )
      })}
    </div>
  )
}
