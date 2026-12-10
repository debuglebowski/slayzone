import { use, useState, type ReactNode } from 'react'
import {
  AppWindow,
  Ban,
  Bot,
  Box,
  CalendarClock,
  ChevronRight,
  Clock,
  Contrast,
  GitFork,
  Hourglass,
  Info,
  Lock,
  MessageCircle,
  MessageCircleQuestion,
  Network,
  Pin,
  SignalHigh,
  Sparkles,
  Tag,
  TriangleAlert,
  Type,
  Weight,
  X
} from 'lucide-react'
import {
  SUPERSLAY_ADVANCES,
  SUPERSLAY_CONDITION_FIELDS,
  SUPERSLAY_REASONS,
  SUPERSLAY_HISTORY_KEEP_DAYS,
  SUPERSLAY_SESSION_LENGTHS,
  superSlayKeepLabel,
  superSlayLengthLabel,
  SUPERSLAY_SORTS,
  SUPERSLAY_SORT_FIELDS,
  SUPERSLAY_WHEN_UP,
  countConditions,
  sortRule,
  superSlayFieldKind,
  superSlayTakes,
  superSlayPanelsOnScreen,
  toggleLeftOut,
  toggleSuperSlayPanel,
  type SuperSlayConditionField,
  type SuperSlayReason,
  type SuperSlaySortField,
  type WaitingTask
} from '@slayzone/tabs-state'
import { priorityOptions, type Task } from '@slayzone/task-contracts'
import { useAgents } from '@slayzone/terminal'
import {
  buildStatusOptions,
  cn,
  PriorityIcon,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  TerminalProgressDot,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useNow
} from '@slayzone/ui'
import {
  AddCondition,
  AddSort,
  ConditionBuilder,
  SortRules,
  useConditionEditor,
  type RuleField,
  type RuleFields,
  type SortField,
  type SortFields,
  type ValueOption
} from '../rules'
import { SuperSlayBoardContext, useSuperSlayData, type SuperSlayBoard } from './useSuperSlayData'
import { useSuperSlaySettings } from './useSuperSlaySettings'
import { getTrpcClient } from '../trpc'

const NO_BOARD: SuperSlayBoard = { tasks: [], projects: [] }

const STATUS_OPTIONS = buildStatusOptions(null)

/** "Waiting at least …": the values offered, in minutes. */
const WAITED_OPTIONS: ValueOption[] = [
  ['5', '5 min'],
  ['15', '15 min'],
  ['30', '30 min'],
  ['60', '1 hour'],
  ['240', '4 hours'],
  ['1440', '1 day']
].map(([value, label]) => ({ value, label }))

const CONDITION_FIELDS: Record<SuperSlayConditionField, RuleField> = {
  reason: { label: 'Waiting reason', icon: MessageCircle, kind: 'list', plural: 'reasons' },
  project: { label: 'Project', icon: Box, kind: 'list', plural: 'projects' },
  status: { label: 'Task status', icon: Contrast, kind: 'list', plural: 'statuses' },
  priority: { label: 'Priority', icon: SignalHigh, kind: 'list', plural: 'priorities' },
  tags: { label: 'Tags', icon: Tag, kind: 'list', plural: 'tags' },
  waited: { label: 'Waiting', icon: Hourglass, kind: 'number', numberOps: ['at least', 'under'] },
  controlled: {
    label: 'Orchestrated',
    icon: Network,
    kind: 'flag',
    flag: ['Is orchestrated', 'Is not orchestrated']
  },
  blocked: { label: 'Blocked', icon: Ban, kind: 'flag', flag: ['Is blocked', 'Is not blocked'] },
  subtask: {
    label: 'Sub-task',
    icon: GitFork,
    kind: 'flag',
    flag: ['Is a sub-task', 'Is not a sub-task']
  },
  pinned: { label: 'Pinned', icon: Pin, kind: 'flag', flag: ['Is pinned', 'Is not pinned'] },
  open: {
    label: 'Open in a tab',
    icon: AppWindow,
    kind: 'flag',
    flag: ['Is open in a tab', 'Is not open in a tab']
  }
}

const SORT_LABELS: Record<SuperSlaySortField, { label: string; icon: SortField['icon'] }> = {
  reason: { label: 'Waiting reason', icon: MessageCircle },
  project: { label: 'Project', icon: Box },
  status: { label: 'Task status', icon: Contrast },
  tags: { label: 'Tags', icon: Tag },
  agent: { label: 'Agent', icon: Bot },
  priority: { label: 'Priority', icon: SignalHigh },
  waited: { label: 'Time waiting', icon: Hourglass },
  due: { label: 'Due date', icon: CalendarClock },
  estimate: { label: 'Estimate', icon: Weight },
  activity: { label: 'Last activity', icon: Clock },
  created: { label: 'Created', icon: Sparkles },
  title: { label: 'Title', icon: Type },
  pinned: { label: 'Pinned', icon: Pin },
  open: { label: 'Open in a tab', icon: AppWindow },
  overdue: { label: 'Overdue', icon: TriangleAlert },
  controlled: { label: 'Orchestrated', icon: Network },
  subtask: { label: 'Sub-task', icon: GitFork }
}

const SORT_FIELDS = Object.fromEntries(
  SUPERSLAY_SORT_FIELDS.map((f) => [f, { ...SORT_LABELS[f], ...SUPERSLAY_SORTS[f] }])
) as Record<SuperSlaySortField, SortField>

const dot = (color: string): ReactNode => (
  <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
)

/** The mark a task carries elsewhere in the app (tab, sidebar) when it waits for `reason`. */
export function ReasonMark({ reason }: { reason: SuperSlayReason }): React.JSX.Element {
  if (reason === 'asks') return <MessageCircleQuestion className="size-3.5 text-warning" />
  if (reason === 'permission') return <Lock className="size-3.5 text-warning" />
  // Finished: a stopped main agent (the idle dot); error, background: their own dot.
  return <TerminalProgressDot state={reason === 'finished' ? 'idle' : reason} noTooltip size={10} />
}

/**
 * Settings › SuperSlay (Workflow): which waiting tasks SuperSlay takes you through
 * (conditions, like a Tasks block's), in what order (sort rules), how it moves between
 * them and how long a session runs; beside them the queue as the settings make it now.
 */
export function SuperSlaySettingsPage(): React.JSX.Element {
  const board = use(SuperSlayBoardContext)
  const { settings, update } = useSuperSlaySettings()
  const data = useSuperSlayData(board ?? NO_BOARD, settings)
  const { modes } = useAgents()
  const b = board ?? NO_BOARD

  const projects = [...b.projects].sort((x, y) =>
    x.name.localeCompare(y.name, undefined, { sensitivity: 'base', numeric: true })
  )
  const tags = b.tags ?? []
  const waitingFor = (reason: string): number =>
    data.waiting.filter((w) => w.reason === reason).length

  const listOptions = (field: SuperSlayConditionField | SuperSlaySortField): ValueOption[] => {
    switch (field) {
      case 'reason':
        return SUPERSLAY_REASONS.map((r) => ({
          value: r.key,
          label: r.label,
          icon: <ReasonMark reason={r.key} />
        }))
      case 'project':
        return projects.map((p) => ({ value: p.id, label: p.name, icon: dot(p.color) }))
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
        return priorityOptions.map((p) => ({
          value: String(p.value),
          label: p.label,
          icon: <PriorityIcon priority={p.value} className="size-3.5" />
        }))
      case 'tags':
        return tags.map((t) => ({ value: t.id, label: t.name, icon: dot(t.color) }))
      case 'agent': {
        const ids = new Set([...modes.map((m) => m.id), ...b.tasks.map((t) => t.agent_id)])
        return [...ids].map((id) => ({
          value: id,
          label: modes.find((m) => m.id === id)?.label ?? id
        }))
      }
      case 'waited':
        return WAITED_OPTIONS
      default:
        return []
    }
  }

  const conditionFields: RuleFields<SuperSlayConditionField> = {
    fields: CONDITION_FIELDS,
    order: SUPERSLAY_CONDITION_FIELDS,
    options: (f) => (superSlayFieldKind(f) === 'flag' ? [] : listOptions(f)),
    defaultNumber: () => '30',
    empty: { title: 'Every waiting task', hint: 'Add one to take only the tasks that match' },
    noOptions: (f) => (f === 'tags' ? 'No tags yet' : null)
  }
  const sortFields: SortFields<SuperSlaySortField> = {
    fields: SORT_FIELDS,
    order: SUPERSLAY_SORT_FIELDS,
    options: listOptions,
    // A new rank rule ranks every value in its natural order; uncheck to narrow.
    newRule: (f) => sortRule(f, f === 'reason' ? [] : listOptions(f).map((o) => o.value))
  }
  const editor = useConditionEditor(
    settings.conditions,
    (edit) => update((s) => ({ conditions: edit(s.conditions) })),
    conditionFields
  )
  const n = countConditions(settings.conditions)
  const left = data.waiting.filter((w) => !superSlayTakes(settings, w, data.facts))
  const bringBack = (taskId: string): void =>
    update((s) => ({ leftOutTaskIds: toggleLeftOut(s.leftOutTaskIds, taskId, false) }))

  return (
    <div className="space-y-6" data-testid="superslay-settings-page">
      <div className="space-y-1">
        <h3 className="text-base font-semibold">SuperSlay</h3>
        <p className="max-w-[80%] text-sm text-muted-foreground" style={{ textWrap: 'balance' }}>
          Which waiting tasks SuperSlay takes you through, in what order, and how it moves between
          them.
        </p>
      </div>

      {/* Side by side once the settings pane fits both (the pane, not the window, decides). */}
      <div className="@container">
        <div className="grid items-start gap-6 @min-[54rem]:grid-cols-[minmax(0,32rem)_minmax(0,1fr)]">
          <div
            className="rounded-xl border border-border bg-card py-3.5 pr-4 pl-6"
            data-testid="superslay-settings-card"
          >
            <div className="mb-1.5 flex items-center justify-between gap-3">
              <span className="text-sm font-semibold">Rules</span>
              {board && (
                <span
                  className="text-xs whitespace-nowrap text-muted-foreground"
                  data-testid="superslay-settings-count"
                >
                  <b className="font-medium tabular-nums text-foreground">{data.queue.length}</b> of{' '}
                  {data.waiting.length} waiting tasks
                </span>
              )}
            </div>

            <Section
              id="take"
              title="Take tasks where"
              tip="Which waiting tasks SuperSlay takes. None: every one."
              summary={n === 0 ? 'Every waiting task' : `${n} condition${n === 1 ? '' : 's'}`}
              action={settings.conditions.items.length > 0 && <AddCondition editor={editor} />}
            >
              <ConditionBuilder editor={editor} />
            </Section>

            <Section
              id="left-out"
              title="Hidden tasks"
              tip="Tasks SuperSlay never takes, whatever the conditions — an orchestrator, say. Hide one from its right-click or ⋮ menu."
              summary={
                data.leftOut.length === 0
                  ? 'None'
                  : `${data.leftOut.length} task${data.leftOut.length === 1 ? '' : 's'}`
              }
              defaultOpen={false}
            >
              <LeftOutList tasks={data.leftOut} projects={b.projects} onBringBack={bringBack} />
            </Section>

            <Section
              id="order"
              title="Order"
              tip="Which task comes first. Each rule breaks the ties of the one above; then the longest waiting goes first."
              summary={settings.sorts.map((r) => SORT_LABELS[r.field].label).join(', then ')}
              action={
                <AddSort
                  value={settings.sorts}
                  onChange={(edit) => update((s) => ({ sorts: edit(s.sorts) }))}
                  fields={sortFields}
                />
              }
            >
              <SortRules
                value={settings.sorts}
                onChange={(edit) => update((s) => ({ sorts: edit(s.sorts) }))}
                fields={sortFields}
              />
            </Section>

            <Section
              id="moving"
              title="Moving on"
              tip="When SuperSlay moves on to the next task"
              summary={SUPERSLAY_ADVANCES.find((a) => a.key === settings.advance)?.label}
              defaultOpen={false}
            >
              <Line label="After you reply">
                <Choice
                  value={settings.advance}
                  options={SUPERSLAY_ADVANCES}
                  onChange={(advance) => update({ advance })}
                  testId="superslay-settings-advance"
                />
              </Line>
            </Section>

            <Section
              id="session"
              title="Session"
              tip="A session counts down from its length. No limit: no countdown."
              summary={`${superSlayLengthLabel(settings.sessionMinutes)} · ${
                SUPERSLAY_WHEN_UP.find((w) => w.key === settings.whenUp)?.label ?? ''
              }`}
              defaultOpen={false}
            >
              <Line label="Length">
                <Choice
                  value={String(settings.sessionMinutes)}
                  options={SUPERSLAY_SESSION_LENGTHS.map((m) => ({
                    key: String(m),
                    label: superSlayLengthLabel(m)
                  }))}
                  onChange={(m) => update({ sessionMinutes: Number(m) })}
                  testId="superslay-settings-length"
                />
              </Line>
              <Line label="When time is up">
                <Choice
                  value={settings.whenUp}
                  options={SUPERSLAY_WHEN_UP}
                  onChange={(whenUp) => update({ whenUp })}
                  testId="superslay-settings-when-up"
                />
              </Line>
              <Line label="Timeline">
                <Switch
                  checked={superSlayPanelsOnScreen(settings.layout).includes('timeline')}
                  onCheckedChange={() =>
                    update((s) => ({ layout: toggleSuperSlayPanel(s.layout, 'timeline') }))
                  }
                  data-testid="superslay-settings-timeline"
                />
              </Line>
              <Line label="Keep history">
                <Choice
                  value={String(settings.historyKeepDays)}
                  options={SUPERSLAY_HISTORY_KEEP_DAYS.map((d) => ({
                    key: String(d),
                    label: superSlayKeepLabel(d)
                  }))}
                  onChange={(d) => {
                    const keepDays = Number(d)
                    update({ historyKeepDays: keepDays })
                    // Older sessions go now, not when SuperSlay next opens.
                    if (keepDays > 0)
                      getTrpcClient()
                        .history.superslay.prune.mutate({ keepDays })
                        .catch(() => undefined)
                  }}
                  testId="superslay-settings-keep-history"
                />
              </Line>
            </Section>
          </div>

          {board && (
            <QueuePreview
              queue={data.queue}
              left={left}
              leftOutIds={settings.leftOutTaskIds}
              onBringBack={bringBack}
              projects={b.projects}
              counts={SUPERSLAY_REASONS.map((r) => ({ ...r, count: waitingFor(r.key) }))}
            />
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * A section of the rules card: a title that folds it, an ⓘ for the why, a summary while
 * folded and an action while open. Sections sit apart by a rule the card's full width.
 */
function Section({
  id,
  title,
  tip,
  summary,
  action,
  defaultOpen = true,
  children
}: {
  id: string
  title: string
  tip: string
  summary?: ReactNode
  action?: ReactNode
  defaultOpen?: boolean
  children: ReactNode
}): React.JSX.Element {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <section
      data-testid={`superslay-section-${id}`}
      data-open={open}
      className="-mr-4 -ml-6 pt-1.5 pr-4 pl-6 [&+&]:mt-2 [&+&]:border-t [&+&]:border-border/50"
    >
      <div className="flex h-8 items-center gap-2">
        <span className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
            className="relative flex items-center text-[13px] font-semibold text-foreground outline-none focus-visible:underline"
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
          <Tooltip>
            <TooltipTrigger asChild>
              <Info className="size-3 shrink-0 cursor-default text-muted-foreground/50 hover:text-muted-foreground" />
            </TooltipTrigger>
            <TooltipContent side="top" className="max-w-64 text-xs leading-relaxed">
              {tip}
            </TooltipContent>
          </Tooltip>
        </span>
        <span className="min-w-0 flex-1" />
        {open
          ? action
          : summary && (
              <span className="min-w-0 truncate text-xs text-muted-foreground">{summary}</span>
            )}
      </div>
      {open && <div className="pb-1.5">{children}</div>}
    </section>
  )
}

/** The ✕ that brings a task left out back into SuperSlay. */
function BringBack({
  taskId,
  onBringBack
}: {
  taskId: string
  onBringBack: (taskId: string) => void
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label="Show in SuperSlay"
          data-testid="superslay-bring-back"
          onClick={() => onBringBack(taskId)}
          className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <X className="size-3" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" className="text-xs">
        Show in SuperSlay
      </TooltipContent>
    </Tooltip>
  )
}

/** The open tasks left out of SuperSlay, each with a ✕ to bring it back. */
function LeftOutList({
  tasks,
  projects,
  onBringBack
}: {
  tasks: readonly Task[]
  projects: SuperSlayBoard['projects']
  onBringBack: (taskId: string) => void
}): React.JSX.Element {
  if (tasks.length === 0)
    return (
      <p className="text-xs text-muted-foreground">
        None. Hide a task from its right-click or ⋮ menu.
      </p>
    )
  const colorOf = new Map(projects.map((p) => [p.id, p.color]))
  return (
    <div data-testid="superslay-left-out">
      {tasks.map((t) => (
        <div
          key={t.id}
          data-testid="superslay-left-out-row"
          data-task-id={t.id}
          className="flex h-8 items-center gap-2.5 rounded-md px-1.5 text-[13px] hover:bg-accent/50"
        >
          {dot(colorOf.get(t.project_id) ?? 'var(--muted-foreground)')}
          <span className="min-w-0 flex-1 truncate">{t.title || 'Untitled'}</span>
          <BringBack taskId={t.id} onBringBack={onBringBack} />
        </div>
      ))}
    </div>
  )
}

/** One setting: its label on the left, its control on the right. */
function Line({ label, children }: { label: string; children: ReactNode }): React.JSX.Element {
  return (
    <div className="flex min-h-9 items-center justify-between gap-4">
      <span className="text-sm">{label}</span>
      {children}
    </div>
  )
}

function Choice<K extends string>({
  value,
  options,
  onChange,
  testId
}: {
  value: K
  options: ReadonlyArray<{ key: K; label: string }>
  onChange: (value: K) => void
  testId: string
}): React.JSX.Element {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as K)}>
      <SelectTrigger size="sm" className="w-48 text-xs" data-testid={testId}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" side="bottom" className="max-h-none">
        {options.map((o) => (
          <SelectItem key={o.key} value={o.key} className="text-xs">
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

const ageLabel = (since: number | null, now: number): string => {
  if (since == null) return ''
  const m = Math.max(0, Math.round((now - since) / 60_000))
  if (m < 60) return `${m}m`
  const h = Math.round(m / 60)
  return h < 24 ? `${h}h` : `${Math.round(h / 24)}d`
}

/** The queue as the settings make it now, and the waiting tasks they leave out. */
function QueuePreview({
  queue,
  left,
  leftOutIds,
  onBringBack,
  projects,
  counts
}: {
  queue: readonly WaitingTask<Task>[]
  left: readonly WaitingTask<Task>[]
  /** Tasks left out by hand: their rows offer bringing them back. */
  leftOutIds: readonly string[]
  onBringBack: (taskId: string) => void
  projects: SuperSlayBoard['projects']
  counts: ReadonlyArray<{ key: SuperSlayReason; label: string; count: number }>
}): React.JSX.Element {
  const now = useNow(60_000)
  const colorOf = new Map(projects.map((p) => [p.id, p.color]))
  const row = (w: WaitingTask<Task>, n: number | null): React.JSX.Element => (
    <div
      key={w.task.id}
      data-testid="superslay-preview-row"
      data-task-id={w.task.id}
      data-reason={w.reason}
      className={cn(
        'flex h-8 items-center gap-2.5 rounded-md px-1.5 text-[13px] hover:bg-accent/50',
        n == null && 'opacity-45'
      )}
    >
      <span className="w-4 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
        {n ?? ''}
      </span>
      <span className="flex w-4 shrink-0 justify-center">
        <ReasonMark reason={w.reason} />
      </span>
      {dot(colorOf.get(w.task.project_id) ?? 'var(--muted-foreground)')}
      <span className="min-w-0 flex-1 truncate">{w.task.title}</span>
      {leftOutIds.includes(w.task.id) && <BringBack taskId={w.task.id} onBringBack={onBringBack} />}
      <PriorityIcon priority={w.task.priority} className="size-3.5 shrink-0" />
      <span className="w-8 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
        {ageLabel(w.since, now)}
      </span>
    </div>
  )
  return (
    <div
      className="sticky top-4 rounded-xl border border-border bg-card px-3 py-3.5"
      data-testid="superslay-preview"
    >
      <div className="mb-1.5 flex items-center justify-between gap-3 px-1.5">
        <span className="text-sm font-semibold">Queue</span>
        <span className="flex items-center gap-2.5 text-xs text-muted-foreground">
          {counts
            .filter((c) => c.count > 0)
            .map((c) => (
              <Tooltip key={c.key}>
                <TooltipTrigger asChild>
                  <span
                    className="flex items-center gap-1 tabular-nums"
                    data-testid={`superslay-settings-reason-${c.key}-count`}
                  >
                    <ReasonMark reason={c.key} />
                    {c.count}
                  </span>
                </TooltipTrigger>
                <TooltipContent side="top" className="text-xs">
                  {c.label}
                </TooltipContent>
              </Tooltip>
            ))}
        </span>
      </div>
      {queue.length === 0 ? (
        <p className="px-1.5 py-3 text-sm text-muted-foreground">
          {left.length > 0 ? 'No waiting task matches the rules' : 'Nothing waits on you'}
        </p>
      ) : (
        <div data-testid="superslay-preview-queue">{queue.map((w, i) => row(w, i + 1))}</div>
      )}
      {left.length > 0 && (
        <div data-testid="superslay-preview-left">
          <div className="mt-2.5 flex items-center justify-between px-1.5 pb-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
            Left out
            <span className="tabular-nums">{left.length}</span>
          </div>
          {left.map((w) => row(w, null))}
        </div>
      )}
    </div>
  )
}
