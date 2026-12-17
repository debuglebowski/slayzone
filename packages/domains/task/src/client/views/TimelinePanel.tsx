import type { CSSProperties } from 'react'
import { CalendarDays, ChevronDown, Clock, ListFilter, SlidersHorizontal } from 'lucide-react'
import {
  deriveTimeline,
  formatTimelineDuration,
  TIMELINE_GROUP_LABELS,
  TIMELINE_GROUPS,
  TIMELINE_LANE_STATE_LABELS,
  TIMELINE_LANE_STATES,
  TIMELINE_MARK_LABELS,
  TIMELINE_MARK_TYPES,
  TIMELINE_ORDER_LABELS,
  TIMELINE_ORDERS,
  TIMELINE_RANGE_LABELS,
  TIMELINE_RANGES,
  timelineMarkLine,
  timelineSettingsOf,
  timelineSince,
  type DerivedTimeline,
  type TimelineGroup,
  type TimelineLane,
  type TimelineLaneState,
  type TimelineMarkGroup,
  type TimelineOrder,
  type TimelineSegment,
  type TimelineSettings,
  type TimelineTask
} from '@slayzone/task-contracts'
import { useTabStore } from '@slayzone/tabs-state'
import {
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Label,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  useNow
} from '@slayzone/ui'
import type { ClassifiedEvent } from '@slayzone/rest'
import { useCalendarEvents } from '../slay-mode/useCalendarEvents'
import { useSlayModeSettings } from '../slay-mode/useSlayModeSettings'
import { useAcrossHubs } from './acrossHubs'
import { HubTooOld } from '../HubTooOld'
import { PanelFrame } from '../layout/PanelFrame'
import { useLayoutHost, type LayoutPanelProps } from '../layout/LayoutHostContext'
import { useViewContext, useViewTaskFilter, useViewWaitingSince } from './ViewContext'

/**
 * A view's Timeline (docs/plans/spaces-and-views.md; design "TIMELINE v2"): one lane per
 * task with agent activity in the range. Bars: the agent running (done, once the task
 * is), and waiting on you (since the task needs you, while it does: the agent group).
 * Marks: the task's reports (notes, replies, todos; asks and answers stored before asks
 * were removed). Range Today / 24 hours / 7 days; Filter (project, state) and Display
 * (ordering, grouping, marks) are the panel's own settings.
 */

/** A segment's look. The wait stripes take the theme's warning colour. */
const BAR: Record<TimelineSegment['kind'], string> = {
  run: 'bg-info/35 border border-info/70',
  done: 'bg-success/25 border border-success/60',
  wait: 'border border-warning/60'
}
const WAIT_STRIPES: CSSProperties = {
  backgroundImage:
    'repeating-linear-gradient(45deg, color-mix(in oklab, var(--warning) 34%, transparent) 0 5px, color-mix(in oklab, var(--warning) 12%, transparent) 5px 10px)'
}
const MARK: Record<string, string> = {
  reply: 'text-muted-foreground border-border',
  ask: 'text-warning-foreground border-warning/60',
  answer: 'text-agent border-agent/60',
  todo: 'text-success border-success/50',
  note: 'text-muted-foreground border-border'
}
const GLYPH: Record<string, string> = {
  reply: '⏎',
  ask: '?',
  answer: '↩',
  todo: '☐',
  note: '•'
}
const DOT: Record<TimelineLaneState, string> = {
  wait: 'bg-warning ring-2 ring-warning/20',
  run: 'bg-info',
  done: 'bg-success',
  idle: 'bg-muted-foreground/50'
}

/** Ranges longer than this draw marks as small dots above the bars. */
const MINI_MARKS_MS = 10 * 3_600_000

const pct = (n: number): string => `${(n * 100).toFixed(3)}%`

function ProjectDot({ color }: { color: string | null }): React.JSX.Element {
  // A project's own colour is user data, not a theme colour.
  return (
    <span
      className="size-2 shrink-0 rounded-full bg-muted-foreground"
      style={color ? { backgroundColor: color } : undefined}
    />
  )
}

function Lane({
  lane,
  t,
  showProject
}: {
  lane: TimelineLane
  t: DerivedTimeline
  showProject: boolean
}): React.JSX.Element {
  const { from, to, now } = t.window
  const span = to - from
  const x = (at: number): string => pct((at - from) / span)
  const w = (a: number, b: number): string => pct((b - a) / span)
  const mini = now - from > MINI_MARKS_MS
  const withDay = now - from > 20 * 3_600_000
  const title = (g: TimelineMarkGroup): string =>
    g.marks.map((m) => timelineMarkLine(m, withDay)).join('\n')
  const { task } = lane
  return (
    <div
      data-testid="timeline-lane"
      data-task-id={task.taskId}
      data-state={lane.state}
      className="flex h-[34px] border-b border-border/40 hover:bg-accent/30"
    >
      <button
        type="button"
        title={task.title}
        onClick={() => useTabStore.getState().openTask(task.taskId)}
        className="flex w-[clamp(130px,26%,240px)] shrink-0 items-center gap-2 pr-2.5 pl-3.5 text-left text-xs text-foreground/85 hover:text-foreground"
      >
        <span className={cn('size-[7px] shrink-0 rounded-full', DOT[lane.state])} />
        <span data-testid="timeline-lane-title" className="min-w-0 flex-1 truncate">
          {task.title}
        </span>
        {showProject && <ProjectDot color={task.projectColor} />}
      </button>
      <div className="relative mr-16 min-w-0 flex-1">
        {t.dayLines.map((m) => (
          <i
            key={m}
            className="pointer-events-none absolute inset-y-0 w-px bg-border/60"
            style={{ left: x(m) }}
          />
        ))}
        {lane.segments.map((s) => {
          const label =
            s.kind === 'wait'
              ? `Waiting on you · ${formatTimelineDuration(s.to - s.from)}`
              : `Agent running · ${formatTimelineDuration(s.to - s.from)}`
          return (
            <div
              key={`${s.kind}:${s.from}`}
              data-testid="timeline-bar"
              data-kind={s.kind}
              data-open={s.open ? '' : undefined}
              title={label}
              className={cn(
                'absolute top-2.5 flex h-3.5 min-w-[3px] items-center justify-center overflow-hidden rounded',
                BAR[s.kind]
              )}
              style={{
                left: x(s.from),
                width: w(s.from, s.to),
                ...(s.kind === 'wait' ? WAIT_STRIPES : undefined)
              }}
            >
              {s.kind === 'wait' && (s.to - s.from) / span > 0.08 && (
                <span className="text-[9.5px] font-semibold whitespace-nowrap text-warning-foreground">
                  {formatTimelineDuration(s.to - s.from)}
                </span>
              )}
            </div>
          )
        })}
        {lane.marks.map((g) => (
          <button
            key={`${g.at}:${g.marks[0].id}`}
            type="button"
            data-testid="timeline-mark"
            data-kind={g.kind}
            title={title(g)}
            onClick={() => useTabStore.getState().openTask(task.taskId)}
            className={cn(
              'absolute z-[2] grid -translate-x-1/2 place-items-center rounded-full border bg-surface-2 font-semibold hover:text-foreground',
              mini
                ? 'top-0.5 size-[7px] border-[1.5px] bg-background'
                : 'top-[9px] size-4 text-[9px]',
              MARK[g.kind]
            )}
            style={{ left: x(g.at) }}
          >
            {mini ? null : g.marks.length > 1 ? g.marks.length : GLYPH[g.kind]}
          </button>
        ))}
        <i
          className="pointer-events-none absolute inset-y-0 z-[1] w-px bg-warning/55"
          style={{ left: x(now) }}
        />
      </div>
    </div>
  )
}

/** A calendar event's look, by what it is to Slay Mode (Settings › Rest's rules). */
const EVENT_BAR: Record<Exclude<ClassifiedEvent['kind'], 'ignore'>, string> = {
  meeting: 'bg-muted-foreground/20 border border-muted-foreground/45 text-foreground/80',
  focus: 'bg-agent/15 border border-agent/50 text-agent',
  rest: 'bg-success/15 border border-success/50 text-success',
  off: 'bg-muted/60 border border-border text-muted-foreground'
}
const EVENT_KIND: Record<keyof typeof EVENT_BAR, string> = {
  meeting: 'Meeting',
  focus: 'Focus time',
  rest: 'Rest',
  off: 'Off'
}
/** The calendar is read in windows rounded to this (a new window is a new read). */
const CALENDAR_ROUND_MS = 5 * 60_000

/**
 * The user's calendar as the Timeline's first lane (Google Calendar, connected in
 * Settings › Rest): each event in the range, as what it is to Slay Mode. Nothing
 * without a calendar or with no events in the range.
 */
function CalendarLane({ t }: { t: DerivedTimeline }): React.JSX.Element | null {
  const { settings } = useSlayModeSettings()
  const { from, to } = t.window
  const span = to - from
  const events = useCalendarEvents(
    Math.floor(from / CALENDAR_ROUND_MS) * CALENDAR_ROUND_MS,
    Math.ceil(to / CALENDAR_ROUND_MS) * CALENDAR_ROUND_MS,
    settings.rest
  ).filter((e) => !e.allDay && e.end > from && e.start < to)
  if (events.length === 0) return null
  const x = (at: number): string => pct((Math.max(at, from) - from) / span)
  const w = (a: number, b: number): string => pct((Math.min(b, to) - Math.max(a, from)) / span)
  return (
    <div
      data-testid="timeline-calendar"
      className="flex h-[34px] border-b border-border/40 bg-surface-1/40"
    >
      <div className="flex w-[clamp(130px,26%,240px)] shrink-0 items-center gap-2 pr-2.5 pl-3.5 text-xs text-foreground/85">
        <CalendarDays className="size-3.5 shrink-0 text-muted-foreground" />
        Calendar
      </div>
      <div className="relative mr-16 min-w-0 flex-1">
        {t.dayLines.map((m) => (
          <i
            key={m}
            className="pointer-events-none absolute inset-y-0 w-px bg-border/60"
            style={{ left: x(m) }}
          />
        ))}
        {events.map((e) => {
          const kind = e.kind as keyof typeof EVENT_BAR
          return (
            <div
              key={`${e.calendarId}:${e.id}`}
              data-testid="timeline-event"
              data-kind={kind}
              title={`${e.title || 'Untitled'} · ${EVENT_KIND[kind]} · ${formatTimelineDuration(e.end - e.start)}`}
              className={cn(
                'absolute top-2 flex h-[18px] min-w-[3px] items-center overflow-hidden rounded px-1 text-[10px] whitespace-nowrap',
                EVENT_BAR[kind]
              )}
              style={{ left: x(e.start), width: w(e.start, e.end) }}
            >
              {(e.end - e.start) / span > 0.05 && <span className="truncate">{e.title}</span>}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function Pills<T extends string>({
  label,
  options,
  selected,
  onToggle,
  testId
}: {
  label: string
  options: { value: T; label: string; color?: string | null }[]
  selected: readonly T[]
  onToggle: (value: T) => void
  testId: string
}): React.JSX.Element {
  return (
    <div className="space-y-1.5" data-testid={testId}>
      <span className="text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
        {label}
      </span>
      <div className="flex max-w-80 flex-wrap gap-1.5">
        {options.map((o) => {
          const on = selected.includes(o.value)
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={on}
              onClick={() => onToggle(o.value)}
              className={cn(
                'flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                on
                  ? 'bg-foreground text-background'
                  : 'border border-border/50 text-muted-foreground hover:bg-accent hover:text-foreground'
              )}
            >
              {o.color !== undefined && <ProjectDot color={o.color} />}
              {o.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}

const toggled = <T,>(list: readonly T[], v: T): T[] =>
  list.includes(v) ? list.filter((x) => x !== v) : [...list, v]

function Controls({
  settings,
  projects,
  set
}: {
  settings: TimelineSettings
  projects: DerivedTimeline['projects']
  set: (patch: Partial<TimelineSettings>) => void
}): React.JSX.Element {
  const filters = settings.projectIds.length + settings.states.length
  return (
    <div className="flex items-center gap-1">
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            data-testid="timeline-range"
            className="h-7 gap-1.5 px-2 text-xs font-medium text-muted-foreground"
          >
            <Clock className="size-3.5" />
            {TIMELINE_RANGE_LABELS[settings.range]}
            <ChevronDown className="size-3 opacity-60" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {TIMELINE_RANGES.map((r) => (
            <DropdownMenuItem
              key={r}
              data-testid={`timeline-range-${r}`}
              onSelect={() => set({ range: r })}
            >
              <span className="flex-1">{TIMELINE_RANGE_LABELS[r]}</span>
              {settings.range === r && <span className="text-primary">✓</span>}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <Popover>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            data-testid="timeline-filter"
            className={cn(
              'h-7 gap-1.5 px-2 text-xs font-medium',
              filters > 0 ? 'text-foreground' : 'text-muted-foreground'
            )}
          >
            <ListFilter className="size-3.5" />
            Filter
            {filters > 0 && (
              <span className="flex size-4 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground">
                {filters}
              </span>
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-3" align="end">
          <div className="space-y-3">
            {projects.length > 0 && (
              <Pills
                label="Project"
                testId="timeline-filter-projects"
                options={projects.map((p) => ({ value: p.id, label: p.name, color: p.color }))}
                selected={settings.projectIds}
                onToggle={(id) => set({ projectIds: toggled(settings.projectIds, id) })}
              />
            )}
            <Pills
              label="State"
              testId="timeline-filter-states"
              options={TIMELINE_LANE_STATES.map((s) => ({
                value: s,
                label: TIMELINE_LANE_STATE_LABELS[s]
              }))}
              selected={settings.states}
              onToggle={(s) => set({ states: toggled(settings.states, s) })}
            />
            {filters > 0 && (
              <>
                <div className="h-px bg-border" />
                <button
                  type="button"
                  className="text-xs text-muted-foreground transition-colors hover:text-foreground"
                  onClick={() => set({ projectIds: [], states: [] })}
                >
                  Clear filters
                </button>
              </>
            )}
          </div>
        </PopoverContent>
      </Popover>

      <div className="h-4 w-px bg-border" />

      <Popover>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            data-testid="timeline-display"
            className="h-7 gap-1.5 px-2 text-xs font-medium text-muted-foreground"
          >
            <SlidersHorizontal className="size-3.5" />
            Display
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-64 space-y-3 p-3" align="end">
          <div className="flex items-center justify-between">
            <Label className="text-sm">Ordering</Label>
            <Select
              value={settings.order}
              onValueChange={(v) => set({ order: v as TimelineOrder })}
            >
              <SelectTrigger size="sm" className="h-7 w-32 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TIMELINE_ORDERS.map((o) => (
                  <SelectItem key={o} value={o}>
                    {TIMELINE_ORDER_LABELS[o]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center justify-between">
            <Label className="text-sm">Grouping</Label>
            <Select
              value={settings.group}
              onValueChange={(v) => set({ group: v as TimelineGroup })}
            >
              <SelectTrigger size="sm" className="h-7 w-32 text-xs" data-testid="timeline-group">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TIMELINE_GROUPS.map((g) => (
                  <SelectItem key={g} value={g}>
                    {TIMELINE_GROUP_LABELS[g]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2 pt-1">
            <span className="block text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
              Marks
            </span>
            {TIMELINE_MARK_TYPES.map((m) => (
              <div key={m} className="flex items-center justify-between">
                <Label htmlFor={`timeline-marks-${m}`} className="cursor-pointer text-sm">
                  {TIMELINE_MARK_LABELS[m]}
                </Label>
                <Switch
                  id={`timeline-marks-${m}`}
                  data-testid={`timeline-marks-${m}`}
                  checked={settings.marks.includes(m)}
                  onCheckedChange={() => set({ marks: toggled(settings.marks, m) })}
                />
              </div>
            ))}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  )
}

export function TimelinePanel({ panelId, instance }: LayoutPanelProps): React.JSX.Element {
  const { panels } = useLayoutHost()
  const { projectIds } = useViewContext()
  const inView = useViewTaskFilter()
  const waitingSince = useViewWaitingSince()
  const settings = timelineSettingsOf(instance.settings)
  const set = (patch: Partial<TimelineSettings>): void =>
    panels.updateInstanceSettings(panelId, patch)
  const now = useNow(30_000)
  const since = new Date(timelineSince(settings.range, now)).toISOString()
  // Every hub's lanes (a view shows every hub's tasks); a hub older than agent state
  // history has none. A view of one project asks for that project's only.
  const lanesInput = { since, projectId: projectIds.length === 1 ? projectIds[0] : null }
  const query = useAcrossHubs({
    name: 'timeline.lanes',
    input: lanesInput,
    feature: 'agent-timeline',
    read: (client) => client.timeline.lanes.query(lanesInput),
    // Lanes are agent state history, stamped on the task's row.
    refreshOn: ['row'],
    keepPrevious: true
  })
  const tasks = (query.data ?? []) as TimelineTask[]
  // Which tasks this view shows: its projects and its task filters (Configure view) —
  // `timelineTasksInView`, inside `deriveTimeline`.
  const include = (task: TimelineTask): boolean =>
    inView(task.taskId, { projectId: task.projectId })
  const t = deriveTimeline(tasks, { now, settings, view: { projectIds, include }, waitingSince })
  const { from, to } = t.window
  const x = (at: number): string => pct((at - from) / (to - from))
  const nowLabel = t.ticks.every((tick) => Math.abs(now - tick.at) / (to - from) > 0.06)
  const lanes = (list: TimelineLane[]): React.JSX.Element[] =>
    list.map((l) => (
      <Lane key={l.task.taskId} lane={l} t={t} showProject={settings.group !== 'project'} />
    ))
  return (
    <PanelFrame
      kind="timeline"
      panelId={panelId}
      testId="view-timeline-panel"
      className="flex flex-col overflow-hidden"
    >
      <div
        data-panel-header
        className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3"
      >
        <span className="text-sm font-medium">Timeline</span>
        <span className="flex-1" />
        <Controls settings={settings} projects={t.projects} set={set} />
      </div>
      <div className="flex shrink-0 items-end gap-7 border-b border-border px-4 pt-3 pb-2.5">
        <div className="flex flex-col gap-0.5">
          <b
            data-testid="timeline-waiting-now"
            className={cn(
              'text-xl leading-tight font-bold tracking-tight',
              t.waitingNow > 3_600_000 ? 'text-warning-foreground' : 'text-foreground'
            )}
          >
            {formatTimelineDuration(t.waitingNow)}
          </b>
          <span className="text-[11px] text-muted-foreground">
            waiting on you now
            {t.waitingTasks > 0 && ` · ${t.waitingTasks} task${t.waitingTasks === 1 ? '' : 's'}`}
          </span>
        </div>
        <div className="flex flex-col gap-0.5">
          <b
            data-testid="timeline-agent-time"
            className="text-xl leading-tight font-bold tracking-tight text-foreground"
          >
            {formatTimelineDuration(t.agentTime)}
          </b>
          <span className="text-[11px] text-muted-foreground">
            agent time · {TIMELINE_RANGE_LABELS[settings.range].toLowerCase()}
          </span>
        </div>
        <div className="ml-auto flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <i className={cn('ml-2.5 h-2 w-3.5 rounded-[3px]', BAR.run)} />
          Running
          <i className={cn('ml-2.5 h-2 w-3.5 rounded-[3px]', BAR.wait)} style={WAIT_STRIPES} />
          Waiting
          <i className={cn('ml-2.5 h-2 w-3.5 rounded-[3px]', BAR.done)} />
          Done
        </div>
      </div>
      <div className="relative min-h-0 flex-1 overflow-auto">
        <div className="sticky top-0 z-[4] flex h-6 border-b border-border bg-surface-1">
          <div className="w-[clamp(130px,26%,240px)] shrink-0" />
          <div className="relative mr-16 min-w-0 flex-1" data-testid="timeline-axis">
            {t.ticks.map((tick) => (
              <span
                key={tick.at}
                className="absolute top-1.5 -translate-x-1/2 font-mono text-[10px] whitespace-nowrap text-muted-foreground"
                style={{ left: x(tick.at) }}
              >
                {tick.label}
              </span>
            ))}
            {nowLabel && (
              <span
                className="absolute top-1.5 -translate-x-1/2 font-mono text-[10px] text-warning-foreground"
                style={{ left: x(now) }}
              >
                now
              </span>
            )}
          </div>
        </div>
        <CalendarLane t={t} />
        {query.data && t.lanes.length === 0 ? (
          query.tooOld.length === query.byHub.length ? (
            <HubTooOld what="Agent history" />
          ) : (
            <div className="p-6 text-center text-xs text-muted-foreground">
              <b className="font-medium">No agent activity.</b>
            </div>
          )
        ) : t.groups ? (
          t.groups.map((g) => (
            <div key={g.project.id} data-testid="timeline-group">
              <div className="flex items-center gap-2 border-b border-border/40 px-3.5 pt-3 pb-1.5 text-xs font-semibold text-foreground/85">
                <ProjectDot color={g.project.color} />
                {g.project.name}
                <span className="font-normal text-muted-foreground">{g.lanes.length}</span>
              </div>
              {lanes(g.lanes)}
            </div>
          ))
        ) : (
          lanes(t.lanes)
        )}
      </div>
    </PanelFrame>
  )
}
