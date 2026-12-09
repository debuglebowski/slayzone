import { useState, type ReactNode } from 'react'
import {
  Activity,
  AlarmClock,
  AppWindow,
  Ban,
  Bot,
  Box,
  Check,
  CirclePlus,
  CircleCheck,
  Contrast,
  Filter,
  Hourglass,
  Parentheses,
  Pin,
  Plus,
  SignalHigh,
  Tag,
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
  PopoverTrigger,
  PriorityIcon,
  buildStatusOptions
} from '@slayzone/ui'
import { PRIORITY_LABELS } from '@slayzone/tasks'
import {
  ACTIVE_PROJECTS,
  CONDITION_FIELDS,
  condition,
  isConditionGroup,
  isListField,
  type ConditionField,
  type ConditionGroup,
  type ConditionNode,
  type TaskCondition
} from '@slayzone/tabs-state'
import type { Project } from '@slayzone/projects-contracts'
import { AGENT_BUCKETS } from '../views/taskLists'

const STATUS_OPTIONS = buildStatusOptions(null)
const PRIORITIES = [1, 2, 3, 4, 5] as const

/**
 * A Tasks or Projects block's conditions, edited: each condition a chip (field · is / is not ·
 * values · ×), joined by "and" / "or"; a group of conditions sits in a panel of its own,
 * one level under the top. `useConditionEditor` holds which menu is open, so the
 * section's "+ Add condition" (in its header) and the chips share it: adding a list
 * condition opens its values.
 */

interface FieldDef {
  label: string
  icon: LucideIcon
  /** A list field's values, counted ("3 statuses"). */
  plural?: string
  /** A flag field's two states ("Is pinned", "Is not pinned"). */
  flag?: readonly [string, string]
}

const FIELDS: Record<ConditionField, FieldDef> = {
  project: { label: 'Project', icon: Box, plural: 'projects' },
  status: { label: 'Task status', icon: Contrast, plural: 'statuses' },
  priority: { label: 'Priority', icon: SignalHigh, plural: 'priorities' },
  tags: { label: 'Tags', icon: Tag, plural: 'tags' },
  agent: { label: 'Agent status', icon: Bot, plural: 'states' },
  done: { label: 'Done', icon: CircleCheck, flag: ['Is done', 'Is not done'] },
  pinned: { label: 'Pinned', icon: Pin, flag: ['Is pinned', 'Is not pinned'] },
  open: {
    label: 'Open in a tab',
    icon: AppWindow,
    flag: ['Is open in a tab', 'Is not open in a tab']
  },
  blocked: { label: 'Blocked', icon: Ban, flag: ['Is blocked', 'Is not blocked'] },
  snoozed: { label: 'Snoozed', icon: AlarmClock, flag: ['Is snoozed', 'Is not snoozed'] },
  temporary: { label: 'Temporary', icon: Hourglass, flag: ['Is temporary', 'Is not temporary'] },
  live: { label: 'Live agent', icon: Activity, flag: ['Has a live agent', 'Has no live agent'] }
}

export interface ConditionData {
  projects: readonly Project[]
  tags: ReadonlyArray<{ id: string; name: string; color: string }>
}

interface ValueOption {
  value: string
  label: string
  icon?: ReactNode
}

const dot = (color: string): ReactNode => (
  <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
)

function valueOptions(field: ConditionField, data: ConditionData): ValueOption[] {
  switch (field) {
    case 'project':
      return [
        { value: ACTIVE_PROJECTS, label: 'Active & starred' },
        ...[...data.projects]
          .sort((a, b) =>
            a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true })
          )
          .map((p) => ({ value: p.id, label: p.name, icon: dot(p.color) }))
      ]
    case 'status':
      return STATUS_OPTIONS.map((o) => {
        const Icon = o.icon
        return {
          value: o.value,
          label: o.label,
          icon: <Icon className={cn('size-3.5', o.iconClass)} />
        }
      })
    case 'priority':
      return PRIORITIES.map((p) => ({
        value: String(p),
        label: PRIORITY_LABELS[p],
        icon: <PriorityIcon priority={p} className="size-3.5" />
      }))
    case 'tags':
      return data.tags.map((t) => ({ value: t.id, label: t.name, icon: dot(t.color) }))
    case 'agent':
      return AGENT_BUCKETS.map((b) => ({ value: b.key, label: b.label }))
    default:
      return []
  }
}

/** Where a node sits: its index in the top group, then in its group. */
type Path = readonly number[]
const keyOf = (path: Path): string => path.join('.')

/** The tree with the node at `path` replaced by `f`'s result (null: removed). */
function editAt(
  group: ConditionGroup,
  path: Path,
  f: (node: ConditionNode) => ConditionNode | null
): ConditionGroup {
  const [i, ...rest] = path
  const items = group.items.flatMap((node, j) => {
    if (j !== i) return [node]
    const next = rest.length === 0 ? f(node) : isConditionGroup(node) ? editAt(node, rest, f) : node
    return next ? [next] : []
  })
  return { ...group, items }
}

/** The tree with the group at `path` ([] = the top) replaced by `f`'s result. */
function editGroup(
  group: ConditionGroup,
  path: Path,
  f: (g: ConditionGroup) => ConditionGroup
): ConditionGroup {
  if (path.length === 0) return f(group)
  return editAt(group, path, (node) => (isConditionGroup(node) ? f(node) : node))
}

export interface ConditionEditor {
  value: ConditionGroup
  onChange: (next: ConditionGroup) => void
  data: ConditionData
  /** The open menu: `add:<group path>` or `val:<condition path>`. */
  open: string | null
  setOpen: (key: string | null) => void
}

export function useConditionEditor(
  value: ConditionGroup,
  onChange: (next: ConditionGroup) => void,
  data: ConditionData
): ConditionEditor {
  const [open, setOpen] = useState<string | null>(null)
  return { value, onChange, data, open, setOpen }
}

/** Adds `node` to the group at `groupPath`; a list condition then opens its values. */
function add(editor: ConditionEditor, groupPath: Path, node: ConditionNode): void {
  let at = 0
  editor.onChange(
    editGroup(editor.value, groupPath, (g) => {
      at = g.items.length
      return { ...g, items: [...g.items, node] }
    })
  )
  const path = [...groupPath, at]
  if (isConditionGroup(node)) editor.setOpen(`add:${keyOf(path)}`)
  else if (isListField(node.field)) editor.setOpen(`val:${keyOf(path)}`)
  else editor.setOpen(null)
}

/** "+ Add condition": a searchable menu of fields (and, at the top, a group). */
export function AddCondition({
  editor,
  groupPath = [],
  variant = 'text'
}: {
  editor: ConditionEditor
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
              {CONDITION_FIELDS.map((field) => {
                const def = FIELDS[field]
                const Icon = def.icon
                return (
                  <CommandItem
                    key={field}
                    value={def.label}
                    onSelect={() => add(editor, groupPath, condition(field))}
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

/** The conditions, or (none) a card saying every task shows. */
export function ConditionBuilder({ editor }: { editor: ConditionEditor }): React.JSX.Element {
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
          <span className="block text-[13px] text-foreground">Showing every task</span>
          <span className="block text-xs text-muted-foreground">
            Add one to show only the tasks that match
          </span>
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
function Rows({
  editor,
  group,
  path
}: {
  editor: ConditionEditor
  group: ConditionGroup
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
function Join({
  editor,
  group,
  path
}: {
  editor: ConditionEditor
  group: ConditionGroup
  path: Path
}): React.JSX.Element {
  const set = (op: 'and' | 'or'): void =>
    editor.onChange(editGroup(editor.value, path, (g) => ({ ...g, op })))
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
function GroupPanel({
  editor,
  group,
  path
}: {
  editor: ConditionEditor
  group: ConditionGroup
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
          onClick={() => editor.onChange(editAt(editor.value, path, () => null))}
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

/** One condition: field · is / is not · values · ×; a flag: "Is pinned" · ×. */
function Chip({
  editor,
  cond,
  path,
  nested
}: {
  editor: ConditionEditor
  cond: TaskCondition
  path: Path
  /** Inside a group's panel (sits on the popover's colour). */
  nested: boolean
}): React.JSX.Element {
  const def = FIELDS[cond.field]
  const Icon = def.icon
  const set = (patch: Partial<TaskCondition>): void =>
    editor.onChange(editAt(editor.value, path, (n) => ({ ...(n as TaskCondition), ...patch })))
  const remove = (): void => editor.onChange(editAt(editor.value, path, () => null))
  const many = cond.values.length > 1
  const opLabel = (op: 'is' | 'not'): string =>
    def.flag
      ? def.flag[op === 'is' ? 0 : 1]
      : op === 'is'
        ? many
          ? 'is any of'
          : 'is'
        : many
          ? 'is none of'
          : 'is not'
  const opMenu = (trigger: ReactNode): ReactNode => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-36">
        {(['is', 'not'] as const).map((op) => (
          <DropdownMenuItem key={op} onSelect={() => set({ op })} className="text-xs">
            {opLabel(op)}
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
      {def.flag ? (
        opMenu(
          <button type="button" aria-label={`${def.label} condition`} className={cn(SEG, 'flex-1')}>
            <Icon className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{opLabel(cond.op)}</span>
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
              {opLabel(cond.op)}
            </button>
          )}
          <Values
            editor={editor}
            cond={cond}
            path={path}
            def={def}
            onChange={(values) => set({ values })}
          />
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

/** A list condition's values: a summary that opens a searchable multi-pick. */
function Values({
  editor,
  cond,
  path,
  def,
  onChange
}: {
  editor: ConditionEditor
  cond: TaskCondition
  path: Path
  def: FieldDef
  onChange: (values: string[]) => void
}): React.JSX.Element {
  const key = `val:${keyOf(path)}`
  const options = valueOptions(cond.field, editor.data)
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
    onChange(cond.values.includes(v) ? cond.values.filter((x) => x !== v) : [...cond.values, v])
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
              {cond.field === 'tags' && all.length === 0 ? 'No tags yet' : 'No matches'}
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
