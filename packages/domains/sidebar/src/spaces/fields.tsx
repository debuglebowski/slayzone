import type { ReactNode } from 'react'
import { Check } from 'lucide-react'
import {
  buildStatusOptions,
  cn,
  Label,
  PriorityIcon,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch
} from '@slayzone/ui'
import { PRIORITY_LABELS } from '@slayzone/tasks'
import type { TaskListDisplay, TreeOrderBy, TreeOrderDir } from '@slayzone/tabs-state'

/**
 * The controls of a block's settings, and the groups of tree display settings the
 * Projects and Tasks blocks share. Each takes its values and reports changes; the
 * block settings write them into the block.
 */

export const STATUS_OPTIONS = buildStatusOptions(null)
export const PRIORITIES = [1, 2, 3, 4, 5] as const

export function Line({
  label,
  hint,
  children
}: {
  label: string
  hint?: string
  children: ReactNode
}): React.JSX.Element {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
      <span className="text-sm" title={hint}>
        {label}
      </span>
      {children}
    </div>
  )
}

export function Column({
  label,
  hint,
  children
}: {
  label: string
  hint?: string
  children: ReactNode
}): React.JSX.Element {
  return (
    <div className="space-y-1.5">
      <div className="text-sm">
        {label}
        {hint && <span className="ml-2 text-xs text-muted-foreground">{hint}</span>}
      </div>
      <div className="flex flex-wrap gap-1">{children}</div>
    </div>
  )
}

export function SwitchLine({
  id,
  label,
  hint,
  checked,
  onChange
}: {
  id: string
  label: string
  hint?: string
  checked: boolean
  onChange: (v: boolean) => void
}): React.JSX.Element {
  return (
    <div className="flex items-center justify-between gap-3">
      <Label htmlFor={id} className="cursor-pointer text-sm font-normal" title={hint}>
        {label}
      </Label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  )
}

/** A segmented control: one radio button per option. */
export function Seg<T extends string>({
  label,
  value,
  options,
  onChange
}: {
  label: string
  value: T
  options: ReadonlyArray<readonly [T, string]>
  onChange: (v: T) => void
}): React.JSX.Element {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex shrink-0 flex-wrap rounded-md border border-border bg-input/30 p-0.5"
    >
      {options.map(([v, l]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          onClick={() => onChange(v)}
          className={cn(
            'rounded px-2 py-0.5 text-xs transition-colors',
            value === v
              ? 'bg-accent text-accent-foreground'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          {l}
        </button>
      ))}
    </div>
  )
}

/** An on/off chip; a switch to assistive tech, named by `aria`. */
export function Chip({
  label,
  aria,
  icon,
  on,
  onChange
}: {
  label: string
  aria: string
  icon?: ReactNode
  on: boolean
  onChange: (v: boolean) => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={aria}
      onClick={() => onChange(!on)}
      className={cn(
        'inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs transition-colors',
        on
          ? 'border-border bg-accent/60 text-foreground hover:border-foreground/40'
          : 'border-transparent bg-input/30 text-muted-foreground hover:border-border hover:text-foreground'
      )}
    >
      {icon ?? (on ? <Check className="size-3" /> : null)}
      {label}
    </button>
  )
}

/** `list` with `value` added or removed. */
export function toggled<T>(list: readonly T[], value: T, on: boolean): T[] {
  return on ? [...list.filter((v) => v !== value), value] : list.filter((v) => v !== value)
}

export function StatusChips({
  value,
  onChange
}: {
  value: readonly string[]
  onChange: (next: string[]) => void
}): React.JSX.Element {
  return (
    <>
      {STATUS_OPTIONS.map((opt) => {
        const Icon = opt.icon
        const on = value.includes(opt.value)
        return (
          <Chip
            key={opt.value}
            label={opt.label}
            aria={`Status ${opt.label}`}
            icon={<Icon className={cn('size-3.5', on ? opt.iconClass : 'opacity-50')} />}
            on={on}
            onChange={(next) => onChange(toggled(value, opt.value, next))}
          />
        )
      })}
    </>
  )
}

export function PriorityChips({
  value,
  onChange
}: {
  value: readonly number[]
  onChange: (next: number[]) => void
}): React.JSX.Element {
  return (
    <>
      {PRIORITIES.map((p) => {
        const on = value.includes(p)
        return (
          <Chip
            key={p}
            label={PRIORITY_LABELS[p]}
            aria={`Priority ${PRIORITY_LABELS[p]}`}
            icon={<PriorityIcon priority={p} className={cn('size-3.5', !on && 'opacity-50')} />}
            on={on}
            onChange={(next) => onChange(toggled(value, p, next))}
          />
        )
      })}
    </>
  )
}

const ORDER_OPTIONS: ReadonlyArray<readonly [TreeOrderBy, string]> = [
  ['manual', 'Manual'],
  ['priority', 'Priority'],
  ['due_date', 'Due date'],
  ['title', 'Title'],
  ['created', 'Created'],
  ['last_interaction', 'Last interaction']
]

export function OrderFields({
  label,
  hint,
  orderBy,
  orderDir,
  onChange
}: {
  label: string
  hint?: string
  orderBy: TreeOrderBy
  orderDir: TreeOrderDir
  onChange: (orderBy: TreeOrderBy, orderDir: TreeOrderDir) => void
}): React.JSX.Element {
  return (
    <Line label={label} hint={hint}>
      <div className="flex items-center gap-2">
        <Select value={orderBy} onValueChange={(v) => onChange(v as TreeOrderBy, orderDir)}>
          <SelectTrigger
            aria-label={label}
            size="sm"
            className="!h-7 !min-h-0 w-[150px] gap-1 px-2 py-0 text-xs"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ORDER_OPTIONS.map(([v, l]) => (
              <SelectItem key={v} value={v}>
                {l}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Seg<TreeOrderDir>
          label={`${label} direction`}
          value={orderDir}
          onChange={(v) => onChange(orderBy, v)}
          options={[
            ['asc', 'Asc'],
            ['desc', 'Desc']
          ]}
        />
      </div>
    </Line>
  )
}

type DisplayChange = (patch: Partial<TaskListDisplay>) => void

/**
 * Which tasks a filtered list (the project tree, or a Tasks block showing everything)
 * lets through besides its filters: only live agents, open tabs, temporary / blocked /
 * snoozed tasks, sub-tasks.
 */
export function IncludeFields({
  display,
  onChange
}: {
  display: TaskListDisplay
  onChange: DisplayChange
}): React.JSX.Element {
  const subMode = display.treeShowAllSubtasks
    ? 'all'
    : display.treeShowAllUndoneSubtasks
      ? 'undone'
      : 'matching'
  return (
    <>
      <Line label="Tasks" hint="Only tasks with an active agent session (or pinned)">
        <Seg<'all' | 'active'>
          label="Tasks"
          value={display.treeShowOnlyActive ? 'active' : 'all'}
          onChange={(v) => onChange({ treeShowOnlyActive: v === 'active' })}
          options={[
            ['all', 'Everything'],
            ['active', 'Only running agents']
          ]}
        />
      </Line>
      <Line label="Open tabs" hint="Tasks with an open tab, regardless of filters">
        <Seg<'always' | 'filters'>
          label="Open tabs"
          value={display.treeShowAllOpen ? 'always' : 'filters'}
          onChange={(v) => onChange({ treeShowAllOpen: v === 'always' })}
          options={[
            ['always', 'Always show'],
            ['filters', 'Follow filters']
          ]}
        />
      </Line>
      <Column label="Include">
        <Chip
          label="Closed temporary"
          aria="Show closed temporary"
          on={display.treeShowClosedTemporary}
          onChange={(v) => onChange({ treeShowClosedTemporary: v })}
        />
        <Chip
          label="Blocked"
          aria="Show blocked"
          on={display.treeShowBlocked}
          onChange={(v) => onChange({ treeShowBlocked: v })}
        />
        <Chip
          label="Snoozed"
          aria="Show snoozed"
          on={display.treeShowSnoozed}
          onChange={(v) => onChange({ treeShowSnoozed: v })}
        />
        <Chip
          label="Sub-tasks"
          aria="Show sub-tasks"
          on={display.treeShowSubtasks}
          onChange={(v) => onChange({ treeShowSubtasks: v })}
        />
      </Column>
      {display.treeShowSubtasks && (
        <Line label="Sub-tasks of a match" hint="Which descendants of a matching parent show">
          <Seg<'matching' | 'undone' | 'all'>
            label="Sub-tasks of a match"
            value={subMode}
            onChange={(v) =>
              onChange({
                treeShowAllSubtasks: v === 'all',
                treeShowAllUndoneSubtasks: v === 'undone'
              })
            }
            options={[
              ['matching', 'Matching'],
              ['undone', 'All undone'],
              ['all', 'All']
            ]}
          />
        </Line>
      )}
    </>
  )
}

/** Pinned, blocked and temporary tasks in groups of their own; empty groups shown or not. */
export function GroupFields({
  display,
  onChange,
  idPrefix
}: {
  display: TaskListDisplay
  onChange: DisplayChange
  idPrefix: string
}): React.JSX.Element {
  return (
    <>
      <OwnGroupChips display={display} onChange={onChange} />
      <SwitchLine
        id={`${idPrefix}-show-empty-groups`}
        label="Show empty groups"
        hint="Section headers even when the group has no tasks"
        checked={display.treeShowEmptyGroups}
        onChange={(v) => onChange({ treeShowEmptyGroups: v })}
      />
    </>
  )
}

function OwnGroupChips({
  display,
  onChange
}: {
  display: TaskListDisplay
  onChange: DisplayChange
}): React.JSX.Element {
  return (
    <Column label="Own group for">
      <Chip
        label="Pinned"
        aria="Group pinned tasks"
        on={display.treeGroupPinned}
        onChange={(v) => onChange({ treeGroupPinned: v })}
      />
      <Chip
        label="Blocked"
        aria="Group blocked tasks"
        on={display.treeGroupBlocked}
        onChange={(v) => onChange({ treeGroupBlocked: v })}
      />
      <Chip
        label="Temporary"
        aria="Group temporary tasks"
        on={display.treeGroupTemporary}
        onChange={(v) => onChange({ treeGroupTemporary: v })}
      />
    </Column>
  )
}

/** What each row shows (`extra`: a Tasks block's status line and reason chips). */
export function RowFields({
  display,
  onChange,
  extra
}: {
  display: TaskListDisplay
  onChange: DisplayChange
  extra?: ReactNode
}): React.JSX.Element {
  return (
    <>
      <Column label="Show on each row">
        {extra}
        <Chip
          label="Status"
          aria="Show status"
          on={display.treeShowStatus}
          onChange={(v) => onChange({ treeShowStatus: v })}
        />
        <Chip
          label="Priority"
          aria="Show priority"
          on={display.treeShowPriority}
          onChange={(v) => onChange({ treeShowPriority: v })}
        />
        <Chip
          label="Worktree"
          aria="Show worktree"
          on={display.treeShowWorktree}
          onChange={(v) => onChange({ treeShowWorktree: v })}
        />
        <Chip
          label="Computer"
          aria="Show computer"
          on={display.treeShowComputer}
          onChange={(v) => onChange({ treeShowComputer: v })}
        />
        <Chip
          label="Tags"
          aria="Show tags"
          on={display.treeShowTags}
          onChange={(v) => onChange({ treeShowTags: v })}
        />
        <Chip
          label="Blocked"
          aria="Show blocked badge"
          on={display.treeShowBlockedBadge}
          onChange={(v) => onChange({ treeShowBlockedBadge: v })}
        />
      </Column>
      <Line label="Completed tasks">
        <Seg<'cross' | 'normal'>
          label="Completed tasks"
          value={display.treeCrossOutDone ? 'cross' : 'normal'}
          onChange={(v) => onChange({ treeCrossOutDone: v === 'cross' })}
          options={[
            ['cross', 'Crossed out'],
            ['normal', 'Normal']
          ]}
        />
      </Line>
    </>
  )
}
