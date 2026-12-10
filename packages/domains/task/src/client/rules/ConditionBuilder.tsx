import { useState, type ReactNode } from 'react'
import {
  Check,
  CirclePlus,
  Filter,
  Parentheses,
  Plus,
  Trash2,
  X,
  type LucideIcon
} from 'lucide-react'
import {
  Button,
  cn,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger
} from '@slayzone/ui'
import {
  isConditionGroup,
  type ConditionGroupOf,
  type ConditionNodeOf,
  type ConditionOf,
  type ConditionOp
} from '@slayzone/tabs-state'

/**
 * A rule set's conditions, edited (a Tasks block's "Show tasks where", SuperSlay's "Take
 * tasks where"): each condition a chip (field · is / is not · values · ×), joined by
 * "and" / "or"; a group of conditions sits in a panel of its own, one level under the
 * top. What the fields are comes from the rule set (`RuleFields`). `useConditionEditor`
 * holds which menu is open, so the section's "+ Add condition" (in its header) and the
 * chips share it: adding a list condition opens its values.
 */

export interface RuleField {
  label: string
  icon: LucideIcon
  /** What it holds: values to pick from, a number (minutes, …), or nothing (a flag). */
  kind: 'list' | 'number' | 'flag'
  /** A list field's values, counted ("3 statuses"). */
  plural?: string
  /** A flag field's two states ("Is pinned", "Is not pinned"). */
  flag?: readonly [string, string]
  /** A number field's two operators (`gte`, `lt`): "at least", "under". */
  numberOps?: readonly [string, string]
}

export interface ValueOption {
  value: string
  label: string
  icon?: ReactNode
}

/** The fields a rule set's conditions offer, and their values. */
export interface RuleFields<F extends string> {
  fields: Record<F, RuleField>
  /** The "+ Add condition" menu's order. */
  order: readonly F[]
  /** A list field's values to pick from; a number field's values offered. */
  options: (field: F) => ValueOption[]
  /** A number condition's value when added. */
  defaultNumber?: (field: F) => string
  /** The empty state: "Showing every task" / "Add one to show only the tasks that match". */
  empty: { title: string; hint: string }
  /** What a list without options says ("No tags yet"); absent: "No matches". */
  noOptions?: (field: F) => string | null
}

/** Where a node sits: its index in the top group, then in its group. */
type Path = readonly number[]
const keyOf = (path: Path): string => path.join('.')

/** The tree with the node at `path` replaced by `f`'s result (null: removed). */
function editAt<F extends string>(
  group: ConditionGroupOf<F>,
  path: Path,
  f: (node: ConditionNodeOf<F>) => ConditionNodeOf<F> | null
): ConditionGroupOf<F> {
  const [i, ...rest] = path
  const items = group.items.flatMap((node, j) => {
    if (j !== i) return [node]
    const next = rest.length === 0 ? f(node) : isConditionGroup(node) ? editAt(node, rest, f) : node
    return next ? [next] : []
  })
  return { ...group, items }
}

/** The tree with the group at `path` ([] = the top) replaced by `f`'s result. */
function editGroup<F extends string>(
  group: ConditionGroupOf<F>,
  path: Path,
  f: (g: ConditionGroupOf<F>) => ConditionGroupOf<F>
): ConditionGroupOf<F> {
  if (path.length === 0) return f(group)
  return editAt(group, path, (node) => (isConditionGroup(node) ? f(node) : node))
}

/** A change to the conditions, made from the newest ones (quick changes all land). */
export type ConditionsEdit<F extends string> = (current: ConditionGroupOf<F>) => ConditionGroupOf<F>

export interface ConditionEditor<F extends string> {
  value: ConditionGroupOf<F>
  onChange: (edit: ConditionsEdit<F>) => void
  rules: RuleFields<F>
  /** The open menu: `add:<group path>` or `val:<condition path>`. */
  open: string | null
  setOpen: (key: string | null) => void
}

export function useConditionEditor<F extends string>(
  value: ConditionGroupOf<F>,
  onChange: (edit: ConditionsEdit<F>) => void,
  rules: RuleFields<F>
): ConditionEditor<F> {
  const [open, setOpen] = useState<string | null>(null)
  return { value, onChange, rules, open, setOpen }
}

/** A new condition on `field`: a list without values, a number at its default, a flag set. */
function newCondition<F extends string>(rules: RuleFields<F>, field: F): ConditionOf<F> {
  const kind = rules.fields[field].kind
  if (kind === 'number') return { field, op: 'gte', values: [rules.defaultNumber?.(field) ?? '0'] }
  return { field, op: 'is', values: [] }
}

/** Adds `node` to the group at `groupPath`; a list condition then opens its values. */
function add<F extends string>(
  editor: ConditionEditor<F>,
  groupPath: Path,
  node: ConditionNodeOf<F>
): void {
  let at = 0
  editor.onChange((value) =>
    editGroup(value, groupPath, (g) => {
      at = g.items.length
      return { ...g, items: [...g.items, node] }
    })
  )
  const path = [...groupPath, at]
  if (isConditionGroup(node)) editor.setOpen(`add:${keyOf(path)}`)
  else if (editor.rules.fields[node.field].kind === 'list') editor.setOpen(`val:${keyOf(path)}`)
  else editor.setOpen(null)
}

/** "+ Add condition": a searchable menu of fields (and, at the top, a group). */
export function AddCondition<F extends string>({
  editor,
  groupPath = [],
  variant = 'text'
}: {
  editor: ConditionEditor<F>
  groupPath?: Path
  /** `text`: the section header's; `button`: the empty state's; `icon`: a group's. */
  variant?: 'text' | 'button' | 'icon'
}): React.JSX.Element {
  const key = `add:${keyOf(groupPath)}`
  const top = groupPath.length === 0
  return (
    <Popover open={editor.open === key} onOpenChange={(o) => editor.setOpen(o ? key : null)}>
      <PopoverTrigger asChild>
        {variant === 'icon' ? (
          <button
            type="button"
            aria-label="Add condition to group"
            title="Add condition to group"
            className="grid size-[26px] place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <CirclePlus className="size-3.5" />
          </button>
        ) : variant === 'button' ? (
          <Button size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs">
            <Plus className="size-3.5" />
            Add condition
          </Button>
        ) : (
          <button
            type="button"
            className="flex h-6 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <Plus className="size-3.5" />
            Add condition
          </button>
        )}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-56 p-0" data-testid="add-condition-menu">
        <Command>
          <CommandInput placeholder="Search fields…" className="h-8 text-xs" />
          <CommandList>
            <CommandEmpty className="py-3 text-center text-xs text-muted-foreground">
              No fields
            </CommandEmpty>
            {top && (
              <>
                <CommandGroup>
                  <CommandItem
                    value="group"
                    onSelect={() => add(editor, groupPath, { op: 'or', items: [] })}
                    className="text-xs"
                  >
                    <Parentheses className="size-3.5 text-muted-foreground" />
                    Group
                    <span className="ml-auto text-muted-foreground">( … or … )</span>
                  </CommandItem>
                </CommandGroup>
                <CommandSeparator />
              </>
            )}
            <CommandGroup>
              {editor.rules.order.map((field) => {
                const def = editor.rules.fields[field]
                const Icon = def.icon
                return (
                  <CommandItem
                    key={field}
                    value={def.label}
                    onSelect={() => add(editor, groupPath, newCondition(editor.rules, field))}
                    className="text-xs"
                  >
                    <Icon className="size-3.5 text-muted-foreground" />
                    {def.label}
                  </CommandItem>
                )
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

/** The conditions, or (none) a card saying every task is taken. */
export function ConditionBuilder<F extends string>({
  editor
}: {
  editor: ConditionEditor<F>
}): React.JSX.Element {
  const { value } = editor
  if (value.items.length === 0) {
    return (
      <div
        data-testid="conditions-empty"
        // Past the join slot, so it lines up with the conditions it stands in for.
        className="ml-[30px] flex items-center gap-2.5 rounded-[9px] border border-dashed border-border py-2.5 pr-2.5 pl-3"
      >
        <span className="grid size-7 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
          <Filter className="size-3.5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] text-foreground">{editor.rules.empty.title}</span>
          <span className="block text-xs text-muted-foreground">{editor.rules.empty.hint}</span>
        </span>
        <AddCondition editor={editor} variant="button" />
      </div>
    )
  }
  return (
    <div data-testid="conditions" className="flex flex-col gap-1.5 pt-0.5 pb-2.5">
      <Rows editor={editor} group={value} path={[]} />
    </div>
  )
}

/** A group's rows: the join word, then the condition (or a nested group's panel). */
function Rows<F extends string>({
  editor,
  group,
  path
}: {
  editor: ConditionEditor<F>
  group: ConditionGroupOf<F>
  path: Path
}): React.JSX.Element {
  return (
    <>
      {group.items.map((node, i) => {
        const at = [...path, i]
        return (
          <div key={i} className="flex items-start gap-1.5" data-testid="condition-row">
            {/* The join's slot: always at the top (the conditions hang it left of the
                controls' column), in a group only once it joins something. */}
            {(path.length === 0 || group.items.length > 1) && (
              <span className="flex h-[26px] w-6 shrink-0 items-center justify-end">
                {i > 0 && <Join editor={editor} group={group} path={path} />}
              </span>
            )}
            {isConditionGroup(node) ? (
              <GroupPanel editor={editor} group={node} path={at} />
            ) : (
              <Chip editor={editor} cond={node} path={at} nested={path.length > 0} />
            )}
          </div>
        )
      })}
    </>
  )
}

/** "and" / "or" between a group's rows; picking one sets the whole group's. */
function Join<F extends string>({
  editor,
  group,
  path
}: {
  editor: ConditionEditor<F>
  group: ConditionGroupOf<F>
  path: Path
}): React.JSX.Element {
  const set = (op: 'and' | 'or'): void =>
    editor.onChange((value) => editGroup(value, path, (g) => ({ ...g, op })))
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Join"
          className="text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:underline"
        >
          {group.op}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-40">
        {(
          [
            ['and', 'Match all'],
            ['or', 'Match any']
          ] as const
        ).map(([op, desc]) => (
          <DropdownMenuItem key={op} onSelect={() => set(op)} className="text-xs">
            <Check className={cn('size-3.5', group.op !== op && 'invisible')} />
            {op}
            <span className="ml-auto text-muted-foreground">{desc}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** A group of conditions: its rows, and a strip to add to it or remove it. */
function GroupPanel<F extends string>({
  editor,
  group,
  path
}: {
  editor: ConditionEditor<F>
  group: ConditionGroupOf<F>
  path: Path
}): React.JSX.Element {
  return (
    <div
      data-testid="condition-group"
      className="flex min-w-0 flex-1 rounded-[9px] border border-border bg-muted/40"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 py-[5px] pr-1.5 pl-2">
        {group.items.length === 0 ? (
          <span className="flex h-[26px] items-center text-xs text-muted-foreground">
            Empty group
          </span>
        ) : (
          <Rows editor={editor} group={group} path={path} />
        )}
      </div>
      <div className="flex w-[35px] shrink-0 flex-col items-center gap-1.5 border-l border-border py-[5px]">
        <AddCondition editor={editor} groupPath={path} variant="icon" />
        <button
          type="button"
          aria-label="Remove group"
          title="Remove group"
          onClick={() => editor.onChange((value) => editAt(value, path, () => null))}
          className="grid size-[26px] place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <Trash2 className="size-3.5" />
        </button>
      </div>
    </div>
  )
}

const SEG =
  'flex h-full min-w-0 items-center gap-1.5 px-2 text-xs whitespace-nowrap outline-none hover:bg-accent focus-visible:bg-accent'

/** The operators a condition offers, with their labels. */
function opsOf(def: RuleField, many: boolean): Array<[ConditionOp, string]> {
  if (def.kind === 'flag')
    return [
      ['is', def.flag?.[0] ?? 'Is'],
      ['not', def.flag?.[1] ?? 'Is not']
    ]
  if (def.kind === 'number')
    return [
      ['gte', def.numberOps?.[0] ?? 'at least'],
      ['lt', def.numberOps?.[1] ?? 'under']
    ]
  return [
    ['is', many ? 'is any of' : 'is'],
    ['not', many ? 'is none of' : 'is not']
  ]
}

/** One condition: field · operator · values · ×; a flag: "Is pinned" · ×. */
function Chip<F extends string>({
  editor,
  cond,
  path,
  nested
}: {
  editor: ConditionEditor<F>
  cond: ConditionOf<F>
  path: Path
  /** Inside a group's panel (sits on the popover's colour). */
  nested: boolean
}): React.JSX.Element {
  const def = editor.rules.fields[cond.field]
  const Icon = def.icon
  /** A patch made from the condition as it is now (not as this render saw it). */
  const set = (patch: (c: ConditionOf<F>) => Partial<ConditionOf<F>>): void =>
    editor.onChange((value) =>
      editAt(value, path, (n) => ({ ...(n as ConditionOf<F>), ...patch(n as ConditionOf<F>) }))
    )
  const remove = (): void => editor.onChange((value) => editAt(value, path, () => null))
  const ops = opsOf(def, cond.values.length > 1)
  const opLabel = ops.find(([op]) => op === cond.op)?.[1] ?? ops[0][1]
  const opMenu = (trigger: ReactNode): ReactNode => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-36">
        {ops.map(([op, label]) => (
          <DropdownMenuItem key={op} onSelect={() => set(() => ({ op }))} className="text-xs">
            {label}
            <Check className={cn('ml-auto size-3.5', cond.op !== op && 'invisible')} />
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
  return (
    <span
      data-testid="condition"
      data-field={cond.field}
      className={cn(
        'flex h-[26px] min-w-0 flex-1 items-stretch overflow-hidden rounded-md border border-border [&>*+*]:border-l [&>*+*]:border-border',
        nested ? 'bg-popover' : 'bg-input/30'
      )}
    >
      {def.kind === 'flag' ? (
        opMenu(
          <button type="button" aria-label={`${def.label} condition`} className={cn(SEG, 'flex-1')}>
            <Icon className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{opLabel}</span>
          </button>
        )
      ) : (
        <>
          <span className={cn(SEG, 'shrink-0 hover:bg-transparent')}>
            <Icon className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{def.label}</span>
          </span>
          {opMenu(
            <button
              type="button"
              aria-label={`${def.label} operator`}
              className={cn(SEG, 'shrink-0 text-muted-foreground')}
            >
              {opLabel}
            </button>
          )}
          {def.kind === 'number' ? (
            <NumberValue
              editor={editor}
              cond={cond}
              def={def}
              onChange={(v) => set(() => ({ values: [v] }))}
            />
          ) : (
            <Values
              editor={editor}
              cond={cond}
              path={path}
              def={def}
              onChange={(edit) => set((c) => ({ values: edit(c.values) }))}
            />
          )}
        </>
      )}
      <button
        type="button"
        aria-label="Remove condition"
        title="Remove condition"
        onClick={remove}
        className={cn(
          SEG,
          'w-[26px] shrink-0 justify-center px-0 text-muted-foreground hover:text-foreground'
        )}
      >
        <X className="size-3" />
      </button>
    </span>
  )
}

/** A number condition's value: one of the values the field offers. */
function NumberValue<F extends string>({
  editor,
  cond,
  def,
  onChange
}: {
  editor: ConditionEditor<F>
  cond: ConditionOf<F>
  def: RuleField
  onChange: (value: string) => void
}): React.JSX.Element {
  const options = editor.rules.options(cond.field)
  const value = cond.values[0] ?? ''
  const current = options.find((o) => o.value === value)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`${def.label} values`}
          className={cn(SEG, 'flex-1 justify-start')}
        >
          <span className="truncate">{current?.label ?? value}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-36" data-testid="condition-values">
        {options.map((o) => (
          <DropdownMenuItem key={o.value} onSelect={() => onChange(o.value)} className="text-xs">
            {o.label}
            <Check className={cn('ml-auto size-3.5', o.value !== value && 'invisible')} />
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** A list condition's values: a summary that opens a searchable multi-pick. */
function Values<F extends string>({
  editor,
  cond,
  path,
  def,
  onChange
}: {
  editor: ConditionEditor<F>
  cond: ConditionOf<F>
  path: Path
  def: RuleField
  onChange: (edit: (values: string[]) => string[]) => void
}): React.JSX.Element {
  const key = `val:${keyOf(path)}`
  const options = editor.rules.options(cond.field)
  const known = new Map(options.map((o) => [o.value, o]))
  // A saved value the menu doesn't offer (a custom status) still shows, and can be unpicked.
  for (const v of cond.values) if (!known.has(v)) known.set(v, { value: v, label: v })
  const all = [...known.values()]
  const picked = all.filter((o) => cond.values.includes(o.value))
  const summary =
    picked.length === 0 ? (
      <span className="text-muted-foreground">Pick…</span>
    ) : picked.length === 1 ? (
      <>
        {picked[0].icon}
        <span className="truncate">{picked[0].label}</span>
      </>
    ) : picked.length === 2 ? (
      <span className="truncate">{picked.map((o) => o.label).join(', ')}</span>
    ) : (
      <span className="truncate">
        {picked.length} {def.plural}
      </span>
    )
  const toggle = (v: string): void =>
    onChange((values) => (values.includes(v) ? values.filter((x) => x !== v) : [...values, v]))
  const none = all.length === 0 ? editor.rules.noOptions?.(cond.field) : null
  return (
    <Popover open={editor.open === key} onOpenChange={(o) => editor.setOpen(o ? key : null)}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`${def.label} values`}
          className={cn(SEG, 'flex-1 justify-start')}
        >
          {summary}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-56 p-0" data-testid="condition-values">
        <Command>
          <CommandInput placeholder={`${def.label}…`} className="h-8 text-xs" />
          <CommandList>
            <CommandEmpty className="py-3 text-center text-xs text-muted-foreground">
              {none ?? 'No matches'}
            </CommandEmpty>
            <CommandGroup>
              {all.map((o) => (
                <CommandItem
                  key={o.value}
                  value={`${o.label} ${o.value}`}
                  onSelect={() => toggle(o.value)}
                  className="text-xs"
                  data-checked={cond.values.includes(o.value)}
                >
                  <Check
                    className={cn('size-3.5', !cond.values.includes(o.value) && 'invisible')}
                  />
                  {o.icon}
                  <span className="truncate">{o.label}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
