import { useRef, useState, type ReactNode } from 'react'
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type Modifier
} from '@dnd-kit/core'
import { SortableContext, horizontalListSortingStrategy, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  cn
} from '@slayzone/ui'
import { useTabStore } from '@slayzone/tabs-state'

/** Pinned buttons only ever move sideways. */
const horizontalOnly: Modifier = ({ transform }) => ({ ...transform, y: 0 })

/**
 * The footer's pinned buttons, in pin order, reordered by dragging. A press becomes a
 * drag after 5px; dnd-kit swallows the click that ends a drag, so dropping a button
 * never also fires it.
 */
export function SortableFooterPins({
  ids,
  render
}: {
  /** Pinned entry ids shown, in footer order. */
  ids: string[]
  render: (id: string) => ReactNode
}): React.JSX.Element {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }))
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[horizontalOnly]}
      onDragEnd={({ active, over }) => {
        if (over && active.id !== over.id) {
          useTabStore.getState().moveSidebarFooterPin(String(active.id), String(over.id))
        }
      }}
    >
      <SortableContext items={ids} strategy={horizontalListSortingStrategy}>
        {ids.map((id) => (
          <SortablePin key={id} id={id}>
            {render(id)}
          </SortablePin>
        ))}
      </SortableContext>
    </DndContext>
  )
}

function SortablePin({ id, children }: { id: string; children: ReactNode }): React.JSX.Element {
  const { setNodeRef, listeners, transform, transition, isDragging } = useSortable({ id })
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      data-footer-pin={id}
      style={{ transform: CSS.Translate.toString(transform), transition }}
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
