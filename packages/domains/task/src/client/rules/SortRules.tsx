import { useState, type ReactNode } from 'react'
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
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
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  Check,
  GripVertical,
  Plus,
  X,
  type LucideIcon
} from 'lucide-react'
import {
  cn,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  Popover,
  PopoverContent,
  PopoverTrigger
} from '@slayzone/ui'
import type { ValueOption } from './ConditionBuilder'

/**
 * A rule set's order, edited: sort rules one under the other ("Waiting reason, then
 * Priority, then Time waiting"), each a chip (field · how · ×), dragged by its grip into
 * another order. A `rank` field picks the values that go first in a checkbox list
 * (checked come first, top to bottom; dragged into their order); a `value` or `flag`
 * field flips between its two directions; a `custom` field (SuperSlay's Smart) edits
 * itself with the rule set's own `customHow`.
 */

export interface SortField {
  label: string
  icon: LucideIcon
  kind: 'rank' | 'value' | 'flag' | 'custom'
  /** A value / flag field's directions as read (`asc`, `desc`): "Urgent first", … */
  dirs?: readonly [string, string]
}

export interface SortRule<F extends string> {
  field: F
  dir: 'asc' | 'desc'
  order: string[]
}

/** The fields a rule set sorts by, and a rank field's values. */
export interface SortFields<F extends string> {
  fields: Record<F, SortField>
  /** The "+ Add sort" menu's order. */
  order: readonly F[]
  /** A rank field's values, in their natural order. */
  options: (field: F) => ValueOption[]
  /** A new rule on `field`, at its defaults. */
  newRule: (field: F) => SortRule<F>
  /**
   * A `custom` field's "how" segment, its own editor. The rule is the rule set's own
   * (extra keys kept through every edit), so the caller reads its own keys off it.
   */
  customHow?: (rule: SortRule<F>, onEdit: (edit: RuleEdit<F>) => void) => ReactNode
}

/** A change to the rules, made from the newest ones (quick changes all land). */
export type SortsEdit<F extends string> = (current: SortRule<F>[]) => SortRule<F>[]
/** A change to one rule as it is now; null removes it. */
export type RuleEdit<F extends string> = (current: SortRule<F>) => SortRule<F> | null

const KIND_HEADINGS: Record<SortField['kind'], string> = {
  custom: 'Smart',
  rank: 'Order of values',
  value: 'Values',
  flag: 'First or last'
}

/** Rows only ever move up and down. */
const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 })

function useListSensors(): ReturnType<typeof useSensors> {
  return useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 3 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )
}

/** The list `ids` after a drag ended (unchanged: null). */
function moved(ids: readonly string[], { active, over }: DragEndEvent): string[] | null {
  if (!over || active.id === over.id) return null
  const from = ids.indexOf(String(active.id))
  const to = ids.indexOf(String(over.id))
  return from >= 0 && to >= 0 ? arrayMove([...ids], from, to) : null
}

/** A searchable menu of the fields to sort by, in sections by kind; used ones greyed. */
function FieldMenu<F extends string>({
  fields,
  used,
  current,
  onPick,
  testId
}: {
  fields: SortFields<F>
  used: readonly F[]
  current?: F
  onPick: (field: F) => void
  testId: string
}): React.JSX.Element {
  const kinds = (['custom', 'rank', 'value', 'flag'] as const).filter((k) =>
    fields.order.some((f) => fields.fields[f].kind === k)
  )
  return (
    <Command data-testid={testId}>
      <CommandInput placeholder="Search fields…" className="h-8 text-xs" />
      <CommandList className="max-h-none">
        <CommandEmpty className="py-3 text-center text-xs text-muted-foreground">
          No fields
        </CommandEmpty>
        {kinds.map((kind, i) => (
          <div key={kind}>
            {i > 0 && <CommandSeparator />}
            <CommandGroup heading={KIND_HEADINGS[kind]}>
              {fields.order
                .filter((f) => fields.fields[f].kind === kind)
                .map((f) => {
                  const def = fields.fields[f]
                  const Icon = def.icon
                  const taken = used.includes(f) && f !== current
                  return (
                    <CommandItem
                      key={f}
                      value={def.label}
                      disabled={taken}
                      onSelect={() => onPick(f)}
                      className="text-xs"
                    >
                      <Check className={cn('size-3.5', f !== current && 'invisible')} />
                      <Icon className="size-3.5 text-muted-foreground" />
                      {def.label}
                    </CommandItem>
                  )
                })}
            </CommandGroup>
          </div>
        ))}
      </CommandList>
    </Command>
  )
}

/** "+ Add sort": the field menu; the rule goes last. */
export function AddSort<F extends string>({
  value,
  onChange,
  fields
}: {
  value: readonly SortRule<F>[]
  onChange: (edit: SortsEdit<F>) => void
  fields: SortFields<F>
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const used = value.map((r) => r.field)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={used.length >= fields.order.length}
          className="flex h-6 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
        >
          <Plus className="size-3.5" />
          Add sort
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-56 p-0">
        <FieldMenu
          fields={fields}
          used={used}
          testId="add-sort-menu"
          onPick={(f) => {
            onChange((rules) =>
              rules.some((r) => r.field === f) ? rules : [...rules, fields.newRule(f)]
            )
            setOpen(false)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

/** The sort rules, one per row, dragged by their grips into another order. */
export function SortRules<F extends string>({
  value,
  onChange,
  fields
}: {
  value: readonly SortRule<F>[]
  onChange: (edit: SortsEdit<F>) => void
  fields: SortFields<F>
}): React.JSX.Element {
  const sensors = useListSensors()
  const ids = value.map((r) => r.field as string)
  /** Edits the rule on `field` as it is now (null: removes it). */
  const editRule = (field: F, edit: RuleEdit<F>): void =>
    onChange((rules) => rules.flatMap((r) => (r.field !== field ? [r] : (edit(r) ?? []))))
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[verticalOnly]}
      onDragEnd={(e) => {
        const next = moved(ids, e)
        if (next) onChange((rules) => next.flatMap((id) => rules.filter((r) => r.field === id)))
      }}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <div data-testid="sort-rules" className="flex flex-col gap-1.5 pt-0.5 pb-2.5">
          {value.map((rule, i) => (
            <RuleRow
              key={rule.field}
              rule={rule}
              first={i === 0}
              fields={fields}
              used={value.map((r) => r.field)}
              onEdit={(edit) => editRule(rule.field, edit)}
              removable={value.length > 1}
            />
          ))}
        </div>
      </SortableContext>
    </DndContext>
  )
}

export const SEG =
  'flex h-full min-w-0 items-center gap-1.5 px-2 text-xs whitespace-nowrap outline-none hover:bg-accent focus-visible:bg-accent'

/** One rule: "then" · [grip, field] · how · ×. */
function RuleRow<F extends string>({
  rule,
  first,
  fields,
  used,
  onEdit,
  removable
}: {
  rule: SortRule<F>
  first: boolean
  fields: SortFields<F>
  used: readonly F[]
  onEdit: (edit: RuleEdit<F>) => void
  removable: boolean
}): React.JSX.Element {
  const [fieldOpen, setFieldOpen] = useState(false)
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging
  } = useSortable({ id: rule.field })
  const def = fields.fields[rule.field]
  const Icon = def.icon
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      data-testid="sort-rule"
      data-field={rule.field}
      className={cn('flex items-start gap-1.5', isDragging && 'relative z-10')}
    >
      <span className="flex h-[26px] w-[26px] shrink-0 items-center text-xs text-muted-foreground">
        {first ? '' : 'then'}
      </span>
      <span
        className={cn(
          'flex h-[26px] min-w-0 flex-1 items-stretch overflow-hidden rounded-md border border-border bg-input/30 [&>*+*]:border-l [&>*+*]:border-border',
          isDragging && 'shadow-sm'
        )}
      >
        <span className="flex w-[150px] shrink-0 items-stretch">
          <button
            type="button"
            ref={setActivatorNodeRef}
            aria-label={`Move ${def.label}`}
            data-testid="sort-rule-grip"
            className="flex w-5 shrink-0 cursor-grab touch-none items-center justify-center text-muted-foreground/60 outline-none hover:text-foreground active:cursor-grabbing"
            {...attributes}
            {...listeners}
          >
            <GripVertical className="size-3.5" />
          </button>
          <Popover open={fieldOpen} onOpenChange={setFieldOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label={`${def.label} sort field`}
                className={cn(SEG, 'flex-1 pl-0.5')}
              >
                <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">{def.label}</span>
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-56 p-0">
              <FieldMenu
                fields={fields}
                used={used}
                current={rule.field}
                testId="sort-field-menu"
                onPick={(f) => {
                  if (f !== rule.field) onEdit(() => fields.newRule(f))
                  setFieldOpen(false)
                }}
              />
            </PopoverContent>
          </Popover>
        </span>
        {def.kind === 'custom' && fields.customHow ? (
          fields.customHow(rule, onEdit)
        ) : def.kind === 'rank' ? (
          <RankValues rule={rule} fields={fields} label={def.label} onEdit={onEdit} />
        ) : (
          <button
            type="button"
            aria-label={`${def.label} direction`}
            data-testid="sort-rule-dir"
            onClick={() => onEdit((r) => ({ ...r, dir: r.dir === 'asc' ? 'desc' : 'asc' }))}
            className={cn(SEG, 'flex-1 justify-start')}
          >
            {rule.dir === 'asc' ? (
              <ArrowUpNarrowWide className="size-3.5 shrink-0 text-muted-foreground" />
            ) : (
              <ArrowDownWideNarrow className="size-3.5 shrink-0 text-muted-foreground" />
            )}
            <span className="truncate">{def.dirs?.[rule.dir === 'asc' ? 0 : 1] ?? rule.dir}</span>
          </button>
        )}
        {removable && (
          <button
            type="button"
            aria-label="Remove sort"
            title="Remove sort"
            onClick={() => onEdit(() => null)}
            className={cn(
              SEG,
              'w-[35px] shrink-0 justify-center px-0 text-muted-foreground hover:text-foreground'
            )}
          >
            <X className="size-3" />
          </button>
        )}
      </span>
    </div>
  )
}

/** What a rank rule puts first: "Review first", "In progress → Review → rest". */
function rankLabel(order: readonly string[], options: readonly ValueOption[]): string {
  const known = new Map(options.map((o) => [o.value, o.label]))
  const names = order.map((v) => known.get(v) ?? v)
  if (names.length === 0) return 'Pick…'
  if (names.length === 1) return `${names[0]} first`
  const all = options.every((o) => order.includes(o.value))
  return names.join(' → ') + (all ? '' : ' → rest')
}

/** A rank rule's values: a checkbox list, the checked ones first in their order. */
function RankValues<F extends string>({
  rule,
  fields,
  label,
  onEdit
}: {
  rule: SortRule<F>
  fields: SortFields<F>
  label: string
  onEdit: (edit: RuleEdit<F>) => void
}): React.JSX.Element {
  const sensors = useListSensors()
  const options = fields.options(rule.field)
  const byValue = new Map(options.map((o) => [o.value, o]))
  // A saved value the field no longer offers (a deleted tag) still shows, to uncheck.
  const checked = rule.order.map((v) => byValue.get(v) ?? { value: v, label: v })
  const rest = options.filter((o) => !rule.order.includes(o.value))
  /** A new order made from the rule's order as it is now. */
  const setOrder = (edit: (order: string[]) => string[]): void =>
    onEdit((r) => ({ ...r, order: edit(r.order) }))
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`${label} order`}
          data-testid="sort-rule-values"
          className={cn(SEG, 'flex-1 justify-start')}
        >
          <span className={cn('truncate', rule.order.length === 0 && 'text-muted-foreground')}>
            {rankLabel(rule.order, options)}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-60 p-1.5" data-testid="sort-rank">
        <p className="px-1.5 pt-0.5 pb-1.5 text-xs text-muted-foreground">
          Checked come first, top to bottom
        </p>
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          modifiers={[verticalOnly]}
          onDragEnd={(e) => {
            if (moved(rule.order, e)) setOrder((order) => moved(order, e) ?? order)
          }}
        >
          <SortableContext items={rule.order} strategy={verticalListSortingStrategy}>
            <ul className="flex flex-col">
              {checked.map((o) => (
                <RankItem
                  key={o.value}
                  option={o}
                  checked
                  // The last checked value stays: a rank of nothing ranks nothing.
                  onToggle={() =>
                    setOrder((order) =>
                      order.length > 1 ? order.filter((v) => v !== o.value) : order
                    )
                  }
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
        {rest.length > 0 && (
          <ul className="flex flex-col">
            {rest.map((o) => (
              <RankItem
                key={o.value}
                option={o}
                checked={false}
                onToggle={() =>
                  setOrder((order) => (order.includes(o.value) ? order : [...order, o.value]))
                }
              />
            ))}
          </ul>
        )}
        {options.length === 0 && rule.order.length === 0 && (
          <p className="px-1.5 py-2 text-xs text-muted-foreground">Nothing to rank yet</p>
        )}
      </PopoverContent>
    </Popover>
  )
}

/** One value in a rank's list: its checkbox, and (checked) a grip to drag it by. */
function RankItem({
  option,
  checked,
  onToggle
}: {
  option: ValueOption
  checked: boolean
  onToggle: () => void
}): React.JSX.Element {
  const sortable = useSortable({ id: option.value, disabled: !checked })
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = sortable
  const box: ReactNode = (
    <span
      aria-hidden
      className={cn(
        'grid size-3.5 shrink-0 place-items-center rounded-[4px] border',
        checked ? 'border-primary bg-primary text-primary-foreground' : 'border-input'
      )}
    >
      {checked && <Check className="size-2.5" />}
    </span>
  )
  return (
    <li
      ref={checked ? setNodeRef : undefined}
      style={checked ? { transform: CSS.Translate.toString(transform), transition } : undefined}
      data-testid="sort-rank-item"
      data-value={option.value}
      data-checked={checked}
      className={cn(
        'flex h-7 items-center gap-2 rounded-md px-1.5 text-xs select-none hover:bg-accent',
        isDragging && 'relative z-10 bg-accent shadow-sm'
      )}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        onClick={onToggle}
        className="flex min-w-0 flex-1 items-center gap-2 text-left outline-none"
      >
        {box}
        {option.icon}
        <span className={cn('min-w-0 truncate', !checked && 'text-muted-foreground')}>
          {option.label}
        </span>
      </button>
      {checked && (
        <span
          aria-label={`Move ${option.label}`}
          className="flex cursor-grab touch-none items-center text-muted-foreground/60 hover:text-foreground active:cursor-grabbing"
          {...attributes}
          {...listeners}
        >
          <GripVertical className="size-3.5" />
        </span>
      )}
    </li>
  )
}
