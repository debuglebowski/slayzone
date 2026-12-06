import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type Modifier
} from '@dnd-kit/core'
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ChevronDownIcon, GripVertical } from 'lucide-react'
import {
  Button,
  cn,
  Popover,
  PopoverContent,
  PopoverTrigger,
  selectTriggerClasses
} from '@slayzone/ui'
import type { TaskSection } from '../views/taskLists'
import { sectionHeader } from '../views/tree-view'
import { Line } from './fields'

/** Rows in the list only ever move up and down. */
const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 })

const labelOf = (s: TaskSection): string => sectionHeader(s)?.label ?? s.label ?? s.key

/**
 * A Tasks block's group order: its groups (split-off ones too) in the order they show,
 * dragged (or moved with the keyboard: Space, arrows, Space) into another. Reset goes
 * back to the grouping's own order.
 */
export function GroupOrderField({
  sections,
  custom,
  onChange
}: {
  /** Every group the block's grouping can show, in the block's order. */
  sections: TaskSection[]
  /** The block has an order of its own for this grouping. */
  custom: boolean
  /** The new order (section keys), or null for the grouping's own. */
  onChange: (order: string[] | null) => void
}): React.JSX.Element {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 3 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )
  const keys = sections.map((s) => s.key)
  const names = sections.map(labelOf)
  return (
    <Line label="Group order" hint="Drag groups into the order they show in">
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label="Group order"
            title={names.join(', ')}
            data-size="sm"
            data-testid="group-order-trigger"
            className={cn(selectTriggerClasses, 'h-8 w-full gap-1.5 px-2.5 text-xs')}
          >
            <span
              className={cn(
                'min-w-0 flex-1 truncate text-left',
                !custom && 'text-muted-foreground'
              )}
            >
              {custom ? names.join(', ') : 'Default'}
            </span>
            <ChevronDownIcon className="size-3.5 opacity-60" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-60 p-1.5" data-testid="group-order">
          <p className="px-1.5 pt-0.5 pb-1.5 text-xs text-muted-foreground">Drag to reorder</p>
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            modifiers={[verticalOnly]}
            onDragEnd={({ active, over }) => {
              if (!over || active.id === over.id) return
              const from = keys.indexOf(String(active.id))
              const to = keys.indexOf(String(over.id))
              if (from >= 0 && to >= 0) onChange(arrayMove(keys, from, to))
            }}
          >
            <SortableContext items={keys} strategy={verticalListSortingStrategy}>
              <ul className="flex flex-col">
                {sections.map((s) => (
                  <GroupOrderItem key={s.key} section={s} />
                ))}
              </ul>
            </SortableContext>
          </DndContext>
          <div className="mt-1 flex justify-end border-t border-border pt-1">
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs"
              disabled={!custom}
              onClick={() => onChange(null)}
            >
              Reset
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    </Line>
  )
}

function GroupOrderItem({ section }: { section: TaskSection }): React.JSX.Element {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: section.key
  })
  const header = sectionHeader(section)
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      data-testid="group-order-item"
      data-group-key={section.key}
      className={cn(
        'flex h-7 cursor-grab touch-none items-center gap-1.5 rounded-md px-1.5 text-xs select-none hover:bg-accent active:cursor-grabbing',
        isDragging && 'relative z-10 bg-accent shadow-sm',
        section.tone === 'warning' ? 'text-warning-foreground' : 'text-foreground'
      )}
      {...attributes}
      {...listeners}
      aria-label={`Move ${labelOf(section)}`}
    >
      <GripVertical className="size-3.5 shrink-0 text-muted-foreground/60" />
      {header?.icon}
      <span className="min-w-0 truncate">{labelOf(section)}</span>
    </li>
  )
}
