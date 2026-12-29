/**
 * Slay Mode: a mode that takes over the window and walks you through the tasks waiting
 * on you, one whole task page at a time. Answer one and it is slain; Slay Mode moves on
 * to the next. A session (entering the mode) may run against a clock.
 *
 * Pure: which tasks wait on you and why (`waitingTasks`), which of them Slay Mode takes
 * and in what order (`slayModeQueue`), how it moves between them, its settings, and how
 * a session counts what you slew and finished (`tallySession`). The app feeds in the
 * board and the agents' states.
 */
import {
  isTaskSnoozed,
  taskAgentGroup,
  type NeedsYouScope,
  type Task,
  type TaskStage
} from '@slayzone/task-contracts'
import type { TaskLayout } from '@slayzone/task-contracts'
import {
  isConditionGroup,
  parseConditionsOf,
  treeMatches,
  type ConditionGroupOf,
  type ConditionOf
} from './task-conditions'
import {
  DEFAULT_SLAY_MODE_LAYOUT,
  parseLegacySlayModePanels,
  parseSlayModeLayout,
  slayModeLayoutFromLegacy
} from './slay-mode-layout'
import {
  DEFAULT_REST_SETTINGS,
  REST_SETTING_KEY,
  restFromSettingValue,
  type RestSettings
} from '@slayzone/rest'
import {
  DEFAULT_SMART_WEIGHTS,
  parseSmartWeights,
  smartCompare,
  type SmartContext,
  type SmartWeights
} from './slay-mode-smart'

/**
 * Why a task waits on you (it is in the Needs-you agent group, `agentGroup`): `asks` — an agent blocked on a question, a plan to approve or an MCP server's
 * request for input (the key predates the removal of report asks and stays: settings
 * store it); `permission` — an agent waits for you to allow a tool; `error` — its main
 * agent stopped with an error; `new` — a new task nobody touched yet (`untouched`: no real turn of its agent), its agent at its
 * prompt or not started; `finished` — its main agent finished its turn (or is gone);
 * `background` — it finished its turn but subagents or background jobs still run. (A
 * retired `idle` — an agent idle at its prompt — is dropped from stored settings.)
 */
export type SlayModeReason = 'asks' | 'permission' | 'error' | 'new' | 'finished' | 'background'

/**
 * The reasons, in the order `waitReason` tries them: a task waiting for several counts
 * under the first that fits. `hint`: what the reason means, one line.
 */
export const SLAY_MODE_REASONS: ReadonlyArray<{
  key: SlayModeReason
  label: string
  hint: string
}> = [
  {
    key: 'asks',
    label: 'Has a question',
    hint: 'An agent asked you something or wants a plan approved'
  },
  { key: 'permission', label: 'Needs permission', hint: 'An agent waits for you to allow a tool' },
  { key: 'error', label: 'Crashed', hint: 'Its agent stopped with an error' },
  { key: 'new', label: 'New', hint: 'A new task nobody looked at yet' },
  { key: 'finished', label: 'Done', hint: 'Its agent finished its turn' },
  {
    key: 'background',
    label: 'Background work',
    hint: 'Its agent finished its turn; subagents or background jobs still run'
  }
]

const REASON_KEYS: readonly string[] = SLAY_MODE_REASONS.map((r) => r.key)

/** What blocks a task's agent on you: a question (or plan, or input), or a permission. */
export type SlayModeBlocker = 'question' | 'permission'

export type SlayModeAdvance = 'instant' | 'countdown' | 'manual'

/** How one task gives way to the next: sliding up / down, sideways, or not at all. */
export type SlayModeSlideStyle = 'vertical' | 'horizontal' | 'off'

export const SLAY_MODE_SLIDES: ReadonlyArray<{ key: SlayModeSlideStyle; label: string }> = [
  { key: 'vertical', label: 'Up and down' },
  { key: 'horizontal', label: 'Sideways' },
  { key: 'off', label: 'Off' }
]

/**
 * Where the keys are as a task shows (entering Slay Mode, next / previous, a pick from
 * the queue): on Slay Mode's controls until you go in (⏎), or in the task's question,
 * chat or terminal at once.
 */
export type SlayModeTaskFocus = 'unfocused' | 'focused'

export const SLAY_MODE_TASK_FOCUSES: ReadonlyArray<{ key: SlayModeTaskFocus; label: string }> = [
  { key: 'unfocused', label: 'Unfocused' },
  { key: 'focused', label: 'Focused' }
]

export const SLAY_MODE_ADVANCES: ReadonlyArray<{ key: SlayModeAdvance; label: string }> = [
  { key: 'instant', label: 'At once' },
  { key: 'countdown', label: 'After 3 s' },
  { key: 'manual', label: 'Manually' }
]

/** A session length as shown: "25 min", or "No limit" for 0. */
export const slayModeLengthLabel = (minutes: number): string =>
  minutes ? `${minutes} min` : 'No limit'

/** How long "After 3 s" waits before moving on. */
export const SLAY_MODE_COUNTDOWN_MS = 3_000

/**
 * The top-left corner Slay Mode shows its name in: one of eight looks, a different one
 * each time Slay Mode opens. Every one is as tall as the others.
 */
export const SLAY_MODE_CORNERS = [
  'ring',
  'tile',
  'combo',
  'neon',
  'blade',
  'badge',
  'stack',
  'ember'
] as const
export type SlayModeCorner = (typeof SLAY_MODE_CORNERS)[number]

/** A corner as drawn: a look no longer offered (e.g. the removed `prompt`) shows as Ring. */
export function toSlayModeCorner(value: unknown): SlayModeCorner {
  return (SLAY_MODE_CORNERS as readonly unknown[]).includes(value)
    ? (value as SlayModeCorner)
    : 'ring'
}

/**
 * The corner for this opening: any of the eight but `previous` (the last one shown). A
 * `previous` no longer offered (e.g. the removed `prompt`) excludes nothing.
 */
export function nextSlayModeCorner(
  previous: string | null,
  random: () => number = Math.random
): SlayModeCorner {
  const pool = SLAY_MODE_CORNERS.filter((c) => c !== previous)
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))]
}

// ── Which tasks: conditions ─────────────────────────────────────────────────────

/**
 * What Slay Mode's conditions ask of a waiting task ("Take tasks where …"): the Tasks
 * block's condition tree over Slay Mode's own fields. Lists (`reason`, `project`,
 * `status`, `priority`, `tags`): any of / none of the values; none picked: no
 * constraint. `waited`: minutes waiting, at least / under. Flags: `controlled` (another
 * task orchestrates it), `blocked` (marked blocked), `subtask`, `pinned`, `open` (in a
 * tab).
 */
export const SLAY_MODE_CONDITION_FIELDS = [
  'reason',
  'project',
  'status',
  'priority',
  'tags',
  'waited',
  'controlled',
  'blocked',
  'subtask',
  'pinned',
  'open'
] as const
export type SlayModeConditionField = (typeof SLAY_MODE_CONDITION_FIELDS)[number]
export type SlayModeCondition = ConditionOf<SlayModeConditionField>
export type SlayModeConditions = ConditionGroupOf<SlayModeConditionField>

export function slayModeFieldKind(field: SlayModeConditionField): 'list' | 'number' | 'flag' {
  switch (field) {
    case 'reason':
    case 'project':
    case 'status':
    case 'priority':
    case 'tags':
      return 'list'
    case 'waited':
      return 'number'
    default:
      return 'flag'
  }
}

// ── In what order: sort rules ───────────────────────────────────────────────────

/**
 * What Slay Mode orders by, rule after rule ("Waiting reason, then Priority, then Time
 * waiting"). `rank` fields put the values picked first, in the order picked (the rest
 * after, tied); `value` and `flag` fields sort one way or the other. Tasks without a
 * value (no due date, no estimate) go last either way.
 */
export const SLAY_MODE_SORT_FIELDS = [
  'reason',
  'project',
  'status',
  'tags',
  'agent',
  'priority',
  'waited',
  'due',
  'estimate',
  'activity',
  'created',
  'title',
  'pinned',
  'open',
  'overdue',
  'controlled',
  'subtask',
  'smart'
] as const
export type SlayModeSortField = (typeof SLAY_MODE_SORT_FIELDS)[number]
export type SlayModeSortKind = 'rank' | 'value' | 'flag' | 'smart'

/** Each sort field: its kind and, for value / flag fields, what `asc` / `desc` read as and its default. */
export const SLAY_MODE_SORTS: Record<
  SlayModeSortField,
  { kind: SlayModeSortKind; dirs?: readonly [string, string]; dir?: 'asc' | 'desc' }
> = {
  reason: { kind: 'rank' },
  project: { kind: 'rank' },
  status: { kind: 'rank' },
  tags: { kind: 'rank' },
  agent: { kind: 'rank' },
  priority: { kind: 'value', dirs: ['Urgent first', 'Lowest first'], dir: 'asc' },
  waited: { kind: 'value', dirs: ['Longest first', 'Shortest first'], dir: 'asc' },
  due: { kind: 'value', dirs: ['Soonest first', 'Latest first'], dir: 'asc' },
  estimate: { kind: 'value', dirs: ['Smallest first', 'Largest first'], dir: 'asc' },
  activity: { kind: 'value', dirs: ['Least recent first', 'Most recent first'], dir: 'desc' },
  created: { kind: 'value', dirs: ['Oldest first', 'Newest first'], dir: 'desc' },
  title: { kind: 'value', dirs: ['A → Z', 'Z → A'], dir: 'asc' },
  pinned: { kind: 'flag', dirs: ['Pinned first', 'Pinned last'], dir: 'asc' },
  open: { kind: 'flag', dirs: ['Open first', 'Open last'], dir: 'asc' },
  overdue: { kind: 'flag', dirs: ['Overdue first', 'Overdue last'], dir: 'asc' },
  controlled: { kind: 'flag', dirs: ['Orchestrated first', 'Orchestrated last'], dir: 'desc' },
  subtask: { kind: 'flag', dirs: ['Sub-tasks first', 'Sub-tasks last'], dir: 'desc' },
  smart: { kind: 'smart' }
}

/**
 * One sort rule. `order`: a rank field's values picked to go first, in that order (the
 * rest follow, tied); `dir`: a value / flag field's direction; `weights`: the Smart
 * rule's blend (./slay-mode-smart), on that rule only.
 */
export interface SlayModeSort {
  field: SlayModeSortField
  dir: 'asc' | 'desc'
  order: string[]
  weights?: SmartWeights
}

/**
 * A new rule on `field`, at its defaults (a reason rank: every reason, in their order;
 * Smart: the Balanced weights).
 */
export function sortRule(field: SlayModeSortField, order: string[] = []): SlayModeSort {
  const rule: SlayModeSort = {
    field,
    dir: SLAY_MODE_SORTS[field].dir ?? 'asc',
    order: field === 'reason' && order.length === 0 ? [...REASON_KEYS] : order
  }
  if (field === 'smart') rule.weights = { ...DEFAULT_SMART_WEIGHTS }
  return rule
}

// ── Settings ────────────────────────────────────────────────────────────────────

export interface SlayModeSettings {
  /** Which waiting tasks Slay Mode takes; no conditions: every one. */
  conditions: SlayModeConditions
  /**
   * Tasks you left out of Slay Mode (an orchestrator, say): never taken, whatever the
   * conditions, and kept off the Queue panel's lists.
   */
  leftOutTaskIds: string[]
  /** In what order, rule after rule; ties: the longest waiting first. */
  sorts: SlayModeSort[]
  /** When Slay Mode moves on after you reply. */
  advance: SlayModeAdvance
  /**
   * Breaks: the rhythm (Off, Pomodoro, Smart), the user's breaks and calendar rules
   * (@slayzone/rest). A Pomodoro's work is the session's length (`slayModeSessionMinutes`).
   */
  rest: RestSettings
  /** The task whose agent the Agent panel shows; null: none picked yet. */
  agentTaskId: string | null
  /**
   * The panels, laid out like a task's (./slay-mode-layout): moved, stacked, split and
   * resized by the same drag and drop. The Timeline's own settings are its instance's.
   */
  layout: TaskLayout
  /** How long Slay Mode's history keeps a session (days); 0: forever. */
  historyKeepDays: number
  /**
   * The task in the spotlight (S): its panel alone — its agent alone, centered at a
   * reading width; anything beside it, full width. The
   * layout (`layout`) kept as it is, back as the spotlight goes.
   */
  spotlight: boolean
  /** The slide between tasks as Slay Mode moves (none under reduced motion either way). */
  slide: SlayModeSlideStyle
  /**
   * Ask before the action runs on the task shown (its confirm dialog names the task), so
   * a key pressed as Slay Mode moves on does not land on the next task. Off: the dialog's
   * "Don't show again", or Settings › Slay Mode.
   */
  confirm: Record<SlayModeConfirmAction, boolean>
  /**
   * How a task shows: unfocused (the keys Slay Mode's until ⏎) or focused (the keys in
   * its question, chat or terminal). ⇧Esc and a click outside the task leave it either way.
   */
  taskFocus: SlayModeTaskFocus
  /**
   * The header's buttons for the task shown, in order, each shown or not (Settings ›
   * Slay Mode). A hidden button's key still works.
   */
  headerButtons: SlayModeHeaderButton[]
}

/** The actions the header can show a button for. */
export const SLAY_MODE_HEADER_ACTIONS = [
  'back-to-todo',
  'snooze',
  'block',
  'done',
  'not-now'
] as const
export type SlayModeHeaderAction = (typeof SLAY_MODE_HEADER_ACTIONS)[number]

export interface SlayModeHeaderButton {
  action: SlayModeHeaderAction
  shown: boolean
}

/** The header's actions Slay Mode asks about before running them. */
export const SLAY_MODE_CONFIRM_ACTIONS = ['backToTodo', 'done'] as const
export type SlayModeConfirmAction = (typeof SLAY_MODE_CONFIRM_ACTIONS)[number]

export const isSlayModeConfirmAction = (action: string): action is SlayModeConfirmAction =>
  (SLAY_MODE_CONFIRM_ACTIONS as readonly string[]).includes(action)

/** The choices of how long Slay Mode's history keeps a session (days); 0: forever. */
export const SLAY_MODE_HISTORY_KEEP_DAYS: readonly number[] = [0, 7, 30, 90, 365]

export const slayModeKeepLabel = (days: number): string =>
  days === 0 ? 'Forever' : days === 365 ? '1 year' : `${days} days`

/** The per-user setting Slay Mode's settings are kept under (JSON). */
export const SLAY_MODE_SETTING_KEY = REST_SETTING_KEY

export const DEFAULT_SLAY_MODE_SETTINGS: SlayModeSettings = {
  conditions: { op: 'and', items: [] },
  leftOutTaskIds: [],
  sorts: [sortRule('reason'), sortRule('priority'), sortRule('waited')],
  advance: 'countdown',
  rest: DEFAULT_REST_SETTINGS,
  agentTaskId: null,
  layout: DEFAULT_SLAY_MODE_LAYOUT,
  historyKeepDays: 0,
  spotlight: false,
  slide: 'vertical',
  confirm: { backToTodo: true, done: true },
  taskFocus: 'unfocused',
  // Not now (N) had no button before this setting: hidden unless switched on.
  headerButtons: SLAY_MODE_HEADER_ACTIONS.map((action) => ({
    action,
    shown: action !== 'not-now'
  }))
}

const oneOf = <K extends string>(
  list: ReadonlyArray<{ key: K }>,
  value: unknown,
  fallback: K
): K => (list.some((x) => x.key === value) ? (value as K) : fallback)

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const strings = (v: unknown): string[] | null =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string'))] : null

const PRIORITY_VALUES = ['1', '2', '3', '4', '5']

export function parseSlayModeConditions(raw: unknown): SlayModeConditions {
  return parseConditionsOf(raw, {
    fields: SLAY_MODE_CONDITION_FIELDS,
    kind: slayModeFieldKind,
    values: (f, values) =>
      f === 'reason'
        ? values.filter((v) => REASON_KEYS.includes(v))
        : f === 'priority'
          ? values.filter((v) => PRIORITY_VALUES.includes(v))
          : values
  })
}

export function parseSlayModeSorts(raw: readonly unknown[]): SlayModeSort[] {
  const seen = new Set<string>()
  const out: SlayModeSort[] = []
  for (const r of raw) {
    if (!isRecord(r) || typeof r.field !== 'string') continue
    if (!(SLAY_MODE_SORT_FIELDS as readonly string[]).includes(r.field) || seen.has(r.field))
      continue
    const field = r.field as SlayModeSortField
    seen.add(field)
    let order = strings(r.order) ?? []
    if (field === 'reason') order = order.filter((v) => REASON_KEYS.includes(v))
    const rule = sortRule(field, order)
    if (r.dir === 'asc' || r.dir === 'desc') rule.dir = r.dir
    if (field === 'smart') rule.weights = parseSmartWeights(r.weights)
    out.push(rule)
  }
  return out
}

/** The reasons a setting saved before the reasons split stood for. */
const OLD_REASONS: Record<string, SlayModeReason[]> = {
  asks: ['asks', 'permission'],
  error: ['error'],
  finished: ['finished', 'background']
}

/**
 * Settings saved before conditions and sort rules, as rules that take the same tasks in
 * the same order: the chosen projects, the ticked reasons and "Skip orchestrated tasks"
 * as conditions; "Longest waiting first" / "Newest first" as the Time waiting rule.
 */
function legacyRules(
  value: Record<string, unknown>
): Pick<SlayModeSettings, 'conditions' | 'sorts'> {
  const items: SlayModeCondition[] = []
  const projectIds = strings(value.projectIds)
  if (projectIds) items.push({ field: 'project', op: 'is', values: projectIds })
  const reasons = strings(value.reasons)?.filter((r) => r in OLD_REASONS)
  if (reasons && reasons.length < Object.keys(OLD_REASONS).length)
    items.push({ field: 'reason', op: 'is', values: reasons.flatMap((r) => OLD_REASONS[r]) })
  if (value.skipControlled === true) items.push({ field: 'controlled', op: 'not', values: [] })
  return {
    conditions: { op: 'and', items },
    sorts: [{ ...sortRule('waited'), dir: value.order === 'newest' ? 'desc' : 'asc' }]
  }
}

/**
 * The stored setting, every value checked; anything missing or unknown: its default. A
 * setting saved before conditions and sort rules keeps taking the same tasks in the same
 * order (`legacyRules`).
 */
export function parseSlayModeSettings(raw: string | null | undefined): SlayModeSettings {
  let value: unknown = null
  try {
    value = raw ? JSON.parse(raw) : null
  } catch {
    value = null
  }
  const d = DEFAULT_SLAY_MODE_SETTINGS
  if (!isRecord(value)) return d
  const rules =
    'conditions' in value || 'sorts' in value
      ? {
          conditions: parseSlayModeConditions(value.conditions),
          sorts: Array.isArray(value.sorts) ? parseSlayModeSorts(value.sorts) : d.sorts
        }
      : legacyRules(value)
  return {
    ...rules,
    leftOutTaskIds: strings(value.leftOutTaskIds) ?? d.leftOutTaskIds,
    advance: oneOf(SLAY_MODE_ADVANCES, value.advance, d.advance),
    // Saved before rhythms: the session length as one (No limit: Off; a length: Pomodoro).
    // "When time is up: End the session" is gone: Slay Mode never closes by itself.
    rest: restFromSettingValue(value),
    agentTaskId: typeof value.agentTaskId === 'string' ? value.agentTaskId : d.agentTaskId,
    // Kept before the panels were a layout: their order, which were shown, widths.
    layout:
      parseSlayModeLayout(value.layout) ??
      slayModeLayoutFromLegacy(
        parseLegacySlayModePanels(value.panels, value.timeline),
        isRecord(value.timelineSettings) ? value.timelineSettings : {}
      ),
    historyKeepDays:
      typeof value.historyKeepDays === 'number' &&
      SLAY_MODE_HISTORY_KEEP_DAYS.includes(value.historyKeepDays)
        ? value.historyKeepDays
        : d.historyKeepDays,
    spotlight: typeof value.spotlight === 'boolean' ? value.spotlight : d.spotlight,
    slide: oneOf(SLAY_MODE_SLIDES, value.slide, d.slide),
    confirm: parseConfirm(value.confirm),
    taskFocus: oneOf(SLAY_MODE_TASK_FOCUSES, value.taskFocus, d.taskFocus),
    headerButtons: parseHeaderButtons(value.headerButtons)
  }
}

/**
 * The header's buttons as kept, in their order; an unknown or repeated one dropped, a
 * missing one (a button added since) after the rest, as by default.
 */
function parseHeaderButtons(raw: unknown): SlayModeHeaderButton[] {
  const d = DEFAULT_SLAY_MODE_SETTINGS.headerButtons
  if (!Array.isArray(raw)) return d
  const out: SlayModeHeaderButton[] = []
  for (const item of raw) {
    if (!isRecord(item)) continue
    const known = d.find((b) => b.action === item.action)
    if (!known || out.some((b) => b.action === known.action)) continue
    out.push({
      action: known.action,
      shown: typeof item.shown === 'boolean' ? item.shown : known.shown
    })
  }
  return [...out, ...d.filter((b) => !out.some((o) => o.action === b.action))]
}

/**
 * Each action asked about unless stored as off (`false`); anything else: on. Back to Todo
 * took Acknowledge's place: the answer kept for Acknowledge carries over.
 */
function parseConfirm(raw: unknown): SlayModeSettings['confirm'] {
  const stored = isRecord(raw) ? raw : {}
  const d = DEFAULT_SLAY_MODE_SETTINGS.confirm
  const backToTodo =
    typeof stored.backToTodo === 'boolean'
      ? stored.backToTodo
      : typeof stored.acknowledge === 'boolean'
        ? stored.acknowledge
        : d.backToTodo
  return {
    backToTodo,
    done: typeof stored.done === 'boolean' ? stored.done : d.done
  }
}

/** How long a session counts down: a Pomodoro's work; 0 (no countdown) for Off and Smart. */
export const slayModeSessionMinutes = (settings: Pick<SlayModeSettings, 'rest'>): number =>
  settings.rest.rhythm === 'pomodoro' ? settings.rest.pomodoro.workMinutes : 0

/**
 * The projects the conditions take every task from (a top-level "Project is any of …"
 * every taken task meets); empty when they don't narrow by project.
 */
export function slayModeProjectIds(conditions: SlayModeConditions): string[] {
  if (conditions.op === 'or' && conditions.items.length > 1) return []
  const out = new Set<string>()
  for (const it of conditions.items)
    if (!isConditionGroup(it) && it.field === 'project' && it.op === 'is')
      for (const v of it.values) out.add(v)
  return [...out]
}

// ── Waiting tasks ───────────────────────────────────────────────────────────────

/** The task fields Slay Mode reads. */
export type SlayModeTask = Pick<
  Task,
  | 'id'
  | 'project_id'
  | 'parent_id'
  | 'title'
  | 'status'
  | 'priority'
  | 'due_date'
  | 'task_size_estimate'
  | 'agent_id'
  | 'pinned'
  | 'is_blocked'
  | 'archived_at'
  | 'needs_attention'
  | 'needs_attention_at'
  | 'untouched'
  | 'accepted_at'
  | 'agent_state_at'
  | 'last_interaction_at'
  | 'created_at'
  | 'snoozed_until'
> &
  Partial<Pick<Task, 'blocked_until' | 'blocked_now'>>

/**
 * Why a task waits on you, by the shared agent group (`agentGroup`); null when it
 * doesn't. `scope`: what the Needs you rules say of it (`taskNeedsYouScope`). A blocker
 * (an agent blocked on a question / permission; `true`: a blocker of unknown kind,
 * counted a question) wins, then an error, then a new task nobody touched yet (`new`),
 * then any other stop: with subagents or jobs still running (`background`) or not.
 * Unread alone never makes a task wait on you, and a snoozed one waits on no one,
 * asking or not (`snooze.ts` in @slayzone/task-contracts). `stage`: a done task waits on
 * no one.
 */
export function waitReason(
  task: Pick<Task, 'needs_attention' | 'snoozed_until' | 'is_blocked'> &
    Partial<Pick<Task, 'untouched' | 'blocked_now'>>,
  mainState: string | undefined,
  blocker: SlayModeBlocker | boolean | null | undefined,
  scope: NeedsYouScope,
  stage: TaskStage = 'open'
): SlayModeReason | null {
  const state = mainState as Parameters<typeof taskAgentGroup>[1]
  if (taskAgentGroup(task, state, !!blocker, stage, scope) !== 'needs-you') return null
  if (blocker) return blocker === 'permission' ? 'permission' : 'asks'
  if (mainState === 'error') return 'error'
  if (task.untouched) return 'new'
  return mainState === 'background' ? 'background' : 'finished'
}

/**
 * Since when (epoch ms) `task` needs you: when it was flagged unread
 * (`needs_attention_at`), else a new task nobody touched yet (`untouched`) since it was
 * accepted from triage (`accepted_at`) or else created, else (an agent waiting or
 * errored) when its agent got there (`agent_state_at`), else (a hub too old to say) its
 * last interaction. Null: unknown.
 */
export function needsYouSince(
  task: Pick<
    Task,
    | 'needs_attention'
    | 'needs_attention_at'
    | 'agent_state_at'
    | 'last_interaction_at'
    | 'untouched'
    | 'accepted_at'
    | 'created_at'
  >
): number | null {
  if (task.needs_attention && task.needs_attention_at != null) return task.needs_attention_at
  if (task.untouched) {
    if (task.accepted_at != null) return task.accepted_at
    const created = Date.parse(task.created_at)
    if (Number.isFinite(created)) return created
  }
  return task.agent_state_at ?? task.last_interaction_at ?? null
}

/** A task waiting on you: why, and since when (null: unknown). */
export interface WaitingTask<T extends SlayModeTask = SlayModeTask> {
  task: T
  reason: SlayModeReason
  since: number | null
}

/** What `waitingTasks` reads: the board, every agent's state, what blocks each. */
export interface WaitingInput<T extends SlayModeTask> {
  tasks: readonly T[]
  /** A task's main agent state (`taskId:taskId`), or undefined without one. */
  stateOf: (taskId: string) => string | undefined
  /** What blocks each task's agents on the user (`useTaskBlockers`); absent: nothing. */
  blockers?: ReadonlyMap<string, SlayModeBlocker>
  /** Tasks blocked by a task not yet there (the board's blocked set); the flag set by
   *  hand (`is_blocked`) counts either way. */
  blockedIds?: ReadonlySet<string>
  /** Where a task's status puts it (`taskStage`): a done task waits on no one, one in
   *  triage as new. */
  stageOf: (task: T) => TaskStage
  /** What the Needs you rules say of a task (`taskNeedsYouScope`). */
  scopeOf: (task: T) => NeedsYouScope
  /** The clock snoozes are measured against (epoch ms). */
  now: number
}

/**
 * Every task waiting on you, in board order, whatever Slay Mode's settings: the count a
 * session's "slain" is judged on. The ones in Needs you (`waitReason`); a task in triage
 * waits in Triage mode instead (`triageTasks`), unless the Needs you rules let it in (its
 * agent asking). Archived and done tasks left out, snoozed ones until their snooze lapses
 * (`snoozed_until` after `now`): snoozing is "not now" — and blocked ones (by hand or by
 * a task not yet there) until unblocked, unless their agent asks something (a question,
 * a permission): blocked is "not until that clears".
 */
export function waitingTasks<T extends SlayModeTask>(input: WaitingInput<T>): WaitingTask<T>[] {
  const out: WaitingTask<T>[] = []
  for (const task of input.tasks) {
    const stage = input.stageOf(task)
    if (task.archived_at || stage === 'done') continue
    if (isTaskSnoozed(task, input.now)) continue
    const blocker = input.blockers?.get(task.id) ?? null
    if (!blocker && (task.is_blocked || task.blocked_now || input.blockedIds?.has(task.id)))
      continue
    const reason = waitReason(task, input.stateOf(task.id), blocker, input.scopeOf(task), stage)
    if (reason) out.push({ task, reason, since: needsYouSince(task) })
  }
  return out
}

/** Epoch ms of an ISO time; none or unreadable: never (sorts last). */
function timeOrNever(iso: string | null | undefined): number {
  const at = iso ? Date.parse(iso) : Number.NaN
  return Number.isFinite(at) ? at : Number.POSITIVE_INFINITY
}

/**
 * Tasks out of the queue for now that come back on their own: snoozed (until the snooze
 * lapses or what it waits on gets there) and blocked (until what blocks it clears; an
 * agent asking still waits on you, `waitingTasks`). A task both counts as snoozed. Only
 * the ones Slay Mode would take once back (in the Needs you rules, `slayModeTakes`,
 * judged as woken: unread, since `now`) — so not done, archived, in triage (they wake
 * to Triage) or left out. Soonest back first (`snoozed_until`, `blocked_until`; none: last),
 * else in board order.
 */
export function snoozedAndBlockedTasks<T extends SlayModeTask>(
  input: WaitingInput<T>,
  rules: Pick<SlayModeRules, 'conditions' | 'leftOutTaskIds'>,
  facts: SlayModeFacts
): { snoozed: T[]; blocked: T[] } {
  const snoozed: T[] = []
  const blocked: T[] = []
  for (const task of input.tasks) {
    const stage = input.stageOf(task)
    if (task.archived_at || stage !== 'open') continue
    const isSnoozed = isTaskSnoozed(task, input.now)
    const isBlocked =
      !isSnoozed &&
      !input.blockers?.has(task.id) &&
      (task.is_blocked || !!task.blocked_now || !!input.blockedIds?.has(task.id))
    if (!isSnoozed && !isBlocked) continue
    // As it comes back: unread, nothing holding it.
    const woken: T = {
      ...task,
      snoozed_until: null,
      is_blocked: false,
      blocked_now: false,
      needs_attention: true,
      needs_attention_at: input.now
    }
    // Its agent at work comes back once it stops: judged as stopped then. Outside the
    // Needs you rules it doesn't come back to the queue.
    const scope = input.scopeOf(task)
    const reason =
      waitReason(woken, input.stateOf(task.id), null, scope, stage) ??
      (scope.stopped ? 'finished' : null)
    if (!reason) continue
    if (!slayModeTakes(rules, { task: woken, reason, since: input.now }, facts)) continue
    ;(isSnoozed ? snoozed : blocked).push(task)
  }
  // Stable sorts: board order breaks ties.
  snoozed.sort((a, b) => timeOrNever(a.snoozed_until) - timeOrNever(b.snoozed_until))
  blocked.sort((a, b) => timeOrNever(a.blocked_until) - timeOrNever(b.blocked_until))
  return { snoozed, blocked }
}

/** What Slay Mode's rules read besides the task and why it waits. */
export interface SlayModeFacts {
  /** Epoch ms ("waiting at least 30 min", overdue). */
  now: number
  /** Tasks another task orchestrates. */
  controlledIds: ReadonlySet<string>
  /** Tasks open in a tab. */
  openTabIds: ReadonlySet<string>
  /** A task's tag ids. */
  tagsOf: (taskId: string) => readonly string[]
  /**
   * The tasks of the space the sidebar shows, in its order (`spaceTaskOrder`): they are the
   * ones taken, in that order, and the conditions and sorts don't apply. Absent or null: no
   * space or one with its own Slay Mode rules (`ownSlayModeRules`), the conditions pick and
   * the sorts order.
   */
  spaceTaskIds?: ReadonlySet<string> | null
  /**
   * A "Project is any of" condition with no project takes nothing, as in a sidebar block: a
   * space's own rules, whose projects an erasure may remove (it never widens them to every
   * project). Absent: it constrains nothing.
   */
  emptyProjectTakesNone?: boolean
  /** What the Smart rule reads besides the clock; absent: no meeting, no meter, no next turn time estimate. */
  smart?: Omit<SmartContext, 'now'>
}

const NO_SMART_CONTEXT: Omit<SmartContext, 'now'> = {
  meetingInMinutes: null,
  restMeter: null,
  nextTurnTimeEstimateOf: () => null
}

/** The Smart rule's context from the facts. */
export function smartContextOf(facts: SlayModeFacts): SmartContext {
  return { ...(facts.smart ?? NO_SMART_CONTEXT), now: facts.now }
}

/** Today (YYYY-MM-DD, as due dates are kept), as the board reads it. */
const todayOf = (now: number): string => new Date(now).toISOString().slice(0, 10)

type RuleField = SlayModeConditionField | SlayModeSortField

function listValues<T extends SlayModeTask>(
  field: RuleField,
  w: WaitingTask<T>,
  facts: SlayModeFacts
): readonly string[] {
  switch (field) {
    case 'reason':
      return [w.reason]
    case 'project':
      return [w.task.project_id]
    case 'status':
      return [w.task.status]
    case 'priority':
      return [String(w.task.priority)]
    case 'tags':
      return facts.tagsOf(w.task.id)
    case 'agent':
      return [w.task.agent_id]
    default:
      return []
  }
}

function flagOf<T extends SlayModeTask>(
  field: RuleField,
  w: WaitingTask<T>,
  facts: SlayModeFacts
): boolean {
  switch (field) {
    case 'controlled':
      return facts.controlledIds.has(w.task.id)
    case 'blocked':
      return !!w.task.is_blocked
    case 'subtask':
      return !!w.task.parent_id
    case 'pinned':
      return !!w.task.pinned
    case 'open':
      return facts.openTabIds.has(w.task.id)
    case 'overdue':
      return !!w.task.due_date && w.task.due_date < todayOf(facts.now)
    default:
      return false
  }
}

function conditionHolds<T extends SlayModeTask>(
  c: SlayModeCondition,
  w: WaitingTask<T>,
  facts: SlayModeFacts
): boolean {
  const kind = slayModeFieldKind(c.field)
  if (kind === 'number') {
    if (w.since == null) return false
    const minutes = (facts.now - w.since) / 60_000
    const limit = Number(c.values[0])
    return c.op === 'lt' ? minutes < limit : minutes >= limit
  }
  if (kind === 'flag') return flagOf(c.field, w, facts) === (c.op === 'is')
  if (c.values.length === 0)
    return !(facts.emptyProjectTakesNone && c.field === 'project' && c.op === 'is')
  const mine = listValues(c.field, w, facts)
  const any = c.values.some((v) => mine.includes(v))
  return c.op === 'not' ? !any : any
}

/** What decides which waiting tasks Slay Mode takes and in what order. */
export type SlayModeRules = Pick<SlayModeSettings, 'conditions' | 'sorts' | 'leftOutTaskIds'>

/**
 * Whether Slay Mode takes the waiting task: not left out, and in the space
 * (`facts.spaceTaskIds`) or, without one, its conditions hold.
 */
export function slayModeTakes<T extends SlayModeTask>(
  rules: Pick<SlayModeRules, 'conditions' | 'leftOutTaskIds'>,
  w: WaitingTask<T>,
  facts: SlayModeFacts
): boolean {
  if (rules.leftOutTaskIds.includes(w.task.id)) return false
  if (facts.spaceTaskIds) return facts.spaceTaskIds.has(w.task.id)
  return treeMatches(rules.conditions, (c) => conditionHolds(c, w, facts))
}

/**
 * Whether Slay Mode could take the task once it waits on you, whatever for and however
 * long: what its "Working" list shows of a space with its own rules.
 */
export function slayModeMayTake<T extends SlayModeTask>(
  rules: Pick<SlayModeRules, 'conditions' | 'leftOutTaskIds'>,
  task: T,
  facts: SlayModeFacts
): boolean {
  return SLAY_MODE_REASONS.some(({ key: reason }) =>
    [facts.now, Number.NEGATIVE_INFINITY].some((since) =>
      slayModeTakes(rules, { task, reason, since }, facts)
    )
  )
}

/**
 * The tasks left out after leaving `taskId` out (`leave` true) or bringing it back
 * (false); absent: the other way from now. The others stay as they were.
 */
export function toggleLeftOut(
  leftOut: readonly string[],
  taskId: string,
  leave: boolean = !leftOut.includes(taskId)
): string[] {
  const rest = leftOut.filter((id) => id !== taskId)
  return leave ? [...rest, taskId] : rest
}

/** A value rule's key for the task; null: none (goes last). */
function valueKey<T extends SlayModeTask>(
  field: SlayModeSortField,
  w: WaitingTask<T>
): number | string | null {
  const t = w.task
  switch (field) {
    case 'priority':
      return t.priority
    case 'waited':
      return w.since
    case 'due':
      return t.due_date || null
    case 'estimate':
      return t.task_size_estimate ?? null
    case 'activity':
      return t.last_interaction_at ?? null
    case 'created': {
      const ms = t.created_at ? Date.parse(t.created_at) : NaN
      return Number.isNaN(ms) ? null : ms
    }
    case 'title':
      return t.title
    default:
      return null
  }
}

function compareBy<T extends SlayModeTask>(
  rule: SlayModeSort,
  a: WaitingTask<T>,
  b: WaitingTask<T>,
  facts: SlayModeFacts
): number {
  const kind = SLAY_MODE_SORTS[rule.field].kind
  if (kind === 'smart')
    return smartCompare(rule.weights ?? DEFAULT_SMART_WEIGHTS, a, b, smartContextOf(facts))
  if (kind === 'rank') {
    const rank = (w: WaitingTask<T>): number => {
      let best = rule.order.length
      for (const v of listValues(rule.field, w, facts)) {
        const i = rule.order.indexOf(v)
        if (i !== -1 && i < best) best = i
      }
      return best
    }
    return rank(a) - rank(b)
  }
  const sign = rule.dir === 'desc' ? -1 : 1
  if (kind === 'flag')
    return sign * (Number(flagOf(rule.field, b, facts)) - Number(flagOf(rule.field, a, facts)))
  const x = valueKey(rule.field, a)
  const y = valueKey(rule.field, b)
  // No value: last, whichever way.
  if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1
  if (typeof x === 'string' || typeof y === 'string')
    return (
      sign * String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' })
    )
  return sign * (x - y)
}

/**
 * Sort fields that put tasks in groups (a few values, many tasks sharing each): Not now
 * moves a task to the back of its group. The others (Time waiting, Smart, dates, title)
 * only rank: hardly two tasks tie on them.
 */
const GROUPING_SORTS: ReadonlySet<SlayModeSortField> = new Set<SlayModeSortField>([
  'reason',
  'project',
  'status',
  'tags',
  'agent',
  'priority',
  'estimate',
  'pinned',
  'open',
  'overdue',
  'controlled',
  'subtask'
])

/**
 * How many of `sorts`, from the first, put tasks in groups: Not now counts right after
 * them (`slayModeQueue`). None: the whole queue is one group, so Not now goes last.
 */
export function notNowAt(sorts: readonly SlayModeSort[]): number {
  const at = sorts.findIndex((rule) => !GROUPING_SORTS.has(rule.field))
  return at === -1 ? sorts.length : at
}

/**
 * The waiting tasks Slay Mode takes you through, in its order: the ones its conditions
 * take, sorted rule after rule; ties: the longest waiting first (unknown times last),
 * then by id. `notNow`: tasks put back for this session (N), oldest first — each goes
 * behind the other tasks of its group (the leading grouping rules, `notNowAt`), in the
 * order they were put back.
 *
 * In a space (`facts.spaceTaskIds`): its tasks, in its order; Not now ones last.
 */
export function slayModeQueue<T extends SlayModeTask>(
  waiting: readonly WaitingTask<T>[],
  settings: SlayModeRules,
  facts: SlayModeFacts,
  notNow: readonly string[] = []
): WaitingTask<T>[] {
  const taken = waiting.filter((w) => slayModeTakes(settings, w, facts))
  // Not put back: first (-1); put back: by when.
  const deferred = new Map(notNow.map((id, i) => [id, i]))
  const back = (w: WaitingTask<T>): number => deferred.get(w.task.id) ?? -1
  if (facts.spaceTaskIds) {
    const place = new Map([...facts.spaceTaskIds].map((id, i) => [id, i]))
    const placeOf = (w: WaitingTask<T>): number => place.get(w.task.id) ?? 0
    return taken.sort((a, b) => back(a) - back(b) || placeOf(a) - placeOf(b))
  }
  const tie = sortRule('waited')
  const at = notNowAt(settings.sorts)
  return taken.sort((a, b) => {
    for (let i = 0; i <= settings.sorts.length; i++) {
      if (i === at && notNow.length) {
        const d = back(a) - back(b)
        if (d) return d
      }
      const rule = settings.sorts[i]
      if (!rule) break
      const d = compareBy(rule, a, b, facts)
      if (d) return d
    }
    return compareBy(tie, a, b, facts) || a.task.id.localeCompare(b.task.id)
  })
}

/** The task after `currentId` in the queue; the first when it isn't in the queue. */
export function nextInQueue(queueIds: readonly string[], currentId: string | null): string | null {
  const i = currentId ? queueIds.indexOf(currentId) : -1
  return (i === -1 ? queueIds[0] : queueIds[i + 1]) ?? null
}

/** The task before `currentId` in the queue; none from the first or from outside it. */
export function prevInQueue(queueIds: readonly string[], currentId: string | null): string | null {
  const i = currentId ? queueIds.indexOf(currentId) : -1
  return i > 0 ? queueIds[i - 1] : null
}

/**
 * What becomes of the task shown when the queue changes. In the queue: it stays. Closed
 * or gone: Slay Mode moves on. Picked from outside the queue (left out, not taken by the
 * settings, running) and never in it while shown: held — you chose it, and it stays
 * until you move on. Otherwise it fell out of the queue: no longer taken by the settings
 * though it still waits, or dealt with — you acted on its page (replied, answered), or
 * someone answered it elsewhere (`answeredElsewhere`, which the caller reads as
 * `touched`): Slay Mode moves on, as "After you reply" says. Stopped waiting with nobody
 * answering: held, shown until you move on. That is its agent getting going by itself —
 * above all a hibernated agent resuming as its page shows, which for agents other than
 * claude passes through running, and the hub clears unread on any start.
 */
export function shownFate(shown: {
  /** In Slay Mode's queue (waiting, and taken by the settings). */
  inQueue: boolean
  /** Was in the queue at some point while shown (false: picked from outside it). */
  queued: boolean
  /** Waiting on you, whatever the settings. */
  waiting: boolean
  /** Done, canceled, archived, or gone from the board. */
  closed: boolean
  /** Dealt with since it was shown: you acted on its page, or it was answered elsewhere. */
  touched: boolean
}): ShownFate {
  if (shown.inQueue) return 'stays'
  if (shown.closed) return 'moves-on'
  if (!shown.queued) return 'held'
  if (shown.waiting || shown.touched) return 'moves-on'
  return 'held'
}

/**
 * Whether the task shown was answered somewhere other than Slay Mode's page (its tab,
 * another window, the phone): its main agent runs a real turn — for agents whose every
 * `running` is one (`realTurns`: claude, `reportsOnlyRealTurns`; a resume settles
 * `starting → idle`) — or someone interacted with it after it was shown (a message
 * sent bumps `last_interaction_at`). Other agents' `running` alone may be a resume
 * settling, so it does not count.
 */
export function answeredElsewhere(s: {
  /** The task's main agent state; undefined without one. */
  mainState: string | undefined
  /** Every `running` of the main agent's mode is a real turn (`reportsOnlyRealTurns`). */
  realTurns: boolean
  /** The task's `last_interaction_at` (epoch ms); null: none. */
  lastInteractionAt: number | null | undefined
  /** When Slay Mode showed the task (epoch ms). */
  shownAt: number
}): boolean {
  if (s.realTurns && s.mainState === 'running') return true
  return s.lastInteractionAt != null && s.lastInteractionAt > s.shownAt
}

export type ShownFate = 'stays' | 'moves-on' | 'held'

/** "After 3 s" running: from the task shown when it started. */
export interface SlayModeCountdown {
  from: string
}

/**
 * Slay Mode's next move, after any change: the countdown as it now runs (the same
 * object while it keeps running) and, when `show` is present, the task to show (null:
 * none, all slain). Nothing shown, or the task shown gone: the first in line. The task
 * shown dealt with (`shownFate` moves on): Instant shows the next at once, After 3 s
 * starts the countdown (its end shows the first in line), Manual stays; the last one
 * dealt with goes to none at once. Not following (Stay pressed): nothing moves. A running
 * countdown stops once its task is no longer the one moving on, or the setting changed.
 */
export function slayModeStep(s: {
  currentId: string | null
  /** False after Stay, until you move yourself. */
  following: boolean
  /** The task shown's fate; null: none shown, or it is gone from the board. */
  fate: ShownFate | null
  queueIds: readonly string[]
  advance: SlayModeAdvance
  countdown: SlayModeCountdown | null
}): { countdown: SlayModeCountdown | null; show?: string | null } {
  const running =
    s.countdown &&
    s.following &&
    s.countdown.from === s.currentId &&
    s.fate === 'moves-on' &&
    s.advance === 'countdown'
      ? s.countdown
      : null
  if (!s.following) return { countdown: null }
  const first = s.queueIds[0] ?? null
  if (!s.currentId || !s.fate)
    return first || s.currentId ? { countdown: null, show: first } : { countdown: running }
  if (s.fate !== 'moves-on' || s.advance === 'manual') return { countdown: running }
  if (!first) return { countdown: null, show: null }
  if (s.advance === 'instant') return { countdown: null, show: first }
  return { countdown: running ?? { from: s.currentId } }
}

/** The earliest snooze still ahead of `now` (epoch ms): when a snoozed task waits again. */
export function nextSnoozeWake(
  tasks: Iterable<{ snoozed_until?: string | null }>,
  now: number
): number | null {
  let wake: number | null = null
  for (const t of tasks) {
    const until = t.snoozed_until ? Date.parse(t.snoozed_until) : Number.NaN
    if (until > now && (wake === null || until < wake)) wake = until
  }
  return wake
}

/** A session's clock: when it started and the time "Keep going" added. */
export interface SlayModeClock {
  startedAt: number
  extendedMs: number
}

/** Time left in the session (may be below 0 once up); null without a length. */
export function sessionLeftMs(clock: SlayModeClock, minutes: number, now: number): number | null {
  if (!minutes) return null
  return clock.startedAt + minutes * 60_000 + clock.extendedMs - now
}

/** What a session has counted, and what it saw last to count the next change by. */
export interface SessionTally {
  /** Waiting tasks you answered or finished (each time: a task may be slain twice). */
  slain: number
  /** The tasks slain, in order (repeats included). */
  slainIds: string[]
  /** Tasks that were open in the session and got done. */
  done: number
  /** The tasks done, in order (repeats included). */
  doneIds: string[]
  /** Every task waiting on you when last counted (whatever Slay Mode's settings). */
  waiting: ReadonlySet<string>
  /** Tasks seen open (not done) in the session and not done since. */
  open: ReadonlySet<string>
}

/** The board as a session counts it. */
export interface TallySnapshot {
  /** Every task waiting on you now (`waitingTasks`, not filtered by the settings). */
  waitingIds: ReadonlySet<string>
  /** Tasks on the board that are open (not done, not archived). */
  openIds: ReadonlySet<string>
  /** Tasks on the board that are done. */
  doneIds: ReadonlySet<string>
  /** Done, canceled or archived. False for a task gone from the board. */
  closed: (taskId: string) => boolean
  /**
   * A task that stopped waiting was dealt with: closed, or its agent working again (you
   * answered it). False for a task gone from the board or whose agent's state is
   * unknown — out of sight, not slain.
   */
  settled: (taskId: string) => boolean
}

/** A session's tally as it starts: nothing counted yet. */
export function startTally(now: TallySnapshot): SessionTally {
  return {
    slain: 0,
    slainIds: [],
    done: 0,
    doneIds: [],
    waiting: now.waitingIds,
    open: now.openIds
  }
}

/**
 * The tally after the board changed: a task that was waiting and stopped, dealt with, is
 * slain; a task seen open that is done now counts as done. Settings never change what
 * counts: waiting is judged on every task. `untouched`: the task shown, while you have
 * not acted on its page — its agent getting going is not you dealing with it (see
 * `shownFate`), so only closing it slays it.
 */
export function tallySession(
  prev: SessionTally,
  now: TallySnapshot,
  untouched: string | null = null
): SessionTally {
  const slainIds: string[] = []
  for (const id of prev.waiting) {
    if (now.waitingIds.has(id)) continue
    if (id === untouched ? now.closed(id) : now.settled(id)) slainIds.push(id)
  }
  const doneIds: string[] = []
  const open = new Set<string>()
  for (const id of prev.open) {
    if (now.doneIds.has(id)) doneIds.push(id)
    else open.add(id)
  }
  for (const id of now.openIds) open.add(id)
  if (
    slainIds.length === 0 &&
    doneIds.length === 0 &&
    sameSet(prev.waiting, now.waitingIds) &&
    open.size === prev.open.size
  )
    return prev
  return {
    slain: prev.slain + slainIds.length,
    slainIds: slainIds.length ? [...prev.slainIds, ...slainIds] : prev.slainIds,
    done: prev.done + doneIds.length,
    doneIds: doneIds.length ? [...prev.doneIds, ...doneIds] : prev.doneIds,
    waiting: now.waitingIds,
    open
  }
}

/**
 * The tally with `taskId`'s latest count of `what` taken back — an action undone that
 * had counted it. Only a count made at index `from` or later (where its visit began):
 * one from before stands. Unchanged when there is none.
 */
export function untally(
  prev: SessionTally,
  what: 'slain' | 'done',
  taskId: string,
  from: number
): SessionTally {
  const ids = what === 'slain' ? prev.slainIds : prev.doneIds
  const at = ids.lastIndexOf(taskId)
  if (at < from || at < 0) return prev
  const rest = ids.filter((_, i) => i !== at)
  return what === 'slain'
    ? { ...prev, slain: Math.max(0, prev.slain - 1), slainIds: rest }
    : { ...prev, done: Math.max(0, prev.done - 1), doneIds: rest }
}

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false
  for (const x of a) if (!b.has(x)) return false
  return true
}
