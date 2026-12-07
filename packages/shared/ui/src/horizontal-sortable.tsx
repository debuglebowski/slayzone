import type { CSSProperties, DOMAttributes, ReactNode } from 'react'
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

/** Items in a row only ever move sideways. */
const horizontalOnly: Modifier = ({ transform }) => ({ ...transform, y: 0 })

/**
 * A row of items reordered by dragging (the sidebar footer's pinned buttons, the space
 * switcher's segments, the browser toolbar's pinned items). A press becomes a drag after 5px, so a click stays a click;
 * dnd-kit swallows the click that ends a drag, so a drop never also fires the item.
 * Each item uses `useHorizontalSortableItem`.
 */
export function HorizontalSortable({
  ids,
  onMove,
  children
}: {
  /** The items' ids, in shown order. */
  ids: string[]
  /** `id` was dropped where `overId` is. */
  onMove: (id: string, overId: string) => void
  children: ReactNode
}): React.JSX.Element {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }))
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[horizontalOnly]}
      onDragEnd={({ active, over }) => {
        if (over && active.id !== over.id) onMove(String(active.id), String(over.id))
      }}
    >
      <SortableContext items={ids} strategy={horizontalListSortingStrategy}>
        {children}
      </SortableContext>
    </DndContext>
  )
}

/**
 * One item of a `HorizontalSortable`: put `ref`, `handlers` and `style` on its element.
 * `capture` starts drags in the capture phase, for an item wrapping a control that
 * cancels its pointerdown (a Radix menu trigger), which dnd-kit would otherwise ignore.
 */
export function useHorizontalSortableItem(
  id: string,
  {
    disabled = false,
    capture = false,
    fixed = false
  }: {
    disabled?: boolean
    capture?: boolean
    /** Never dragged itself (it holds a text field), but others drop around it. */
    fixed?: boolean
  } = {}
): {
  ref: (node: HTMLElement | null) => void
  handlers: DOMAttributes<HTMLElement>
  style: CSSProperties
  isDragging: boolean
} {
  const { setNodeRef, listeners, transform, transition, isDragging } = useSortable({
    id,
    disabled: disabled || (fixed && { draggable: true, droppable: false })
  })
  const handlers: DOMAttributes<HTMLElement> = capture
    ? { onPointerDownCapture: (e) => listeners?.onPointerDown?.(e) }
    : ((listeners ?? {}) as DOMAttributes<HTMLElement>)
  return {
    ref: setNodeRef,
    handlers,
    style: { transform: CSS.Translate.toString(transform), transition },
    isDragging
  }
}
