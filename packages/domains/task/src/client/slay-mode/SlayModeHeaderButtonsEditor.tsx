import type { ReactNode } from 'react'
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
import { AlarmClock, Ban, CircleCheck, CornerUpLeft, GripVertical, ListEnd } from 'lucide-react'
import type { SlayModeHeaderAction, SlayModeHeaderButton } from '@slayzone/tabs-state'
import { cn, Switch } from '@slayzone/ui'

/** Each button as the settings list names it. */
export const HEADER_BUTTON_LOOK: Record<
  SlayModeHeaderAction,
  { label: string; keyHint: string; icon: ReactNode }
> = {
  'back-to-todo': {
    label: 'Back to Todo',
    keyHint: 'A',
    icon: <CornerUpLeft className="size-3.5" />
  },
  snooze: { label: 'Snooze', keyHint: 'H', icon: <AlarmClock className="size-3.5" /> },
  block: { label: 'Blocked', keyHint: 'B', icon: <Ban className="size-3.5" /> },
  done: { label: 'Done', keyHint: 'D', icon: <CircleCheck className="size-3.5" /> },
  'not-now': { label: 'Not now', keyHint: 'N', icon: <ListEnd className="size-3.5" /> }
}

/** `buttons` with `from` moved to where `to` is; unchanged: the same list. */
export function moveHeaderButton(
  buttons: readonly SlayModeHeaderButton[],
  from: SlayModeHeaderAction,
  to: SlayModeHeaderAction
): readonly SlayModeHeaderButton[] {
  const i = buttons.findIndex((b) => b.action === from)
  const j = buttons.findIndex((b) => b.action === to)
  if (i < 0 || j < 0 || i === j) return buttons
  return arrayMove([...buttons], i, j)
}

type ButtonsEdit = (current: SlayModeHeaderButton[]) => SlayModeHeaderButton[]

/** Rows only ever move up and down. */
const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 })

/**
 * Settings › Slay Mode › Header buttons: a line per button of the task shown's header
 * (Back to Todo, Snooze, Blocked, Done, Not now), its key, a switch to show it; dragged
 * by its grip into another place. A hidden button's key still works.
 */
export function SlayModeHeaderButtonsEditor({
  value,
  onChange
}: {
  value: readonly SlayModeHeaderButton[]
  onChange: (edit: ButtonsEdit) => void
}): React.JSX.Element {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 3 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[verticalOnly]}
      onDragEnd={({ active, over }) => {
        if (!over) return
        const from = String(active.id) as SlayModeHeaderAction
        const to = String(over.id) as SlayModeHeaderAction
        onChange((buttons) => [...moveHeaderButton(buttons, from, to)])
      }}
    >
      <SortableContext items={value.map((b) => b.action)} strategy={verticalListSortingStrategy}>
        <div data-testid="slay-mode-header-buttons" className="flex flex-col gap-1 py-1">
          {value.map((button) => (
            <ButtonRow
              key={button.action}
              button={button}
              onShow={(shown) =>
                onChange((buttons) =>
                  buttons.map((b) => (b.action === button.action ? { ...b, shown } : b))
                )
              }
            />
          ))}
        </div>
      </SortableContext>
    </DndContext>
  )
}

function ButtonRow({
  button,
  onShow
}: {
  button: SlayModeHeaderButton
  onShow: (shown: boolean) => void
}): React.JSX.Element {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging
  } = useSortable({ id: button.action })
  const look = HEADER_BUTTON_LOOK[button.action]
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      data-testid="slay-mode-header-button"
      data-action={button.action}
      className={cn(
        'flex h-8 items-center gap-2 rounded-md border border-border bg-input/30 pr-2',
        isDragging && 'relative z-10 shadow-sm'
      )}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        aria-label={`Move ${look.label}`}
        className="flex h-full w-6 shrink-0 cursor-grab touch-none items-center justify-center text-muted-foreground/60 outline-none hover:text-foreground active:cursor-grabbing"
        {...attributes}
        {...listeners}
      >
        <GripVertical className="size-3.5" />
      </button>
      <span className={cn('text-muted-foreground', !button.shown && 'opacity-50')}>
        {look.icon}
      </span>
      <span className={cn('flex-1 truncate text-xs', !button.shown && 'text-muted-foreground')}>
        {look.label}
      </span>
      <kbd className="inline-flex h-4 items-center rounded border border-border px-1 font-sans text-[10px] leading-none text-muted-foreground">
        {look.keyHint}
      </kbd>
      <Switch
        checked={button.shown}
        onCheckedChange={onShow}
        aria-label={`Show ${look.label}`}
        data-testid={`slay-mode-header-button-show-${button.action}`}
      />
    </div>
  )
}
