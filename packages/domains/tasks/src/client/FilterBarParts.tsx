import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { ListFilter, SlidersHorizontal, UserRound } from 'lucide-react'
import type { Tag } from '@slayzone/tags/shared'
import { resolveColumns, type ColumnConfig } from '@slayzone/projects-contracts'
import { useProjectPeople, useSharingStatus } from '@slayzone/projects/client'
import {
  Button,
  Label,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch
} from '@slayzone/ui'
import { useTrack } from '@slayzone/telemetry/client'
import type { AssigneeFilter, DueDateRange, FilterState, SortKey, ViewConfig } from './FilterState'
import { sameAssigneeFilter } from './FilterState'

/**
 * The board's Filter and Display controls, as parts: the Home board composes them over
 * its per-project filter (`FilterBarB`), a view's Tasks panel over its own state with
 * more modes, groupings and sections (docs/plans/spaces-and-views.md). One look, one
 * behaviour, two compositions.
 */

/** The filters every board shares. */
export type BoardFilters = Pick<FilterState, 'priority' | 'dueDateRange' | 'tagIds' | 'assignee'>

/** A display mode's settings, with whatever groupings the board offers. */
export type BoardDisplayConfig<G extends string> = Omit<ViewConfig, 'groupBy'> & { groupBy: G }

const PRIORITY_OPTIONS = [
  { value: '1', label: 'Urgent' },
  { value: '2', label: 'High' },
  { value: '3', label: 'Medium' },
  { value: '4', label: 'Low' },
  { value: '5', label: 'None' }
]

const DUE_DATE_OPTIONS: { value: DueDateRange; label: string }[] = [
  { value: 'overdue', label: 'Overdue' },
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'This Week' },
  { value: 'later', label: 'Later' }
]

export const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: 'manual', label: 'Manual' },
  { value: 'priority', label: 'Priority' },
  { value: 'due_date', label: 'Due date' },
  { value: 'title', label: 'Title' },
  { value: 'created', label: 'Newest first' }
]

const PILL = 'px-2.5 py-1 text-xs font-medium rounded-md transition-colors'
const PILL_ON = 'bg-foreground text-background'
const PILL_OFF =
  'border border-border/50 text-muted-foreground hover:text-foreground hover:bg-accent'

/** A pill of a Filter section: on, or a quiet outline. */
export function FilterPill({
  active,
  onClick,
  className,
  testId,
  children
}: {
  active: boolean
  onClick: () => void
  className?: string
  testId?: string
  children: ReactNode
}): React.JSX.Element {
  return (
    <button
      className={`${className ?? PILL} ${active ? PILL_ON : PILL_OFF}`}
      data-testid={testId}
      aria-pressed={testId ? active : undefined}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

/** A Filter popover section: a small caps label over its controls. */
export function FilterSection({
  label,
  testId,
  children
}: {
  label: string
  testId?: string
  children: ReactNode
}): React.JSX.Element {
  return (
    <div className="space-y-1.5" data-testid={testId}>
      <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">
        {label}
      </span>
      {children}
    </div>
  )
}

/**
 * Assigned to me and the Filter popover: priority, due date, tags and (a hub with
 * login) assignee, then `extra` sections. `extraCount` adds to the count on the button;
 * Reset also calls `onResetExtra`.
 */
export function BoardFilterControls({
  filters,
  onChange,
  tags,
  projectId,
  extraBefore,
  extraCount = 0,
  onResetExtra
}: {
  filters: BoardFilters
  onChange: (patch: Partial<BoardFilters>) => void
  tags: Tag[]
  /** The board's project: whose people the assignee filter lists. */
  projectId?: string | null
  /** Sections above the shared ones (a board across projects: Project). */
  extraBefore?: ReactNode
  extraCount?: number
  onResetExtra?: () => void
}): React.JSX.Element {
  const { track } = useTrack()
  // Assigning needs people: only a hub with login has them (`applyFilters` agrees).
  const sharing = useSharingStatus()
  const { people } = useProjectPeople(projectId, sharing.enabled)
  const assignee = filters.assignee ?? 'all'
  const assigneeActive = sharing.enabled && assignee !== 'all'
  const activeFilterCount =
    (filters.priority !== null ? 1 : 0) +
    (filters.dueDateRange !== 'all' ? 1 : 0) +
    (filters.tagIds.length > 0 ? 1 : 0) +
    (assigneeActive ? 1 : 0) +
    extraCount
  const assigneeOptions: { value: AssigneeFilter; label: string }[] = [
    { value: 'me', label: 'Me' },
    { value: 'unassigned', label: 'Unassigned' },
    ...people
      .filter((p) => p.id !== sharing.userId)
      .map((p) => ({ value: { userId: p.id }, label: p.name || p.email }))
  ]
  const setAssignee = (next: AssigneeFilter): void => {
    track('filter_applied', { type: 'assignee' })
    onChange({ assignee: next })
  }
  const mineOnly = sharing.enabled && assignee === 'me'

  return (
    <>
      {/* ──────── Assigned to me ──────── */}
      {sharing.enabled && (
        <Button
          variant="ghost"
          size="sm"
          aria-pressed={mineOnly}
          data-testid="filter-assigned-to-me"
          className={`h-7 gap-1.5 px-2 text-xs font-medium ${mineOnly ? 'bg-accent text-foreground' : 'text-muted-foreground'}`}
          onClick={() => setAssignee(mineOnly ? 'all' : 'me')}
        >
          <UserRound className="size-3.5" />
          Assigned to me
        </Button>
      )}

      {/* ──────── Filter Popover ──────── */}
      <Popover>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            data-testid="board-filter"
            className={`h-7 gap-1.5 px-2 text-xs font-medium ${activeFilterCount > 0 ? 'text-foreground' : 'text-muted-foreground'}`}
          >
            <ListFilter className="size-3.5" />
            Filter
            {activeFilterCount > 0 && (
              <span className="flex size-4 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground">
                {activeFilterCount}
              </span>
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-3" align="end">
          <div className="space-y-3">
            {extraBefore}
            {/* Priority — multi-select pills */}
            <FilterSection label="Priority">
              <div className="flex gap-1.5">
                {PRIORITY_OPTIONS.map((opt) => {
                  const isActive = filters.priority === parseInt(opt.value, 10)
                  return (
                    <FilterPill
                      key={opt.value}
                      active={isActive}
                      onClick={() => {
                        track('filter_applied', { type: 'priority' })
                        onChange({ priority: isActive ? null : parseInt(opt.value, 10) })
                      }}
                    >
                      {opt.label}
                    </FilterPill>
                  )
                })}
              </div>
            </FilterSection>

            {/* Due date — pills */}
            <FilterSection label="Due date">
              <div className="flex gap-1.5">
                {DUE_DATE_OPTIONS.map((opt) => {
                  const isActive = filters.dueDateRange === opt.value
                  return (
                    <FilterPill
                      key={opt.value}
                      active={isActive}
                      onClick={() => {
                        track('filter_applied', { type: 'due_date' })
                        onChange({ dueDateRange: isActive ? 'all' : opt.value })
                      }}
                    >
                      {opt.label}
                    </FilterPill>
                  )
                })}
              </div>
            </FilterSection>

            {/* Tags — toggle pills */}
            {tags.length > 0 && (
              <FilterSection label="Tags">
                <div className="flex gap-1.5">
                  {tags.map((tag) => {
                    const isActive = filters.tagIds.includes(tag.id)
                    return (
                      <FilterPill
                        key={tag.id}
                        active={isActive}
                        className="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors"
                        onClick={() => {
                          track('filter_applied', { type: 'tag' })
                          const tagIds = isActive
                            ? filters.tagIds.filter((id) => id !== tag.id)
                            : [...filters.tagIds, tag.id]
                          onChange({ tagIds })
                        }}
                      >
                        <span
                          className="size-2 rounded-full flex-shrink-0"
                          style={{ backgroundColor: tag.color }}
                        />
                        {tag.name}
                      </FilterPill>
                    )
                  })}
                </div>
              </FilterSection>
            )}

            {/* Assignee — pills (a hub with login only) */}
            {sharing.enabled && (
              <FilterSection label="Assignee" testId="filter-assignee">
                <div className="flex flex-wrap gap-1.5">
                  {assigneeOptions.map((opt) => {
                    const isActive = sameAssigneeFilter(assignee, opt.value)
                    return (
                      <FilterPill
                        key={typeof opt.value === 'string' ? opt.value : `user:${opt.value.userId}`}
                        active={isActive}
                        onClick={() => setAssignee(isActive ? 'all' : opt.value)}
                      >
                        {opt.label}
                      </FilterPill>
                    )
                  })}
                </div>
              </FilterSection>
            )}

            {/* Reset */}
            {activeFilterCount > 0 && (
              <>
                <div className="h-px bg-border" />
                <button
                  className="text-xs text-muted-foreground hover:text-foreground transition-colors"
                  onClick={() => {
                    onChange({ priority: null, dueDateRange: 'all', tagIds: [], assignee: 'all' })
                    onResetExtra?.()
                  }}
                >
                  Reset filters
                </button>
              </>
            )}
          </div>
        </PopoverContent>
      </Popover>
    </>
  )
}

/** A label and a select, as the Display popover lays them out. */
export function DisplaySelectRow<V extends string>({
  label,
  value,
  options,
  onChange,
  testId
}: {
  label: string
  value: V
  options: readonly { value: V; label: string }[]
  onChange: (v: V) => void
  testId?: string
}): React.JSX.Element {
  return (
    <div className="flex items-center justify-between">
      <Label className="text-sm">{label}</Label>
      <Select value={value} onValueChange={(v) => onChange(v as V)}>
        <SelectTrigger size="sm" className="h-7 w-30 text-xs" data-testid={testId}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((opt) => (
            <SelectItem key={opt.value} value={opt.value}>
              {opt.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

function DisplaySwitchRow({
  id,
  label,
  checked,
  onChange
}: {
  id: string
  label: string
  checked: boolean
  onChange: (v: boolean) => void
}): React.JSX.Element {
  return (
    <div className="flex items-center justify-between">
      <Label htmlFor={id} className="text-sm cursor-pointer">
        {label}
      </Label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  )
}

/** A Display popover section: a small caps title over its rows. */
export function DisplaySection({
  title,
  children
}: {
  title: string
  children: ReactNode
}): React.JSX.Element {
  return (
    <div className="space-y-3">
      <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider mb-3 block">
        {title}
      </span>
      {children}
    </div>
  )
}

/**
 * The Display popover: the mode toggle, grouping and ordering, which tasks show, the
 * columns (empty, blocked, snoozed), then `extra` sections. `idPrefix` keeps the
 * switches' ids apart when two boards are on screen.
 */
export function BoardDisplayControls<M extends string, G extends string>({
  modes,
  mode,
  onMode,
  groupOptions,
  config,
  onConfig,
  columns,
  isList,
  idPrefix = 'display',
  extra
}: {
  modes: readonly { value: M; icon: LucideIcon; label: string }[]
  mode: M
  onMode: (m: M) => void
  groupOptions: readonly { value: G; label: string }[]
  config: BoardDisplayConfig<G>
  onConfig: (patch: Partial<BoardDisplayConfig<G>>) => void
  /** The statuses blocked and snoozed may be placed after. */
  columns?: ColumnConfig[] | null
  /** Rows are groups (a list), not columns. */
  isList: boolean
  idPrefix?: string
  extra?: ReactNode
}): React.JSX.Element {
  const vc = config
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          data-testid="board-display"
          className="h-7 gap-1.5 px-2 text-xs font-medium text-muted-foreground"
        >
          <SlidersHorizontal className="size-3.5" />
          Display
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-3" align="end">
        <div className="space-y-8">
          {/* View mode toggle */}
          <div
            className={`grid ${modes.length > 2 ? 'grid-cols-3' : 'grid-cols-2'} rounded-md border border-border/50 p-0.5 gap-0.5`}
          >
            {modes.map(({ value, icon: Icon, label }) => {
              const isActive = mode === value
              return (
                <button
                  key={value}
                  data-testid={`board-mode-${value}`}
                  className={`flex flex-col items-center justify-center gap-1 py-3 text-[10px] font-medium rounded transition-colors ${
                    isActive
                      ? 'bg-foreground text-background'
                      : 'text-muted-foreground hover:text-foreground hover:bg-accent'
                  }`}
                  onClick={() => onMode(value)}
                >
                  <Icon className="size-5" />
                  {label}
                </button>
              )
            })}
          </div>

          {/* Grouping & Ordering */}
          <div className="space-y-3">
            <DisplaySelectRow
              label="Grouping"
              value={vc.groupBy}
              options={groupOptions}
              onChange={(v) => onConfig({ groupBy: v } as Partial<BoardDisplayConfig<G>>)}
              testId="board-grouping"
            />
            <DisplaySelectRow
              label="Ordering"
              value={vc.sortBy}
              options={SORT_OPTIONS}
              onChange={(v) => onConfig({ sortBy: v } as Partial<BoardDisplayConfig<G>>)}
            />
          </div>

          {/* Tasks */}
          <DisplaySection title="Tasks">
            <DisplaySwitchRow
              id={`${idPrefix}-completed`}
              label="Show completed"
              checked={vc.completedFilter === 'all'}
              onChange={(v) =>
                onConfig({ completedFilter: v ? 'all' : 'none' } as Partial<BoardDisplayConfig<G>>)
              }
            />
            <DisplaySwitchRow
              id={`${idPrefix}-archived`}
              label="Show archived"
              checked={vc.showArchived}
              onChange={(v) => onConfig({ showArchived: v } as Partial<BoardDisplayConfig<G>>)}
            />
            <DisplaySwitchRow
              id={`${idPrefix}-subtasks`}
              label="Show sub-tasks"
              checked={vc.showSubTasks}
              onChange={(v) => onConfig({ showSubTasks: v } as Partial<BoardDisplayConfig<G>>)}
            />
          </DisplaySection>

          {/* Columns */}
          <DisplaySection title={isList ? 'Groups' : 'Columns'}>
            <DisplaySwitchRow
              id={`${idPrefix}-empty-cols`}
              label={isList ? 'Show empty groups' : 'Show empty columns'}
              checked={vc.showEmptyColumns}
              onChange={(v) => onConfig({ showEmptyColumns: v } as Partial<BoardDisplayConfig<G>>)}
            />
            {(() => {
              const positionOptions = resolveColumns(columns)
              return [
                {
                  key: 'showBlockedColumn' as const,
                  afterKey: 'blockedColumnAfter' as const,
                  label: 'blocked'
                },
                {
                  key: 'showSnoozedColumn' as const,
                  afterKey: 'snoozedColumnAfter' as const,
                  label: 'snoozed'
                }
              ].map(({ key, afterKey, label }) => {
                const enabled = vc[key]
                const afterId = vc[afterKey]
                return (
                  <div key={key} className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label htmlFor={`${idPrefix}-${label}`} className="text-sm cursor-pointer">
                        Show {label}
                      </Label>
                      <Switch
                        id={`${idPrefix}-${label}`}
                        checked={enabled}
                        onCheckedChange={(v) =>
                          onConfig({ [key]: v } as Partial<BoardDisplayConfig<G>>)
                        }
                      />
                    </div>
                    {enabled && (
                      <div className="flex items-center justify-between pl-4">
                        <Label className="text-xs text-muted-foreground">Position after</Label>
                        <Select
                          value={afterId ?? '__default__'}
                          onValueChange={(v) =>
                            onConfig({
                              [afterKey]: v === '__default__' ? null : v
                            } as Partial<BoardDisplayConfig<G>>)
                          }
                        >
                          <SelectTrigger size="sm" className="h-7 w-30 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="__default__">Default</SelectItem>
                            {positionOptions.map((c) => (
                              <SelectItem key={c.id} value={c.id}>
                                {c.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                  </div>
                )
              })
            })()}
          </DisplaySection>
          {extra}
        </div>
      </PopoverContent>
    </Popover>
  )
}
