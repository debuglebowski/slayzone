import { formatMonthDay, formatTime, formatWeekdayDate } from '@slayzone/date-format'
import { isToday, isYesterday, parseISO } from 'date-fns'
import { ChevronDown, Filter, SlidersHorizontal } from 'lucide-react'
import {
  isStatusReportType,
  statusLine,
  type ActivityGroupBy,
  type TaskReport
} from '@slayzone/task-contracts'
import { useTabStore } from '@slayzone/tabs-state'
import { getModeLabel, useAgents } from '@slayzone/terminal'
import {
  Button,
  cn,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
} from '@slayzone/ui'
import { useBoardTasksAndProjects } from '../useBoardTasks'
import { PanelFrame } from '../layout/PanelFrame'
import { useLayoutHost, type LayoutPanelProps } from '../layout/LayoutHostContext'
import {
  ACTIVITY_TYPES,
  activeFilterCount,
  activityFacets,
  activityFilterOf,
  filterActivity,
  groupActivity,
  LEGACY_ACTIVITY_LABELS,
  whoOf,
  type ActivityFilter,
  type ActivityRow
} from './activityFeed'
import { useViewTaskFilter } from './ViewContext'
import { useHubReports } from './hubReports'

/**
 * A view's Activity (docs/plans/spaces-and-views.md, Activity v2): every report across the
 * view's tasks, newest first, by day — or grouped by task or project — with the task it
 * belongs to and a badge for who wrote it. Filter by type, project and who; the filter and
 * grouping are the panel's own (its settings). A row opens its task. (A task's own
 * Activity panel is `ActivityKind`.)
 */

const GLYPH: Record<string, string> = {
  note: '•',
  reply: '⏎',
  todo: '☐',
  // Stored before they were removed: history.
  done: '✓',
  blocked: '⊘',
  ask: '?',
  answer: '↩',
  forward: '↗',
  handoff: '✦'
}

const GROUP_LABELS: Record<ActivityGroupBy, string> = {
  none: 'None',
  task: 'Task',
  project: 'Project'
}

function dayOf(iso: string): string {
  const d = parseISO(iso)
  return isToday(d) ? 'Today' : isYesterday(d) ? 'Yesterday' : formatWeekdayDate(d)
}

function textOf(r: TaskReport): string {
  const state = typeof r.payload?.state === 'string' ? ` · ${r.payload.state}` : ''
  if (r.type === 'answer') return `“${r.text ?? ''}”`
  if (r.type === 'forward') return 'Passed a question on to you'
  if (r.type === 'handoff') return 'Handed a question to an agent'
  if (r.type === 'todo') return `${r.text ?? r.item ?? ''}${state}`
  if (isStatusReportType(r.type) && r.text) return statusLine(r.type, r.text)
  return r.text ?? JSON.stringify(r.payload)
}

const typeLabel = (type: string): string =>
  ACTIVITY_TYPES.find((t) => t.type === type)?.label ??
  LEGACY_ACTIVITY_LABELS[type] ??
  type.charAt(0).toUpperCase() + type.slice(1)

/** "All types", the one picked, or "2 types". */
function summary(picked: readonly string[], noun: string, label: (v: string) => string): string {
  if (picked.length === 0) return `All ${noun}`
  return picked.length === 1 ? label(picked[0]) : `${picked.length} ${noun}`
}

function WhoBadge({ who }: { who: string }): React.JSX.Element {
  return (
    <span
      data-testid="view-activity-who"
      className={cn(
        'shrink-0 rounded px-1 text-[10px] leading-4',
        who === 'You'
          ? 'bg-primary/15 text-foreground'
          : who === 'Auto'
            ? 'bg-muted text-muted-foreground'
            : 'bg-agent/15 text-foreground'
      )}
    >
      {who}
    </span>
  )
}

function FilterSub({
  label,
  testId,
  values,
  picked,
  valueLabel,
  onToggle
}: {
  label: string
  testId: string
  values: readonly string[]
  picked: readonly string[]
  valueLabel: (v: string) => string
  onToggle: (value: string) => void
}): React.JSX.Element {
  const noun = `${label.toLowerCase()}s`
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger data-testid={testId}>
        <span className="flex-1">{label}</span>
        <span className="ml-3 max-w-32 truncate text-[11px] text-muted-foreground">
          {summary(picked, label === 'Who' ? 'people' : noun, valueLabel)}
        </span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="max-h-80 overflow-y-auto">
        {values.length === 0 && (
          <div className="px-2 py-1.5 text-xs text-muted-foreground">Nothing yet</div>
        )}
        {values.map((v) => (
          <DropdownMenuCheckboxItem
            key={v}
            checked={picked.includes(v)}
            data-testid={`${testId}-${v}`}
            // Stay open: pick several.
            onSelect={(e) => e.preventDefault()}
            onCheckedChange={() => onToggle(v)}
          >
            {valueLabel(v)}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}

export function ViewActivityPanel({ panelId, instance }: LayoutPanelProps): React.JSX.Element {
  const host = useLayoutHost()
  const inView = useViewTaskFilter()
  const { modes } = useAgents()
  const board = useBoardTasksAndProjects({ enabled: true })
  // Every hub's newest reports (a view shows every hub's tasks); an older hub has none.
  const recent = useHubReports({ recent: true })
  const filter = activityFilterOf(instance.settings)
  const save = (patch: Partial<ActivityFilter>): void => {
    const next = { ...filter, ...patch }
    host.panels.updateInstanceSettings(panelId, {
      filterTypes: next.types.length ? next.types : undefined,
      filterProjects: next.projects.length ? next.projects : undefined,
      filterWho: next.who.length ? next.who : undefined,
      groupBy: next.groupBy === 'none' ? undefined : next.groupBy
    })
  }
  const toggle = (key: 'types' | 'projects' | 'who', value: string): void => {
    const list = filter[key]
    save({ [key]: list.includes(value) ? list.filter((v) => v !== value) : [...list, value] })
  }
  const agentName = (id: string): string | null => {
    const mode = modes.find((m) => m.id === id)
    return mode ? getModeLabel(mode) : null
  }
  const who = (r: TaskReport): string => whoOf(r, agentName)
  const projectName = (id: string): string =>
    board?.projects.find((p) => p.id === id)?.name ?? 'Project'
  const projectColor = (id: string): string | undefined =>
    board?.projects.find((p) => p.id === id)?.color

  // The view's project and Show (Configure view) decide which tasks' reports show.
  const all = ((recent.recent ?? []) as ActivityRow[])
    .filter((r) => inView(r.taskId, { projectId: r.projectId }))
    // Newest first across hubs (each hub answers newest first).
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const facets = activityFacets(all, who)
  const rows = filterActivity(all, filter, who)
  const sections = groupActivity(rows, filter.groupBy, (r) => dayOf(r.createdAt))
  const filters = activeFilterCount(filter)

  return (
    <PanelFrame
      kind="activity"
      panelId={panelId}
      testId="view-activity-panel"
      className="flex flex-col overflow-hidden"
    >
      <div
        data-panel-header
        className="flex h-9 shrink-0 items-center gap-1 border-b border-border px-2"
      >
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              size="sm"
              variant="ghost"
              className={cn('h-7 gap-1 px-2 text-xs', filters > 0 && 'text-foreground')}
              data-testid="view-activity-filter"
            >
              <Filter className="size-3.5" />
              Filter
              {filters > 0 && (
                <span className="rounded-full bg-primary px-1.5 text-[10px] leading-4 text-primary-foreground">
                  {filters}
                </span>
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-60">
            <FilterSub
              label="Type"
              testId="view-activity-filter-type"
              values={facets.types}
              picked={filter.types}
              valueLabel={typeLabel}
              onToggle={(v) => toggle('types', v)}
            />
            <FilterSub
              label="Project"
              testId="view-activity-filter-project"
              values={facets.projects}
              picked={filter.projects}
              valueLabel={projectName}
              onToggle={(v) => toggle('projects', v)}
            />
            <FilterSub
              label="Who"
              testId="view-activity-filter-who"
              values={facets.who}
              picked={filter.who}
              valueLabel={(v) => v}
              onToggle={(v) => toggle('who', v)}
            />
            {filters > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  data-testid="view-activity-filter-clear"
                  onSelect={() => save({ types: [], projects: [], who: [] })}
                >
                  Clear filters
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 gap-1 px-2 text-xs"
              data-testid="view-activity-display"
            >
              <SlidersHorizontal className="size-3.5" />
              Display
              <ChevronDown className="size-3 text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-44">
            <DropdownMenuLabel className="text-[11px] font-medium text-muted-foreground">
              Group by
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={filter.groupBy}
              onValueChange={(v) => save({ groupBy: v as ActivityGroupBy })}
            >
              {(Object.keys(GROUP_LABELS) as ActivityGroupBy[]).map((g) => (
                <DropdownMenuRadioItem key={g} value={g} data-testid={`view-activity-group-${g}`}>
                  {GROUP_LABELS[g]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {recent.recent && rows.length === 0 && (
          <div className="p-6 text-center text-xs text-muted-foreground">
            {all.length === 0 ? 'No activity yet.' : 'Nothing matches the filter.'}
          </div>
        )}
        {sections.map((section) => {
          const first = section.rows[0]
          return (
            <div key={`${filter.groupBy}:${section.key}:${first.id}`}>
              {filter.groupBy === 'none' ? (
                <div
                  data-testid="view-activity-day"
                  className="pt-3 pb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground"
                >
                  {section.key}
                </div>
              ) : (
                <div
                  data-testid="view-activity-group"
                  className="flex items-center gap-1.5 pt-3 pb-1 text-[11px] font-medium text-foreground"
                >
                  {filter.groupBy === 'project' && (
                    <span
                      aria-hidden
                      className="size-2 shrink-0 rounded-full bg-muted-foreground"
                      style={
                        projectColor(section.key)
                          ? { background: projectColor(section.key) }
                          : undefined
                      }
                    />
                  )}
                  <span className="truncate">
                    {filter.groupBy === 'task' ? first.taskTitle : projectName(section.key)}
                  </span>
                  <span className="text-muted-foreground">{section.rows.length}</span>
                </div>
              )}
              {section.rows.map((r) => {
                const d = parseISO(r.createdAt)
                return (
                  <button
                    key={r.id}
                    type="button"
                    data-testid="view-activity-row"
                    data-type={r.type}
                    onClick={() => useTabStore.getState().openTask(r.taskId)}
                    className="flex w-full items-start gap-2 rounded-md px-1.5 py-1.5 text-left hover:bg-accent/50"
                  >
                    <span className="w-12 shrink-0 pt-px font-mono text-[10px] text-muted-foreground">
                      {filter.groupBy === 'none' || isToday(d) ? formatTime(d) : formatMonthDay(d)}
                    </span>
                    <span className="w-4 shrink-0 text-center text-xs text-muted-foreground">
                      {GLYPH[r.type] ?? '·'}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-xs text-foreground">{textOf(r)}</span>
                      <span className="mt-0.5 flex items-center gap-1.5 text-[10px] text-muted-foreground">
                        {filter.groupBy !== 'task' && (
                          <span className="truncate">{r.taskTitle}</span>
                        )}
                        <WhoBadge who={who(r)} />
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
          )
        })}
      </div>
    </PanelFrame>
  )
}
