import { use, type ReactNode } from 'react'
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
  SLAY_MODE_ADVANCES,
  SLAY_MODE_SLIDES,
  SLAY_MODE_TASK_FOCUSES,
  SLAY_MODE_CONFIRM_ACTIONS,
  SLAY_MODE_CONDITION_FIELDS,
  SLAY_MODE_REASONS,
  SLAY_MODE_HISTORY_KEEP_DAYS,
  slayModeKeepLabel,
  SLAY_MODE_SORTS,
  SLAY_MODE_SORT_FIELDS,
  countConditions,
  sortRule,
  slayModeFieldKind,
  slayModeTakes,
  slayModePanelsOnScreen,
  toggleLeftOut,
  toggleSlayModePanel,
  type SlayModeConditionField,
  type SlayModeConfirmAction,
  type SlayModeReason,
  type SlayModeSortField,
  type WaitingTask
} from '@slayzone/tabs-state'
import { priorityOptions, type Task } from '@slayzone/task-contracts'
import { useAgents } from '@slayzone/terminal'
import {
  buildStatusOptions,
  cn,
  PriorityIcon,
  Switch,
  TerminalProgressDot,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useNow
} from '@slayzone/ui'
import { SmartRuleHow } from './SmartRuleHow'
import { SmartChipRow, smartChipsOf, type SmartChips } from './smartChips'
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
import { Choice, Line, Section } from './SlayModeSettingsParts'
import { openRestSettings, RHYTHM_LABELS } from './restLabels'
import { SlayModeBoardContext, useSlayModeData, type SlayModeBoard } from './useSlayModeData'
import { useSlayModeSettings } from './useSlayModeSettings'
import { getTrpcClient } from '../trpc'
import { hubKeepsSlayModeHistory } from './slayModeHistoryHub'
import { HEADER_BUTTON_LOOK, SlayModeHeaderButtonsEditor } from './SlayModeHeaderButtonsEditor'

const NO_BOARD: SlayModeBoard = { tasks: [], projects: [] }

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

const CONDITION_FIELDS: Record<SlayModeConditionField, RuleField> = {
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

const SORT_LABELS: Record<SlayModeSortField, { label: string; icon: SortField['icon'] }> = {
  reason: { label: 'Waiting reason', icon: MessageCircle },
  project: { label: 'Project', icon: Box },
  status: { label: 'Task status', icon: Contrast },
  tags: { label: 'Tags', icon: Tag },
  agent: { label: 'Agent', icon: Bot },
  priority: { label: 'Priority', icon: SignalHigh },
  waited: { label: 'Time waiting', icon: Hourglass },
  due: { label: 'Due date', icon: CalendarClock },
  estimate: { label: 'Task size estimate', icon: Weight },
  activity: { label: 'Last activity', icon: Clock },
  created: { label: 'Created', icon: Sparkles },
  title: { label: 'Title', icon: Type },
  pinned: { label: 'Pinned', icon: Pin },
  open: { label: 'Open in a tab', icon: AppWindow },
  overdue: { label: 'Overdue', icon: TriangleAlert },
  controlled: { label: 'Orchestrated', icon: Network },
  subtask: { label: 'Sub-task', icon: GitFork },
  smart: { label: 'Smart', icon: Sparkles }
}

const SORT_FIELDS = Object.fromEntries(
  SLAY_MODE_SORT_FIELDS.map((f) => {
    const { kind, ...rest } = SLAY_MODE_SORTS[f]
    // Smart edits itself (`SmartRuleHow`).
    return [f, { ...SORT_LABELS[f], ...rest, kind: kind === 'smart' ? 'custom' : kind }]
  })
) as Record<SlayModeSortField, SortField>

const dot = (color: string): ReactNode => (
  <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
)

/** The mark a task carries elsewhere in the app (tab, sidebar) when it waits for `reason`. */
export function ReasonMark({ reason }: { reason: SlayModeReason }): React.JSX.Element {
  if (reason === 'asks') return <MessageCircleQuestion className="size-3.5 text-warning" />
  if (reason === 'permission') return <Lock className="size-3.5 text-warning" />
  // Finished: a stopped main agent (the idle dot); error, background: their own dot.
  return <TerminalProgressDot state={reason === 'finished' ? 'idle' : reason} noTooltip size={10} />
}

/**
 * Settings › Slay Mode (Workflow): which waiting tasks Slay Mode takes you through
 * (conditions, like a Tasks block's), in what order (sort rules), how it moves between
 * them and how long a session runs; beside them the queue as the settings make it now.
 */
export function SlayModeSettingsPage(): React.JSX.Element {
  const board = use(SlayModeBoardContext)
  const { settings, update } = useSlayModeSettings()
  const data = useSlayModeData(board ?? NO_BOARD, settings)
  const { modes } = useAgents()
  const b = board ?? NO_BOARD

  const projects = [...b.projects].sort((x, y) =>
    x.name.localeCompare(y.name, undefined, { sensitivity: 'base', numeric: true })
  )
  const tags = b.tags ?? []
  const waitingFor = (reason: string): number =>
    data.waiting.filter((w) => w.reason === reason).length

  const listOptions = (field: SlayModeConditionField | SlayModeSortField): ValueOption[] => {
    switch (field) {
      case 'reason':
        return SLAY_MODE_REASONS.map((r) => ({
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

  const conditionFields: RuleFields<SlayModeConditionField> = {
    fields: CONDITION_FIELDS,
    order: SLAY_MODE_CONDITION_FIELDS,
    options: (f) => (slayModeFieldKind(f) === 'flag' ? [] : listOptions(f)),
    defaultNumber: () => '30',
    empty: { title: 'Every waiting task', hint: 'Add one to take only the tasks that match' },
    noOptions: (f) => (f === 'tags' ? 'No tags yet' : null)
  }
  const sortFields: SortFields<SlayModeSortField> = {
    fields: SORT_FIELDS,
    order: SLAY_MODE_SORT_FIELDS,
    options: listOptions,
    // A new rank rule ranks every value in its natural order; uncheck to narrow.
    newRule: (f) => sortRule(f, f === 'reason' ? [] : listOptions(f).map((o) => o.value)),
    customHow: (rule, onEdit) => <SmartRuleHow rule={rule} onEdit={onEdit} />
  }
  const editor = useConditionEditor(
    settings.conditions,
    (edit) => update((s) => ({ conditions: edit(s.conditions) })),
    conditionFields
  )
  const n = countConditions(settings.conditions)
  const left = data.waiting.filter((w) => !slayModeTakes(settings, w, data.facts))
  const bringBack = (taskId: string): void =>
    update((s) => ({ leftOutTaskIds: toggleLeftOut(s.leftOutTaskIds, taskId, false) }))

  return (
    <div className="space-y-6" data-testid="slay-mode-settings-page">
      <div className="space-y-1">
        <h3 className="text-base font-semibold">Slay Mode</h3>
        <p className="max-w-[80%] text-sm text-muted-foreground" style={{ textWrap: 'balance' }}>
          Which waiting tasks Slay Mode takes you through, in what order, and how it moves between
          them.
        </p>
      </div>

      {/* Side by side once the settings pane fits both (the pane, not the window, decides). */}
      <div className="@container">
        <div className="grid items-start gap-6 @min-[54rem]:grid-cols-[minmax(0,32rem)_minmax(0,1fr)]">
          <div
            className="rounded-xl border border-border bg-card py-3.5 pr-4 pl-6"
            data-testid="slay-mode-settings-card"
          >
            <div className="mb-1.5 flex items-center justify-between gap-3">
              <span className="text-sm font-semibold">Rules</span>
              {board && (
                <span
                  className="text-xs whitespace-nowrap text-muted-foreground"
                  data-testid="slay-mode-settings-count"
                >
                  <b className="font-medium tabular-nums text-foreground">{data.queue.length}</b> of{' '}
                  {data.waiting.length} waiting tasks
                </span>
              )}
            </div>

            <Section
              id="take"
              title="Take tasks where"
              tip="Which waiting tasks Slay Mode takes. With spaces on, the space the sidebar shows decides; else these conditions (none: every one)."
              summary={
                data.space
                  ? `In ${data.space.name}`
                  : n === 0
                    ? 'Every waiting task'
                    : `${n} condition${n === 1 ? '' : 's'}`
              }
              action={
                !data.space &&
                settings.conditions.items.length > 0 && <AddCondition editor={editor} />
              }
            >
              {data.space ? (
                <p className="text-xs text-muted-foreground" data-testid="slay-mode-settings-space">
                  The tasks in your current space,{' '}
                  <b className="font-medium text-foreground">{data.space.name}</b>
                </p>
              ) : (
                <ConditionBuilder editor={editor} />
              )}
            </Section>

            <Section
              id="left-out"
              title="Hidden tasks"
              tip="Tasks Slay Mode never takes, whatever the conditions — an orchestrator, say. Hide one from its right-click or ⋮ menu."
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
              tip="Which task comes first. With spaces on, the space the sidebar shows decides; else these rules: each breaks the ties of the one above, then the longest waiting goes first."
              summary={
                data.space
                  ? `As in ${data.space.name}`
                  : settings.sorts.map((r) => SORT_LABELS[r.field].label).join(', then ')
              }
              action={
                !data.space && (
                  <AddSort
                    value={settings.sorts}
                    onChange={(edit) => update((s) => ({ sorts: edit(s.sorts) }))}
                    fields={sortFields}
                  />
                )
              }
            >
              {data.space ? (
                <p
                  className="text-xs text-muted-foreground"
                  data-testid="slay-mode-settings-space-order"
                >
                  The order of your current space,{' '}
                  <b className="font-medium text-foreground">{data.space.name}</b>
                </p>
              ) : (
                <SortRules
                  value={settings.sorts}
                  onChange={(edit) => update((s) => ({ sorts: edit(s.sorts) }))}
                  fields={sortFields}
                />
              )}
            </Section>

            <Section
              id="moving"
              title="Moving on"
              tip="When Slay Mode moves on to the next task, how the next one comes in, and whether it starts with the keys in it (Focused) or on Slay Mode's controls until ⏎ (Unfocused)"
              summary={`${SLAY_MODE_ADVANCES.find((a) => a.key === settings.advance)?.label} · slide ${SLAY_MODE_SLIDES.find((x) => x.key === settings.slide)?.label.toLowerCase()} · ${SLAY_MODE_TASK_FOCUSES.find((x) => x.key === settings.taskFocus)?.label.toLowerCase()}`}
              defaultOpen={false}
            >
              <Line label="After you reply">
                <Choice
                  value={settings.advance}
                  options={SLAY_MODE_ADVANCES}
                  onChange={(advance) => update({ advance })}
                  testId="slay-mode-settings-advance"
                />
              </Line>
              <Line label="Slide between tasks">
                <Choice
                  value={settings.slide}
                  options={SLAY_MODE_SLIDES}
                  onChange={(slide) => update({ slide })}
                  testId="slay-mode-settings-slide"
                />
              </Line>
              <Line label="Tasks start">
                <Choice
                  value={settings.taskFocus}
                  options={SLAY_MODE_TASK_FOCUSES}
                  onChange={(taskFocus) => update({ taskFocus })}
                  testId="slay-mode-settings-task-focus"
                />
              </Line>
            </Section>

            <Section
              id="confirm"
              title="Confirm"
              tip="Ask before an action runs on the task shown, naming the task: a key pressed as Slay Mode moves on doesn't land on the next task unseen."
              summary={
                SLAY_MODE_CONFIRM_ACTIONS.filter((a) => settings.confirm[a])
                  .map((a) => CONFIRM_LABELS[a])
                  .join(', ') || 'Never'
              }
              defaultOpen={false}
            >
              {SLAY_MODE_CONFIRM_ACTIONS.map((action) => (
                <Line key={action} label={`Ask before ${CONFIRM_LABELS[action]}`}>
                  <Switch
                    checked={settings.confirm[action]}
                    onCheckedChange={(on) =>
                      update((s) => ({ confirm: { ...s.confirm, [action]: on } }))
                    }
                    data-testid={`slay-mode-settings-confirm-${action}`}
                  />
                </Line>
              ))}
            </Section>

            <Section
              id="header-buttons"
              title="Header buttons"
              tip="The buttons above the task shown, in order. Drag a line to move its button; a hidden button's key still works."
              summary={
                settings.headerButtons
                  .filter((b) => b.shown)
                  .map((b) => HEADER_BUTTON_LOOK[b.action].label)
                  .join(', ') || 'None'
              }
              defaultOpen={false}
            >
              <SlayModeHeaderButtonsEditor
                value={settings.headerButtons}
                onChange={(edit) => update((s) => ({ headerButtons: edit(s.headerButtons) }))}
              />
            </Section>

            <Section
              id="session"
              title="Session"
              tip="How a session runs: its breaks (Settings › Rest), the Timeline, its history."
              summary={`${RHYTHM_LABELS[settings.rest.rhythm]} · history ${slayModeKeepLabel(
                settings.historyKeepDays
              ).toLowerCase()}`}
              defaultOpen={false}
            >
              <Line label="Breaks">
                <button
                  type="button"
                  onClick={openRestSettings}
                  data-testid="slay-mode-settings-open-rest"
                  className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  {RHYTHM_LABELS[settings.rest.rhythm]}
                  <ChevronRight className="size-3" />
                </button>
              </Line>
              <Line label="Timeline">
                <Switch
                  checked={slayModePanelsOnScreen(settings.layout).includes('timeline')}
                  onCheckedChange={() =>
                    update((s) => ({ layout: toggleSlayModePanel(s.layout, 'timeline') }))
                  }
                  data-testid="slay-mode-settings-timeline"
                />
              </Line>
              <Line label="Keep history">
                <Choice
                  value={String(settings.historyKeepDays)}
                  options={SLAY_MODE_HISTORY_KEEP_DAYS.map((d) => ({
                    key: String(d),
                    label: slayModeKeepLabel(d)
                  }))}
                  onChange={(d) => {
                    const keepDays = Number(d)
                    update({ historyKeepDays: keepDays })
                    // Older sessions go now, not when Slay Mode next opens.
                    // A hub older than `history.slayMode` keeps none: nothing to drop.
                    if (keepDays > 0)
                      void hubKeepsSlayModeHistory()
                        .then((keeps) =>
                          keeps
                            ? getTrpcClient().history.slayMode.prune.mutate({ keepDays })
                            : undefined
                        )
                        .catch(() => undefined)
                  }}
                  testId="slay-mode-settings-keep-history"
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
              counts={SLAY_MODE_REASONS.map((r) => ({ ...r, count: waitingFor(r.key) }))}
              chipsOf={data.space ? null : smartChipsOf(settings.sorts, data.facts)}
            />
          )}
        </div>
      </div>
    </div>
  )
}

const CONFIRM_LABELS: Record<SlayModeConfirmAction, string> = {
  backToTodo: 'Back to Todo',
  done: 'Done'
}

/** The ✕ that brings a task left out back into Slay Mode. */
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
          aria-label="Show in Slay Mode"
          data-testid="slay-mode-bring-back"
          onClick={() => onBringBack(taskId)}
          className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <X className="size-3" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" className="text-xs">
        Show in Slay Mode
      </TooltipContent>
    </Tooltip>
  )
}

/** The open tasks left out of Slay Mode, each with a ✕ to bring it back. */
function LeftOutList({
  tasks,
  projects,
  onBringBack
}: {
  tasks: readonly Task[]
  projects: SlayModeBoard['projects']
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
    <div data-testid="slay-mode-left-out">
      {tasks.map((t) => (
        <div
          key={t.id}
          data-testid="slay-mode-left-out-row"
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
  counts,
  chipsOf
}: {
  queue: readonly WaitingTask<Task>[]
  left: readonly WaitingTask<Task>[]
  /** Tasks left out by hand: their rows offer bringing them back. */
  leftOutIds: readonly string[]
  onBringBack: (taskId: string) => void
  projects: SlayModeBoard['projects']
  counts: ReadonlyArray<{ key: SlayModeReason; label: string; count: number }>
  /** A queued task's Smart chips, while the order has a Smart rule; null: none. */
  chipsOf: ((w: WaitingTask<Task>) => SmartChips) | null
}): React.JSX.Element {
  const now = useNow(60_000)
  const colorOf = new Map(projects.map((p) => [p.id, p.color]))
  const row = (w: WaitingTask<Task>, n: number | null): React.JSX.Element => (
    <div
      key={w.task.id}
      data-testid="slay-mode-preview-row"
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
      {n != null && chipsOf && <SmartChipRow chips={chipsOf(w)} />}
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
      data-testid="slay-mode-preview"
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
                    data-testid={`slay-mode-settings-reason-${c.key}-count`}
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
        <div data-testid="slay-mode-preview-queue">{queue.map((w, i) => row(w, i + 1))}</div>
      )}
      {left.length > 0 && (
        <div data-testid="slay-mode-preview-left">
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
