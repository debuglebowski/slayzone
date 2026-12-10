/**
 * SuperSlay: a mode that takes over the window and walks you through the tasks waiting
 * on you, one whole task page at a time. Answer one and it is slain; SuperSlay moves on
 * to the next. A session (entering the mode) may run against a clock.
 *
 * Pure: which tasks wait on you and why (`waitingTasks`), which of them SuperSlay takes
 * and in what order (`superSlayQueue`), how it moves between them, its settings, and how
 * a session counts what you slew and finished (`tallySession`). The app feeds in the
 * board, the agents' states and the open asks.
 */
import { isTaskSnoozed, taskAgentGroup, type Task } from '@slayzone/task-contracts'
import {
  isConditionGroup,
  parseConditionsOf,
  treeMatches,
  type ConditionGroupOf,
  type ConditionOf
} from './task-conditions'

/**
 * Why a task waits on you (it is in the Needs-you agent group, `agentGroup`):
 * `asks` — an open ask, or an agent blocked on a question, a plan to approve or an MCP
 * server's request for input; `permission` — an agent waits for you to allow a tool;
 * `error` — its main agent stopped with an error; `finished` — its main agent finished
 * its turn; `background` — it finished its turn but subagents or background jobs still
 * run. The last three until acknowledged. (A retired `idle` — an agent idle at its
 * prompt — is now acknowledged "Idle", and dropped from stored settings.)
 */
export type SuperSlayReason = 'asks' | 'permission' | 'error' | 'finished' | 'background'

/**
 * The reasons, in the order `waitReason` tries them: a task waiting for several counts
 * under the first that fits. `hint`: what the reason means, one line.
 */
export const SUPERSLAY_REASONS: ReadonlyArray<{
  key: SuperSlayReason
  label: string
  hint: string
}> = [
  {
    key: 'asks',
    label: 'Has a question',
    hint: 'An agent asked you something or wants a plan approved, or an ask is open in the Inbox'
  },
  { key: 'permission', label: 'Needs permission', hint: 'An agent waits for you to allow a tool' },
  { key: 'error', label: 'Crashed', hint: 'Its agent stopped with an error' },
  { key: 'finished', label: 'Done', hint: 'Its agent finished its turn' },
  {
    key: 'background',
    label: 'Background work',
    hint: 'Its agent finished its turn; subagents or background jobs still run'
  }
]

const REASON_KEYS: readonly string[] = SUPERSLAY_REASONS.map((r) => r.key)

/** What blocks a task's agent on you: a question (or plan, or input), or a permission. */
export type SuperSlayBlocker = 'question' | 'permission'

/** "Longest waiting first" / "Newest first": the Time waiting rule's direction. */
export type SuperSlayOrder = 'oldest' | 'newest'
export type SuperSlayAdvance = 'instant' | 'countdown' | 'manual'
export type SuperSlayWhenUp = 'ask' | 'end'

export const SUPERSLAY_ORDERS: ReadonlyArray<{ key: SuperSlayOrder; label: string }> = [
  { key: 'oldest', label: 'Longest waiting first' },
  { key: 'newest', label: 'Newest first' }
]

export const SUPERSLAY_ADVANCES: ReadonlyArray<{ key: SuperSlayAdvance; label: string }> = [
  { key: 'instant', label: 'At once' },
  { key: 'countdown', label: 'After 3 s' },
  { key: 'manual', label: 'Manually' }
]

export const SUPERSLAY_WHEN_UP: ReadonlyArray<{ key: SuperSlayWhenUp; label: string }> = [
  { key: 'ask', label: 'Ask me' },
  { key: 'end', label: 'End the session' }
]

/** Session lengths offered, in minutes; 0: no limit. */
export const SUPERSLAY_SESSION_LENGTHS: readonly number[] = [0, 15, 25, 50, 90]

/** A session length as shown: "25 min", or "No limit" for 0. */
export const superSlayLengthLabel = (minutes: number): string =>
  minutes ? `${minutes} min` : 'No limit'

/** How long "After 3 s" waits before moving on. */
export const SUPERSLAY_COUNTDOWN_MS = 3_000

/** SuperSlay's panels, side by side: the queue, the task's page, an agent, the Timeline. */
export type SuperSlayPanel = 'queue' | 'task' | 'agent' | 'timeline'
export const SUPERSLAY_PANELS: readonly SuperSlayPanel[] = ['queue', 'task', 'agent', 'timeline']
/**
 * The top-left corner SuperSlay shows its name in: one of nine looks, a different one
 * each time SuperSlay opens. Every one is as tall as the others.
 */
export const SUPERSLAY_CORNERS = [
  'ring',
  'tile',
  'combo',
  'neon',
  'blade',
  'badge',
  'stack',
  'ember',
  'prompt'
] as const
export type SuperSlayCorner = (typeof SUPERSLAY_CORNERS)[number]

/** The corner for this opening: any of the nine but `previous` (the last one shown). */
export function nextSuperSlayCorner(
  previous: SuperSlayCorner | null,
  random: () => number = Math.random
): SuperSlayCorner {
  const pool = SUPERSLAY_CORNERS.filter((c) => c !== previous)
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))]
}

/** The least a panel is dragged down to. */
export const SUPERSLAY_PANEL_MIN_WIDTH = 220

export interface SuperSlayPanels {
  /** Left to right; every panel once, shown or not. */
  order: SuperSlayPanel[]
  /** The panels on screen, never none. */
  shown: SuperSlayPanel[]
  /** A panel's width in px; the one taking the room left (`superSlayFlexPanel`) has none. */
  widths: Partial<Record<SuperSlayPanel, number>>
}

// ── Which tasks: conditions ─────────────────────────────────────────────────────

/**
 * What SuperSlay's conditions ask of a waiting task ("Take tasks where …"): the Tasks
 * block's condition tree over SuperSlay's own fields. Lists (`reason`, `project`,
 * `status`, `priority`, `tags`): any of / none of the values; none picked: no
 * constraint. `waited`: minutes waiting, at least / under. Flags: `controlled` (another
 * task orchestrates it), `blocked` (marked blocked), `subtask`, `pinned`, `open` (in a
 * tab).
 */
export const SUPERSLAY_CONDITION_FIELDS = [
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
export type SuperSlayConditionField = (typeof SUPERSLAY_CONDITION_FIELDS)[number]
export type SuperSlayCondition = ConditionOf<SuperSlayConditionField>
export type SuperSlayConditions = ConditionGroupOf<SuperSlayConditionField>

export function superSlayFieldKind(field: SuperSlayConditionField): 'list' | 'number' | 'flag' {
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
 * What SuperSlay orders by, rule after rule ("Waiting reason, then Priority, then Time
 * waiting"). `rank` fields put the values picked first, in the order picked (the rest
 * after, tied); `value` and `flag` fields sort one way or the other. Tasks without a
 * value (no due date, no estimate) go last either way.
 */
export const SUPERSLAY_SORT_FIELDS = [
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
  'subtask'
] as const
export type SuperSlaySortField = (typeof SUPERSLAY_SORT_FIELDS)[number]
export type SuperSlaySortKind = 'rank' | 'value' | 'flag'

/** Each sort field: its kind and, for value / flag fields, what `asc` / `desc` read as and its default. */
export const SUPERSLAY_SORTS: Record<
  SuperSlaySortField,
  { kind: SuperSlaySortKind; dirs?: readonly [string, string]; dir?: 'asc' | 'desc' }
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
  subtask: { kind: 'flag', dirs: ['Sub-tasks first', 'Sub-tasks last'], dir: 'desc' }
}

/**
 * One sort rule. `order`: a rank field's values picked to go first, in that order (the
 * rest follow, tied); `dir`: a value / flag field's direction.
 */
export interface SuperSlaySort {
  field: SuperSlaySortField
  dir: 'asc' | 'desc'
  order: string[]
}

/** A new rule on `field`, at its defaults (a reason rank: every reason, in their order). */
export function sortRule(field: SuperSlaySortField, order: string[] = []): SuperSlaySort {
  return {
    field,
    dir: SUPERSLAY_SORTS[field].dir ?? 'asc',
    order: field === 'reason' && order.length === 0 ? [...REASON_KEYS] : order
  }
}

// ── Settings ────────────────────────────────────────────────────────────────────

export interface SuperSlaySettings {
  /** Which waiting tasks SuperSlay takes; no conditions: every one. */
  conditions: SuperSlayConditions
  /**
   * Tasks you left out of SuperSlay (an orchestrator, say): never taken, whatever the
   * conditions, and kept off the Queue panel's lists.
   */
  leftOutTaskIds: string[]
  /** In what order, rule after rule; ties: the longest waiting first. */
  sorts: SuperSlaySort[]
  /** When SuperSlay moves on after you reply. */
  advance: SuperSlayAdvance
  /** A session counts down from this many minutes; 0: no limit, no countdown. */
  sessionMinutes: number
  /** When time is up: ask to keep going, or end the session. */
  whenUp: SuperSlayWhenUp
  /** The Timeline panel's own settings (range, grouping), as a view panel keeps them. */
  timelineSettings: Record<string, unknown>
  /** The task whose agent the Agent panel shows; null: none picked yet. */
  agentTaskId: string | null
  panels: SuperSlayPanels
}

/** The per-user setting SuperSlay's settings are kept under (JSON). */
export const SUPERSLAY_SETTING_KEY = 'superslay'

export const DEFAULT_SUPERSLAY_SETTINGS: SuperSlaySettings = {
  conditions: { op: 'and', items: [] },
  leftOutTaskIds: [],
  sorts: [sortRule('reason'), sortRule('priority'), sortRule('waited')],
  advance: 'countdown',
  sessionMinutes: 25,
  whenUp: 'ask',
  timelineSettings: {},
  agentTaskId: null,
  panels: {
    order: [...SUPERSLAY_PANELS],
    shown: ['queue', 'task', 'agent'],
    widths: { queue: 300, agent: 480, timeline: 420 }
  }
}

const isPanel = (v: unknown): v is SuperSlayPanel =>
  typeof v === 'string' && SUPERSLAY_PANELS.includes(v as SuperSlayPanel)

/** The stored panels, checked; settings from before panels keep the Timeline as switched. */
function parsePanels(value: unknown, legacyTimeline: unknown): SuperSlayPanels {
  const d = DEFAULT_SUPERSLAY_SETTINGS.panels
  const raw = isRecord(value) ? value : {}
  const list = (v: unknown): SuperSlayPanel[] | null =>
    Array.isArray(v) ? [...new Set(v.filter(isPanel))] : null
  const known = list(raw.order) ?? []
  const order = [...known, ...SUPERSLAY_PANELS.filter((p) => !known.includes(p))]
  let shown = list(raw.shown)
  if (!shown && typeof legacyTimeline === 'boolean')
    shown = legacyTimeline ? [...d.shown, 'timeline'] : d.shown
  if (!shown?.length) shown = d.shown
  const storedWidths = isRecord(raw.widths) ? raw.widths : {}
  const widths: Partial<Record<SuperSlayPanel, number>> = {}
  for (const p of SUPERSLAY_PANELS) {
    const w = storedWidths[p]
    const fallback = d.widths[p]
    if (typeof w === 'number' && Number.isFinite(w))
      widths[p] = Math.max(SUPERSLAY_PANEL_MIN_WIDTH, Math.round(w))
    else if (fallback !== undefined) widths[p] = fallback
  }
  return { order, shown: order.filter((p) => shown.includes(p)), widths }
}

/** `panel` on or off; the last panel shown stays (the same panels back). */
export function toggleSuperSlayPanel(
  panels: SuperSlayPanels,
  panel: SuperSlayPanel
): SuperSlayPanels {
  const on = panels.shown.includes(panel)
  if (on && panels.shown.length === 1) return panels
  const shown = on ? panels.shown.filter((p) => p !== panel) : [...panels.shown, panel]
  return { ...panels, shown: panels.order.filter((p) => shown.includes(p)) }
}

/** `panel` moved before `before` (null: to the end); the same panels back when it stays. */
export function moveSuperSlayPanel(
  panels: SuperSlayPanels,
  panel: SuperSlayPanel,
  before: SuperSlayPanel | null
): SuperSlayPanels {
  if (panel === before) return panels
  const rest = panels.order.filter((p) => p !== panel)
  const at = before ? rest.indexOf(before) : rest.length
  rest.splice(at < 0 ? rest.length : at, 0, panel)
  if (rest.every((p, i) => p === panels.order[i])) return panels
  return { ...panels, order: rest, shown: rest.filter((p) => panels.shown.includes(p)) }
}

/** The panel that takes the room the others leave: the task, else the last one shown. */
export function superSlayFlexPanel(panels: SuperSlayPanels): SuperSlayPanel {
  if (panels.shown.includes('task')) return 'task'
  return panels.order.filter((p) => panels.shown.includes(p)).at(-1) ?? 'task'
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

function parseConditions(raw: unknown): SuperSlayConditions {
  return parseConditionsOf(raw, {
    fields: SUPERSLAY_CONDITION_FIELDS,
    kind: superSlayFieldKind,
    values: (f, values) =>
      f === 'reason'
        ? values.filter((v) => REASON_KEYS.includes(v))
        : f === 'priority'
          ? values.filter((v) => PRIORITY_VALUES.includes(v))
          : values
  })
}

function parseSorts(raw: readonly unknown[]): SuperSlaySort[] {
  const seen = new Set<string>()
  const out: SuperSlaySort[] = []
  for (const r of raw) {
    if (!isRecord(r) || typeof r.field !== 'string') continue
    if (!(SUPERSLAY_SORT_FIELDS as readonly string[]).includes(r.field) || seen.has(r.field))
      continue
    const field = r.field as SuperSlaySortField
    seen.add(field)
    let order = strings(r.order) ?? []
    if (field === 'reason') order = order.filter((v) => REASON_KEYS.includes(v))
    const rule = sortRule(field, order)
    if (r.dir === 'asc' || r.dir === 'desc') rule.dir = r.dir
    out.push(rule)
  }
  return out
}

/** The reasons a setting saved before the reasons split stood for. */
const OLD_REASONS: Record<string, SuperSlayReason[]> = {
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
): Pick<SuperSlaySettings, 'conditions' | 'sorts'> {
  const items: SuperSlayCondition[] = []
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
export function parseSuperSlaySettings(raw: string | null | undefined): SuperSlaySettings {
  let value: unknown = null
  try {
    value = raw ? JSON.parse(raw) : null
  } catch {
    value = null
  }
  const d = DEFAULT_SUPERSLAY_SETTINGS
  if (!isRecord(value)) return d
  const rules =
    'conditions' in value || 'sorts' in value
      ? {
          conditions: parseConditions(value.conditions),
          sorts: Array.isArray(value.sorts) ? parseSorts(value.sorts) : d.sorts
        }
      : legacyRules(value)
  return {
    ...rules,
    leftOutTaskIds: strings(value.leftOutTaskIds) ?? d.leftOutTaskIds,
    advance: oneOf(SUPERSLAY_ADVANCES, value.advance, d.advance),
    sessionMinutes:
      typeof value.sessionMinutes === 'number' &&
      SUPERSLAY_SESSION_LENGTHS.includes(value.sessionMinutes)
        ? value.sessionMinutes
        : d.sessionMinutes,
    whenUp: oneOf(SUPERSLAY_WHEN_UP, value.whenUp, d.whenUp),
    timelineSettings: isRecord(value.timelineSettings)
      ? value.timelineSettings
      : d.timelineSettings,
    agentTaskId: typeof value.agentTaskId === 'string' ? value.agentTaskId : d.agentTaskId,
    panels: parsePanels(value.panels, value.timeline)
  }
}

/** The Time waiting rule's direction as an order; null without one. */
export function waitedOrder(sorts: readonly SuperSlaySort[]): SuperSlayOrder | null {
  const rule = sorts.find((r) => r.field === 'waited')
  return rule ? (rule.dir === 'asc' ? 'oldest' : 'newest') : null
}

/** The rules with the Time waiting rule set to `order` (added last when missing). */
export function withWaitedOrder(
  sorts: readonly SuperSlaySort[],
  order: SuperSlayOrder
): SuperSlaySort[] {
  const dir = order === 'oldest' ? 'asc' : 'desc'
  if (!sorts.some((r) => r.field === 'waited')) return [...sorts, { ...sortRule('waited'), dir }]
  return sorts.map((r) => (r.field === 'waited' ? { ...r, dir } : r))
}

/**
 * The projects the conditions take every task from (a top-level "Project is any of …"
 * every taken task meets); empty when they don't narrow by project.
 */
export function superSlayProjectIds(conditions: SuperSlayConditions): string[] {
  if (conditions.op === 'or' && conditions.items.length > 1) return []
  const out = new Set<string>()
  for (const it of conditions.items)
    if (!isConditionGroup(it) && it.field === 'project' && it.op === 'is')
      for (const v of it.values) out.add(v)
  return [...out]
}

// ── Waiting tasks ───────────────────────────────────────────────────────────────

/** The task fields SuperSlay reads. */
export type SuperSlayTask = Pick<
  Task,
  | 'id'
  | 'project_id'
  | 'parent_id'
  | 'title'
  | 'status'
  | 'priority'
  | 'due_date'
  | 'estimate'
  | 'agent_id'
  | 'pinned'
  | 'is_blocked'
  | 'archived_at'
  | 'needs_attention'
  | 'needs_attention_at'
  | 'acknowledged'
  | 'agent_state_at'
  | 'last_interaction_at'
  | 'created_at'
  | 'snoozed_until'
  | 'snooze_wake_on'
>

/**
 * Why a task waits on you, by the shared agent group (`agentGroup`); null when it
 * doesn't. A blocker (an open ask, or an agent blocked on a question / permission;
 * `true`: a blocker of unknown kind, counted a question) wins, then an unacknowledged
 * error, then any other unacknowledged stop: with subagents or jobs still running
 * (`background`) or not. Unread alone never makes a task wait on you, and a snoozed one
 * waits on no one, blocked or not (`snooze.ts` in @slayzone/task-contracts).
 */
export function waitReason(
  task: Pick<Task, 'needs_attention' | 'acknowledged' | 'snoozed_until' | 'snooze_wake_on'>,
  mainState: string | undefined,
  blocker: SuperSlayBlocker | boolean | null | undefined,
  done = false
): SuperSlayReason | null {
  // A done task never waits on you (`agentGroup`).
  if (done) return null
  const state = mainState as Parameters<typeof taskAgentGroup>[1]
  if (taskAgentGroup(task, state, !!blocker, false) !== 'needs-you') return null
  if (blocker) return blocker === 'permission' ? 'permission' : 'asks'
  if (mainState === 'error') return 'error'
  return mainState === 'background' ? 'background' : 'finished'
}

/**
 * Since when (epoch ms) `task` needs you: when it was flagged unread
 * (`needs_attention_at`), else (an agent waiting or errored) when its agent got there
 * (`agent_state_at`), else (a hub too old to say) its last interaction. Null: unknown.
 */
export function needsYouSince(
  task: Pick<
    Task,
    'needs_attention' | 'needs_attention_at' | 'agent_state_at' | 'last_interaction_at'
  >
): number | null {
  if (task.needs_attention && task.needs_attention_at != null) return task.needs_attention_at
  return task.agent_state_at ?? task.last_interaction_at ?? null
}

/** A task waiting on you: why, and since when (null: unknown). */
export interface WaitingTask<T extends SuperSlayTask = SuperSlayTask> {
  task: T
  reason: SuperSlayReason
  since: number | null
}

/**
 * Every task waiting on you, in board order, whatever SuperSlay's settings: the count a
 * session's "slain" is judged on. Archived and done tasks left out, and snoozed ones
 * until their snooze lapses (`snoozed_until` after `now`): snoozing is "not now".
 */
export function waitingTasks<T extends SuperSlayTask>(input: {
  tasks: readonly T[]
  /** A task's main agent state (`taskId:taskId`), or undefined without one. */
  stateOf: (taskId: string) => string | undefined
  openAskTaskIds: ReadonlySet<string>
  /** What blocks each task's agents on the user (`useTaskBlockers`); absent: nothing. */
  blockers?: ReadonlyMap<string, SuperSlayBlocker>
  isDone: (task: T) => boolean
  /** The clock snoozes are measured against (epoch ms). */
  now: number
}): WaitingTask<T>[] {
  const out: WaitingTask<T>[] = []
  for (const task of input.tasks) {
    if (task.archived_at || input.isDone(task)) continue
    if (isTaskSnoozed(task, input.now)) continue
    // An open ask is a question, and a question comes before a permission.
    const blocker = input.openAskTaskIds.has(task.id)
      ? 'question'
      : (input.blockers?.get(task.id) ?? null)
    const reason = waitReason(task, input.stateOf(task.id), blocker)
    if (reason) out.push({ task, reason, since: needsYouSince(task) })
  }
  return out
}

/** What SuperSlay's rules read besides the task and why it waits. */
export interface SuperSlayFacts {
  /** Epoch ms ("waiting at least 30 min", overdue). */
  now: number
  /** Tasks another task orchestrates. */
  controlledIds: ReadonlySet<string>
  /** Tasks open in a tab. */
  openTabIds: ReadonlySet<string>
  /** A task's tag ids. */
  tagsOf: (taskId: string) => readonly string[]
}

/** Today (YYYY-MM-DD, as due dates are kept), as the board reads it. */
const todayOf = (now: number): string => new Date(now).toISOString().slice(0, 10)

type RuleField = SuperSlayConditionField | SuperSlaySortField

function listValues<T extends SuperSlayTask>(
  field: RuleField,
  w: WaitingTask<T>,
  facts: SuperSlayFacts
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

function flagOf<T extends SuperSlayTask>(
  field: RuleField,
  w: WaitingTask<T>,
  facts: SuperSlayFacts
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

function conditionHolds<T extends SuperSlayTask>(
  c: SuperSlayCondition,
  w: WaitingTask<T>,
  facts: SuperSlayFacts
): boolean {
  const kind = superSlayFieldKind(c.field)
  if (kind === 'number') {
    if (w.since == null) return false
    const minutes = (facts.now - w.since) / 60_000
    const limit = Number(c.values[0])
    return c.op === 'lt' ? minutes < limit : minutes >= limit
  }
  if (kind === 'flag') return flagOf(c.field, w, facts) === (c.op === 'is')
  if (c.values.length === 0) return true
  const mine = listValues(c.field, w, facts)
  const any = c.values.some((v) => mine.includes(v))
  return c.op === 'not' ? !any : any
}

/** What decides which waiting tasks SuperSlay takes and in what order. */
export type SuperSlayRules = Pick<SuperSlaySettings, 'conditions' | 'sorts' | 'leftOutTaskIds'>

/** Whether SuperSlay takes the waiting task: not left out, and its conditions hold. */
export function superSlayTakes<T extends SuperSlayTask>(
  rules: Pick<SuperSlayRules, 'conditions' | 'leftOutTaskIds'>,
  w: WaitingTask<T>,
  facts: SuperSlayFacts
): boolean {
  if (rules.leftOutTaskIds.includes(w.task.id)) return false
  return treeMatches(rules.conditions, (c) => conditionHolds(c, w, facts))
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
function valueKey<T extends SuperSlayTask>(
  field: SuperSlaySortField,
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
      return t.estimate ?? null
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

function compareBy<T extends SuperSlayTask>(
  rule: SuperSlaySort,
  a: WaitingTask<T>,
  b: WaitingTask<T>,
  facts: SuperSlayFacts
): number {
  const kind = SUPERSLAY_SORTS[rule.field].kind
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
 * The waiting tasks SuperSlay takes you through, in its order: the ones its conditions
 * take, sorted rule after rule; ties: the longest waiting first (unknown times last),
 * then by id.
 */
export function superSlayQueue<T extends SuperSlayTask>(
  waiting: readonly WaitingTask<T>[],
  settings: SuperSlayRules,
  facts: SuperSlayFacts
): WaitingTask<T>[] {
  const taken = waiting.filter((w) => superSlayTakes(settings, w, facts))
  const tie = sortRule('waited')
  return taken.sort((a, b) => {
    for (const rule of settings.sorts) {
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
 * or gone: SuperSlay moves on. Picked from outside the queue (left out, not taken by the
 * settings, running) and never in it while shown: held — you chose it, and it stays
 * until you move on. Otherwise it fell out of the queue: no longer taken by the settings
 * though it still waits, or dealt with — you acted on its page (replied, answered), or
 * someone answered it elsewhere (`answeredElsewhere`, which the caller reads as
 * `touched`): SuperSlay moves on, as "After you reply" says. Stopped waiting with nobody
 * answering: held, shown until you move on. That is its agent getting going by itself —
 * above all a hibernated agent resuming as its page shows, which for agents other than
 * claude passes through running, and the hub clears unread on any start.
 */
export function shownFate(shown: {
  /** In SuperSlay's queue (waiting, and taken by the settings). */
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
 * Whether the task shown was answered somewhere other than SuperSlay's page (its tab,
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
  /** When SuperSlay showed the task (epoch ms). */
  shownAt: number
}): boolean {
  if (s.realTurns && s.mainState === 'running') return true
  return s.lastInteractionAt != null && s.lastInteractionAt > s.shownAt
}

export type ShownFate = 'stays' | 'moves-on' | 'held'

/** "After 3 s" running: from the task shown when it started. */
export interface SuperSlayCountdown {
  from: string
}

/**
 * SuperSlay's next move, after any change: the countdown as it now runs (the same
 * object while it keeps running) and, when `show` is present, the task to show (null:
 * none, all slain). Nothing shown, or the task shown gone: the first in line. The task
 * shown dealt with (`shownFate` moves on): Instant shows the next at once, After 3 s
 * starts the countdown (its end shows the first in line), Manual stays; the last one
 * dealt with goes to none at once. Not following (Stay pressed): nothing moves. A running
 * countdown stops once its task is no longer the one moving on, or the setting changed.
 */
export function superSlayStep(s: {
  currentId: string | null
  /** False after Stay, until you move yourself. */
  following: boolean
  /** The task shown's fate; null: none shown, or it is gone from the board. */
  fate: ShownFate | null
  queueIds: readonly string[]
  advance: SuperSlayAdvance
  countdown: SuperSlayCountdown | null
}): { countdown: SuperSlayCountdown | null; show?: string | null } {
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

/**
 * What the session clock does with the time left (`sessionLeftMs`): nothing while time is
 * left or without a length; `resume` when it was up and time is left again or there is no
 * length any more (a longer length or No limit set); once up, `end` (show "Session over", When time is up: Ask me) or
 * `close` (leave SuperSlay, End) — once: an ended session is left as it is.
 */
export function sessionClockStep(
  leftMs: number | null,
  ended: boolean,
  whenUp: SuperSlayWhenUp
): 'resume' | 'end' | 'close' | null {
  if (leftMs === null || leftMs > 0) return ended ? 'resume' : null
  if (ended) return null
  return whenUp === 'end' ? 'close' : 'end'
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
export interface SuperSlayClock {
  startedAt: number
  extendedMs: number
}

/** Time left in the session (may be below 0 once up); null without a length. */
export function sessionLeftMs(clock: SuperSlayClock, minutes: number, now: number): number | null {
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
  /** Every task waiting on you when last counted (whatever SuperSlay's settings). */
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
  return { slain: 0, slainIds: [], done: 0, waiting: now.waitingIds, open: now.openIds }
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
  let done = 0
  const open = new Set<string>()
  for (const id of prev.open) {
    if (now.doneIds.has(id)) done++
    else open.add(id)
  }
  for (const id of now.openIds) open.add(id)
  if (
    slainIds.length === 0 &&
    done === 0 &&
    sameSet(prev.waiting, now.waitingIds) &&
    open.size === prev.open.size
  )
    return prev
  return {
    slain: prev.slain + slainIds.length,
    slainIds: slainIds.length ? [...prev.slainIds, ...slainIds] : prev.slainIds,
    done: prev.done + done,
    waiting: now.waitingIds,
    open
  }
}

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false
  for (const x of a) if (!b.has(x)) return false
  return true
}
