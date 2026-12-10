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
import { taskAgentGroup, type Task } from '@slayzone/task-contracts'

/**
 * Why a task waits on you (it is in the Needs-you agent group, `agentGroup`):
 * `asks` — an open ask, or an agent blocked on a question / permission / elicitation;
 * `error` — its main agent stopped with an error; `finished` — its main agent stopped
 * otherwise (finished its turn, only subagents left). The last two until acknowledged.
 * (A retired `idle` — an agent idle at its prompt — is now acknowledged "Idle", and
 * dropped from stored settings.)
 */
export type SuperSlayReason = 'asks' | 'finished' | 'error'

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
    label: 'Question or permission',
    hint: 'An agent asked you something or waits for a permission, or an ask is open in the Inbox'
  },
  {
    key: 'error',
    label: 'Error',
    hint: "Its agent hit an error and stopped; you haven't acknowledged it"
  },
  {
    key: 'finished',
    label: 'Finished, not acknowledged',
    hint: "Its agent stopped and you haven't acknowledged it yet"
  }
]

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

/** How long "After 3 s" waits before moving on. */
export const SUPERSLAY_COUNTDOWN_MS = 3_000

/** SuperSlay's panels, side by side: the queue, the task's page, an agent, the Timeline. */
export type SuperSlayPanel = 'queue' | 'task' | 'agent' | 'timeline'
export const SUPERSLAY_PANELS: readonly SuperSlayPanel[] = ['queue', 'task', 'agent', 'timeline']
/** The least a panel is dragged down to. */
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

export const SUPERSLAY_PANEL_MIN_WIDTH = 220

export interface SuperSlayPanels {
  /** Left to right; every panel once, shown or not. */
  order: SuperSlayPanel[]
  /** The panels on screen, never none. */
  shown: SuperSlayPanel[]
  /** A panel's width in px; the one taking the room left (`superSlayFlexPanel`) has none. */
  widths: Partial<Record<SuperSlayPanel, number>>
}

export interface SuperSlaySettings {
  /** Only waiting tasks of these projects; null: every project, new ones included. */
  projectIds: string[] | null
  /** Only tasks waiting for one of these reasons. */
  reasons: SuperSlayReason[]
  /** Leave out tasks another task controls (their questions go to it first). */
  skipControlled: boolean
  order: SuperSlayOrder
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
  projectIds: null,
  reasons: SUPERSLAY_REASONS.map((r) => r.key),
  skipControlled: false,
  order: 'oldest',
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

/** The stored setting, every value checked; anything missing or unknown: its default. */
export function parseSuperSlaySettings(raw: string | null | undefined): SuperSlaySettings {
  let value: unknown = null
  try {
    value = raw ? JSON.parse(raw) : null
  } catch {
    value = null
  }
  const d = DEFAULT_SUPERSLAY_SETTINGS
  if (!isRecord(value)) return d
  const strings = (v: unknown): string[] | null =>
    Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string'))] : null
  const reasons = strings(value.reasons)?.filter((r): r is SuperSlayReason =>
    SUPERSLAY_REASONS.some((x) => x.key === r)
  )
  return {
    projectIds: value.projectIds === null ? null : (strings(value.projectIds) ?? d.projectIds),
    reasons: reasons ?? d.reasons,
    skipControlled:
      typeof value.skipControlled === 'boolean' ? value.skipControlled : d.skipControlled,
    order: oneOf(SUPERSLAY_ORDERS, value.order, d.order),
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

/**
 * The chosen projects after ticking `projectId` on or off. From every project (null):
 * all but it. Ticking the last one back on: every project again (null), so projects made
 * later are in too.
 */
export function withProjectToggled(
  chosen: readonly string[] | null,
  projectId: string,
  allProjectIds: readonly string[]
): string[] | null {
  const current = chosen ?? allProjectIds
  const next = current.includes(projectId)
    ? current.filter((id) => id !== projectId)
    : [...current, projectId]
  return allProjectIds.every((id) => next.includes(id)) ? null : next
}

/** The task fields SuperSlay reads. */
export type SuperSlayTask = Pick<
  Task,
  | 'id'
  | 'project_id'
  | 'status'
  | 'archived_at'
  | 'needs_attention'
  | 'needs_attention_at'
  | 'acknowledged'
  | 'agent_state_at'
  | 'last_interaction_at'
  | 'created_at'
> &
  Partial<Pick<Task, 'snoozed_until'>>

/**
 * Why a task waits on you, by the shared agent group (`agentGroup`); null when it
 * doesn't. `blocked` (an open ask, or an agent blocked on a question / permission)
 * wins, then an unacknowledged error, then any other unacknowledged stop. Unread
 * alone never makes a task wait on you.
 */
export function waitReason(
  task: Pick<Task, 'needs_attention' | 'acknowledged'>,
  mainState: string | undefined,
  blocked: boolean,
  done: boolean
): SuperSlayReason | null {
  // A done task never waits on you (`agentGroup`).
  if (done) return null
  if (blocked) return 'asks'
  const state = mainState as Parameters<typeof taskAgentGroup>[1]
  if (taskAgentGroup(task, state, false, false) !== 'needs-you') return null
  return mainState === 'error' ? 'error' : 'finished'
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
  /** Tasks with an agent blocked on the user (`useBlockedTaskIds`); absent: none. */
  blockedTaskIds?: ReadonlySet<string>
  isDone: (task: T) => boolean
  /** The clock snoozes are measured against (epoch ms). */
  now: number
}): WaitingTask<T>[] {
  const out: WaitingTask<T>[] = []
  for (const task of input.tasks) {
    if (task.archived_at || input.isDone(task)) continue
    if (task.snoozed_until && Date.parse(task.snoozed_until) > input.now) continue
    const blocked =
      input.openAskTaskIds.has(task.id) || (input.blockedTaskIds?.has(task.id) ?? false)
    const reason = waitReason(task, input.stateOf(task.id), blocked, false)
    if (reason) out.push({ task, reason, since: needsYouSince(task) })
  }
  return out
}

/**
 * The waiting tasks SuperSlay takes you through, in its order: of the chosen projects,
 * waiting for a chosen reason, without the ones another task controls when skipped
 * (`controlledIds`), longest waiting first (or newest first). Unknown times go last.
 */
export function superSlayQueue<T extends SuperSlayTask>(
  waiting: readonly WaitingTask<T>[],
  settings: Pick<SuperSlaySettings, 'projectIds' | 'reasons' | 'skipControlled' | 'order'>,
  controlledIds: ReadonlySet<string>
): WaitingTask<T>[] {
  const projects = settings.projectIds ? new Set(settings.projectIds) : null
  const reasons = new Set(settings.reasons)
  const taken = waiting.filter(
    (w) =>
      (!projects || projects.has(w.task.project_id)) &&
      reasons.has(w.reason) &&
      !(settings.skipControlled && controlledIds.has(w.task.id))
  )
  const sign = settings.order === 'oldest' ? 1 : -1
  return taken.sort((a, b) => {
    if (a.since == null || b.since == null) {
      if (a.since != null) return -1
      if (b.since != null) return 1
    } else if (a.since !== b.since) return sign * (a.since - b.since)
    return a.task.id.localeCompare(b.task.id)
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
 * or gone, no longer taken by the settings though it still waits, or out of the queue
 * after you acted on its page (replied, answered): SuperSlay moves on, as "After you
 * reply" says. Stopped waiting without you: held, shown until you move on. That is its
 * agent getting going by itself — above all a hibernated agent resuming as its page
 * shows, which passes through running, and the hub clears unread on any start.
 */
export function shownFate(shown: {
  /** In SuperSlay's queue (waiting, and taken by the settings). */
  inQueue: boolean
  /** Waiting on you, whatever the settings. */
  waiting: boolean
  /** Done, canceled, archived, or gone from the board. */
  closed: boolean
  /** You acted on its page since it was shown (typed, pressed a button). */
  touched: boolean
}): ShownFate {
  if (shown.inQueue) return 'stays'
  if (shown.closed || shown.waiting || shown.touched) return 'moves-on'
  return 'held'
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
 * What the session clock does with the time left (`sessionLeftMs`): nothing without a
 * length or while time is left; `resume` when time is left again (a longer length set)
 * after it was up; once up, `end` (show "Session over", When time is up: Ask me) or
 * `close` (leave SuperSlay, End) — once: an ended session is left as it is.
 */
export function sessionClockStep(
  leftMs: number | null,
  ended: boolean,
  whenUp: SuperSlayWhenUp
): 'resume' | 'end' | 'close' | null {
  if (leftMs === null) return null
  if (leftMs > 0) return ended ? 'resume' : null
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
