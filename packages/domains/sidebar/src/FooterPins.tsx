import { useRef, useState, type ReactNode } from 'react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, cn } from '@slayzone/ui'
import { useTabStore } from '@slayzone/tabs-state'
import { HorizontalSortable, useHorizontalSortableItem } from './horizontal-sortable'

/** The footer's pinned buttons, in pin order, reordered by dragging. */
export function SortableFooterPins({
  ids,
  render
}: {
  /** Pinned entry ids shown, in footer order. */
  ids: string[]
  render: (id: string) => ReactNode
}): React.JSX.Element {
  return (
    <HorizontalSortable
      ids={ids}
      onMove={(id, overId) => useTabStore.getState().moveSidebarFooterPin(id, overId)}
    >
      {ids.map((id) => (
        <SortablePin key={id} id={id}>
          {render(id)}
        </SortablePin>
      ))}
    </HorizontalSortable>
  )
}

function SortablePin({ id, children }: { id: string; children: ReactNode }): React.JSX.Element {
  // Capture: the pinned button may cancel its pointerdown (`PinnedDropdown` does, to
  // open on click).
  const { ref, handlers, style, isDragging } = useHorizontalSortableItem(id, { capture: true })
  return (
    <div
      ref={ref}
      {...handlers}
      data-footer-pin={id}
      style={style}
      className={cn('shrink-0', isDragging && 'relative z-10 cursor-grabbing')}
    >
      {children}
    </div>
  )
}

/**
 * A pinned button's own menu (New, Layout). Opens on click rather than Radix's
 * pointerdown, so pressing the button can start a drag without opening it.
 */
export function PinnedDropdown({
  trigger,
  children
}: {
  /** The button; gets the trigger's handlers. */
  trigger: React.ReactElement<React.ComponentProps<'button'>>
  children: ReactNode
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLSpanElement>(null)
  return (
    <DropdownMenu open={open} onOpenChange={setOpen} modal={false}>
      <span ref={triggerRef} className="contents">
        <DropdownMenuTrigger
          asChild
          // Keep Radix from opening on pointerdown; the click below opens instead.
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => setOpen((o) => !o)}
        >
          {trigger}
        </DropdownMenuTrigger>
      </span>
      <DropdownMenuContent
        side="top"
        align="start"
        className="min-w-[200px]"
        // A press on the button while open is its own toggle (the click), not an
        // outside press that closes, which the click would then reopen.
        onPointerDownOutside={(e) => {
          if (triggerRef.current?.contains(e.target as Node)) e.preventDefault()
        }}
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
