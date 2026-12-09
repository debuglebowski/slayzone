import { useState, type ReactNode } from 'react'
import { ArrowDownWideNarrow, ArrowUpNarrowWide, ChevronRight } from 'lucide-react'
import {
  buildStatusOptions,
  cn,
  Label,
  MultiSelect,
  PriorityIcon,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch
} from '@slayzone/ui'
import { PRIORITY_LABELS } from '@slayzone/tasks'
import type { TaskListDisplay, TreeDisplay, TreeOrderBy, TreeOrderDir } from '@slayzone/tabs-state'
import { InfoIcon, type ExplainerKey } from './Explainer'

/**
 * The controls of a block's settings, and the groups of tree display settings the
 * Projects and Tasks blocks share. Each takes its values and reports changes; the
 * block settings write them into the block.
 */

export const STATUS_OPTIONS = buildStatusOptions(null)
export const PRIORITIES = [1, 2, 3, 4, 5] as const

/** The width of every setting's control, so the controls line up in one column. */
const CONTROL = 'w-[210px]'

/**
 * A rule between settings groups runs the full width of the popover: it bleeds through
 * the popover's padding, `--settings-px` (PopoverContent's p-4 unless the popover says
 * otherwise), and pads its content back in.
 */
export const FULL_BLEED = '-mx-[var(--settings-px,1rem)] px-[var(--settings-px,1rem)]'

/**
 * A titled group of settings that folds: the title toggles it; folded, the header shows
 * `summary` (what the settings are set to), open, `action` (e.g. "+ Add condition").
 * A full-width rule above every group but the first.
 */
export function Section({
  title,
  info,
  summary,
  action,
  defaultOpen = true,
  children
}: {
  title: string
  info?: ExplainerKey
  summary?: ReactNode
  action?: ReactNode
  defaultOpen?: boolean
  children: ReactNode
}): React.JSX.Element {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <section
      data-testid={`settings-section-${title}`}
      data-open={open}
      className={cn(
        FULL_BLEED,
        'mt-1.5 border-border border-t pt-1.5 first:mt-0 first:border-t-0 first:pt-0'
      )}
    >
      <div className="flex h-8 items-center gap-2 pl-1.5">
        <span className="flex min-w-0 items-center">
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
            className="relative flex items-center text-[12.5px] font-semibold text-foreground outline-none focus-visible:underline"
          >
            <ChevronRight
              aria-hidden
              className={cn(
                'absolute -left-4 size-3 text-muted-foreground transition-transform duration-150',
                open && 'rotate-90'
              )}
            />
            {title}
          </button>
          {info && <InfoIcon k={info} />}
        </span>
        <span className="min-w-0 flex-1" />
        {open
          ? action
          : summary && (
              <span className="min-w-0 truncate text-xs text-muted-foreground">{summary}</span>
            )}
      </div>
      {open && <div className="space-y-0.5 pb-1.5 pl-1.5">{children}</div>}
    </section>
  )
}

/**
 * One setting: its label on the left, its control in the fixed column on the right,
 * filling it (a switch sits at the column's end).
 */
export function Line({
  label,
  hint,
  info,
  htmlFor,
  children
}: {
  label: string
  hint?: string
  /** The setting's explainer, behind an info icon after the label. */
  info?: ExplainerKey
  /** The control's id, when it is a switch or input the label should name. */
  htmlFor?: string
  children: ReactNode
}): React.JSX.Element {
  return (
    <div className="flex min-h-9 items-center justify-between gap-3">
      <span className="flex min-w-0 items-center">
        <Label
          htmlFor={htmlFor}
          title={hint}
          className={cn('min-w-0 text-sm font-normal', htmlFor && 'cursor-pointer')}
        >
          {label}
        </Label>
        {info && <InfoIcon k={info} />}
      </span>
      <div className={cn(CONTROL, 'flex shrink-0 justify-end')}>{children}</div>
    </div>
  )
}

/** An on/off setting: a Line with a switch. */
export function SwitchLine({
  id,
  label,
  hint,
  info,
  checked,
  onChange
}: {
  id: string
  label: string
  hint?: string
  info?: ExplainerKey
  checked: boolean
  onChange: (v: boolean) => void
}): React.JSX.Element {
  return (
    <Line label={label} hint={hint} info={info} htmlFor={id}>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </Line>
  )
}

/** A one-of-many setting as a select, filling the control column. */
export function ChoiceSelect<T extends string>({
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
    <Select value={value} onValueChange={(v) => onChange(v as T)}>
      <SelectTrigger aria-label={label} size="sm" className="w-full text-xs">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map(([v, l]) => (
          <SelectItem key={v} value={v}>
            {l}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** A segmented control: one radio button per option. */
export function Seg<T extends string>({
  label,
  value,
  options,
  onChange,
  fill = false
}: {
  label: string
  value: T
  options: ReadonlyArray<readonly [T, string]>
  onChange: (v: T) => void
  /** Fill the width, the options sharing it (a setting's control column). */
  fill?: boolean
}): React.JSX.Element {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn(
        'shrink-0 rounded-md border border-border bg-input/30 p-0.5',
        fill ? 'flex w-full' : 'inline-flex flex-wrap'
      )}
    >
      {options.map(([v, l]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          onClick={() => onChange(v)}
          className={cn(
            'rounded px-2 py-0.5 text-xs whitespace-nowrap transition-colors',
            fill && 'flex-1',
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
export function StatusSelect({
  value,
  onChange,
  emptyLabel = 'Any'
}: {
  value: readonly string[]
  onChange: (next: string[]) => void
  emptyLabel?: string
}): React.JSX.Element {
  return (
    <MultiSelect
      className="w-full max-w-none"
      label="Statuses"
      emptyLabel={emptyLabel}
      value={value}
      onChange={onChange}
      options={STATUS_OPTIONS.map((opt) => {
        const Icon = opt.icon
        return {
          value: opt.value,
          label: opt.label,
          ariaLabel: `Status ${opt.label}`,
          icon: <Icon className={cn('size-3.5', opt.iconClass)} />
        }
      })}
    />
  )
}

export function PrioritySelect({
  value,
  onChange
}: {
  value: readonly number[]
  onChange: (next: number[]) => void
}): React.JSX.Element {
  return (
    <MultiSelect
      className="w-full max-w-none"
      label="Priorities"
      emptyLabel="Any"
      value={value}
      onChange={onChange}
      options={PRIORITIES.map((p) => ({
        value: p,
        label: PRIORITY_LABELS[p],
        ariaLabel: `Priority ${PRIORITY_LABELS[p]}`,
        icon: <PriorityIcon priority={p} className="size-3.5" />
      }))}
    />
  )
}

/** A boolean setting offered as one option of a FlagSelect. */
export interface Flag {
  key: string
  label: string
  /** The option's accessible name ("Show blocked"). */
  aria: string
  on: boolean
}

/**
 * Several on/off settings as one multi-select: each option is a setting, picked = on.
 * `onChange` gets the flags that changed, by key.
 */
export function FlagSelect({
  label,
  flags,
  onChange
}: {
  label: string
  flags: readonly Flag[]
  onChange: (next: Record<string, boolean>) => void
}): React.JSX.Element {
  return (
    <MultiSelect
      className="w-full max-w-none"
      label={label}
      value={flags.filter((f) => f.on).map((f) => f.key)}
      options={flags.map((f) => ({ value: f.key, label: f.label, ariaLabel: f.aria }))}
      // Only the flag that flipped: the others are left as they are.
      onChange={(picked) =>
        onChange(
          Object.fromEntries(
            flags.filter((f) => picked.includes(f.key) !== f.on).map((f) => [f.key, !f.on])
          )
        )
      }
    />
  )
}

/** Flags that are display settings: `key` is the display field. */
const displayFlags = <D extends object>(
  display: D,
  list: ReadonlyArray<readonly [keyof D & string, string, string]>
): Flag[] => list.map(([key, label, aria]) => ({ key, label, aria, on: display[key] === true }))

const ORDER_OPTIONS: ReadonlyArray<readonly [TreeOrderBy, string]> = [
  ['manual', 'Manual'],
  ['priority', 'Priority'],
  ['due_date', 'Due date'],
  ['title', 'Title'],
  ['created', 'Created'],
  ['last_interaction', 'Last interaction']
]

export function OrderFields<T extends string = TreeOrderBy>({
  label,
  hint,
  info,
  orderBy,
  orderDir,
  options = ORDER_OPTIONS as unknown as ReadonlyArray<readonly [T, string]>,
  onChange
}: {
  label: string
  hint?: string
  info?: ExplainerKey
  orderBy: T
  orderDir: TreeOrderDir
  options?: ReadonlyArray<readonly [T, string]>
  onChange: (orderBy: T, orderDir: TreeOrderDir) => void
}): React.JSX.Element {
  return (
    <Line label={label} hint={hint} info={info}>
      <div className="flex w-full items-center gap-1.5">
        <Select value={orderBy} onValueChange={(v) => onChange(v as T, orderDir)}>
          <SelectTrigger aria-label={label} size="sm" className="min-w-0 flex-1 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {options.map(([v, l]) => (
              <SelectItem key={v} value={v}>
                {l}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <DirectionToggle
          label={`${label} direction`}
          value={orderDir}
          onChange={(dir) => onChange(orderBy, dir)}
        />
      </div>
    </Line>
  )
}

/** Ascending / descending as one icon button that flips it. */
export function DirectionToggle({
  label,
  value,
  onChange
}: {
  label: string
  value: TreeOrderDir
  onChange: (dir: TreeOrderDir) => void
}): React.JSX.Element {
  const asc = value === 'asc'
  const Icon = asc ? ArrowUpNarrowWide : ArrowDownWideNarrow
  return (
    <button
      type="button"
      aria-label={label}
      title={asc ? 'Ascending' : 'Descending'}
      data-dir={value}
      onClick={() => onChange(asc ? 'desc' : 'asc')}
      className="grid size-8 shrink-0 place-items-center rounded-md border border-input text-foreground transition-colors hover:bg-accent dark:bg-input/30 dark:hover:bg-input/50"
    >
      <Icon className="size-4" />
    </button>
  )
}

type DisplayChange = (patch: Partial<TaskListDisplay>) => void

/** The project tree's inclusion flags (a Tasks block says this with its conditions). */
type IncludeDisplay = Pick<
  TreeDisplay,
  | 'treeShowOnlyActive'
  | 'treeShowAllOpen'
  | 'treeShowClosedTemporary'
  | 'treeShowBlocked'
  | 'treeShowSnoozed'
  | 'treeShowSubtasks'
  | 'treeShowAllSubtasks'
  | 'treeShowAllUndoneSubtasks'
>

/**
 * Which tasks the project tree lets through besides its filters: only live agents, open
 * tabs, temporary / blocked / snoozed tasks, sub-tasks.
 */
export function IncludeFields({
  display,
  onChange,
  idPrefix
}: {
  display: IncludeDisplay
  onChange: (patch: Partial<IncludeDisplay>) => void
  /** Makes the switches' ids unique (the block's id). */
  idPrefix: string
}): React.JSX.Element {
  const subMode = display.treeShowAllSubtasks
    ? 'all'
    : display.treeShowAllUndoneSubtasks
      ? 'undone'
      : 'matching'
  return (
    <>
      <SwitchLine
        id={`${idPrefix}-only-active`}
        label="Only with a running agent"
        hint="Hides every task without a running agent; pinned tasks and open tabs still show"
        checked={display.treeShowOnlyActive}
        onChange={(treeShowOnlyActive) => onChange({ treeShowOnlyActive })}
      />
      <SwitchLine
        id={`${idPrefix}-all-open`}
        label="Always show open tabs"
        hint="A task with an open tab shows even when the status, blocked, snoozed or temporary filters would hide it (priority still applies)"
        checked={display.treeShowAllOpen}
        onChange={(treeShowAllOpen) => onChange({ treeShowAllOpen })}
      />
      <Line label="Also show" hint="Hidden unless picked here">
        <FlagSelect
          label="Also show"
          flags={displayFlags(display, [
            ['treeShowClosedTemporary', 'Closed temporary', 'Show closed temporary'],
            ['treeShowBlocked', 'Blocked', 'Show blocked'],
            ['treeShowSnoozed', 'Snoozed', 'Show snoozed'],
            ['treeShowSubtasks', 'Sub-tasks', 'Show sub-tasks']
          ])}
          onChange={onChange}
        />
      </Line>
      {display.treeShowSubtasks && (
        <Line
          label="Sub-tasks shown"
          hint="When a parent matches, which of its sub-tasks show with it"
        >
          <ChoiceSelect<'matching' | 'undone' | 'all'>
            label="Sub-tasks shown"
            value={subMode}
            onChange={(v) =>
              onChange({
                treeShowAllSubtasks: v === 'all',
                treeShowAllUndoneSubtasks: v === 'undone'
              })
            }
            options={[
              ['matching', 'Matching the filters'],
              ['undone', 'Not done'],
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
  idPrefix,
  emptyGroups = true
}: {
  display: TaskListDisplay
  onChange: DisplayChange
  idPrefix: string
  /** Offer "Show empty groups" (only status and priority groupings have every group). */
  emptyGroups?: boolean
}): React.JSX.Element {
  return (
    <>
      <SeparateGroupsField display={display} onChange={onChange} />
      {emptyGroups && (
        <SwitchLine
          id={`${idPrefix}-show-empty-groups`}
          label="Show empty groups"
          info="emptyGroups"
          checked={display.treeShowEmptyGroups}
          onChange={(v) => onChange({ treeShowEmptyGroups: v })}
        />
      )}
    </>
  )
}

function SeparateGroupsField({
  display,
  onChange
}: {
  display: TaskListDisplay
  onChange: DisplayChange
}): React.JSX.Element {
  return (
    <Line label="Own group for" info="own">
      <FlagSelect
        label="Own group for"
        flags={displayFlags(display, [
          ['treeGroupPinned', 'Pinned', 'Group pinned tasks'],
          ['treeGroupBlocked', 'Blocked', 'Group blocked tasks'],
          ['treeGroupSnoozed', 'Snoozed', 'Group snoozed tasks'],
          ['treeGroupTemporary', 'Temporary', 'Group temporary tasks']
        ])}
        onChange={onChange}
      />
    </Line>
  )
}

/** What each row shows (`extra`: a Tasks block's status line and reason, ahead of the rest). */
export function RowFields({
  display,
  onChange,
  idPrefix,
  extra
}: {
  display: TaskListDisplay
  onChange: DisplayChange
  /** Makes the switch's id unique (the block's id). */
  idPrefix: string
  extra?: { flags: readonly Flag[]; onChange: (next: Record<string, boolean>) => void }
}): React.JSX.Element {
  const own = displayFlags(display, [
    ['treeShowStatus', 'Status', 'Show status'],
    ['treeShowPriority', 'Priority', 'Show priority'],
    ['treeShowWorktree', 'Worktree', 'Show worktree'],
    ['treeShowComputer', 'Computer', 'Show computer'],
    ['treeShowTags', 'Tags', 'Show tags'],
    ['treeShowBlockedBadge', 'Blocked', 'Show blocked badge']
  ])
  const extraKeys = new Set(extra?.flags.map((f) => f.key))
  return (
    <>
      <Line label="Row details" info="rows">
        <FlagSelect
          label="Row details"
          flags={[...(extra?.flags ?? []), ...own]}
          onChange={(next) => {
            const pick = (keep: (k: string) => boolean) =>
              Object.fromEntries(Object.entries(next).filter(([k]) => keep(k)))
            const forExtra = pick((k) => extraKeys.has(k))
            const forDisplay = pick((k) => !extraKeys.has(k))
            if (extra && Object.keys(forExtra).length > 0) extra.onChange(forExtra)
            if (Object.keys(forDisplay).length > 0) onChange(forDisplay)
          }}
        />
      </Line>
      <SwitchLine
        id={`${idPrefix}-cross-out`}
        label="Strike through done"
        info="crossOut"
        checked={display.treeCrossOutDone}
        onChange={(treeCrossOutDone) => onChange({ treeCrossOutDone })}
      />
    </>
  )
}
