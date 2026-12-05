import { X } from 'lucide-react'
import { cn } from '@slayzone/ui'
import { useTabStore, type Space } from '@slayzone/tabs-state'

/**
 * The studio's gap between two artboards: where the switcher's separator after `space`
 * (the left one) shows. A line while there is one, with a button (on hover) that
 * removes it; lit while a dragged Separator (the dock's tile) would land here. The
 * studio shows every space, hidden ones too, so removing takes only the space's own
 * separator (scope `space`).
 */
export function SpaceGap({ space, target }: { space: Space; target: boolean }): React.JSX.Element {
  const on = space.separatorAfter === true
  return (
    <div
      data-testid="space-gap"
      data-drop-gap={space.id}
      data-separator={on ? 'true' : undefined}
      data-target={target ? 'true' : undefined}
      // Wider with a separator, so the two spaces read as apart.
      className={cn(
        'group/gap flex shrink-0 flex-col items-center gap-2 self-stretch transition-[width]',
        on ? 'w-20' : 'w-8'
      )}
    >
      {/* In the artboards' label row. */}
      <div className="flex h-7 shrink-0 items-center">
        {on && (
          <button
            type="button"
            aria-label="Remove separator"
            title={`Remove the separator after “${space.name}”`}
            onClick={() => useTabStore.getState().setSpaceSeparatorAfter(space.id, false, 'space')}
            className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:bg-accent/50 hover:text-foreground focus-visible:opacity-100 group-hover/gap:opacity-100"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>
      <div
        className={cn(
          'flex-1 rounded-full transition-colors',
          target ? 'w-0.5 bg-primary' : on ? 'w-px bg-muted-foreground/50' : 'w-px'
        )}
      />
    </div>
  )
}
