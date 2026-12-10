import type { ReportAuthor } from './reports'

/**
 * The Timeline view panel (docs/plans/spaces-and-views.md, phase 2; design
 * "TIMELINE v2"): one lane per task with agent activity in the range. Bars come from
 * the agents' state history (running) and, for a task in Needs you now, from when it
 * began to need you (waiting on you: the live agent group, `waitingSince`); marks are
 * the reports (notes, replies, todos; asks and answers stored before asks were removed).
 * Everything here is derived from what the hub stores and the live agent state —
 * SlayZone ranks and decides nothing.
 *
 * What the hub sends (`timeline.lanes`) is {@link TimelineTask}; the panel shapes it
 * with {@link deriveTimeline}, a pure function of the data, the time and the panel's
 * settings.
 */

// ── Settings (a Timeline panel instance's) ──────────────────────────────────

export const TIMELINE_RANGES = ['today', '24h', '7d'] as const
export type TimelineRange = (typeof TIMELINE_RANGES)[number]
export const TIMELINE_RANGE_LABELS: Record<TimelineRange, string> = {
  today: 'Today',
  '24h': '24 hours',
  '7d': '7 days'
}

/** A lane's state now: it needs you, an agent working, the task done, or none of these. */
export const TIMELINE_LANE_STATES = ['wait', 'run', 'idle', 'done'] as const
export type TimelineLaneState = (typeof TIMELINE_LANE_STATES)[number]
export const TIMELINE_LANE_STATE_LABELS: Record<TimelineLaneState, string> = {
  wait: 'Waiting on you',
  run: 'Running',
  idle: 'Idle',
  done: 'Done'
}

export const TIMELINE_ORDERS = ['wait', 'recent'] as const
export type TimelineOrder = (typeof TIMELINE_ORDERS)[number]
export const TIMELINE_ORDER_LABELS: Record<TimelineOrder, string> = {
  wait: 'Waiting first',
  recent: 'Latest activity'
}

export const TIMELINE_GROUPS = ['none', 'project'] as const
export type TimelineGroup = (typeof TIMELINE_GROUPS)[number]
export const TIMELINE_GROUP_LABELS: Record<TimelineGroup, string> = {
  none: 'No groups',
  project: 'Project'
}

/** The report types drawn as marks. */
export const TIMELINE_MARK_TYPES = ['note', 'reply', 'ask', 'answer', 'todo'] as const
export type TimelineMarkType = (typeof TIMELINE_MARK_TYPES)[number]
export const TIMELINE_MARK_LABELS: Record<TimelineMarkType, string> = {
  note: 'Notes',
  reply: 'Replies',
  ask: 'Asks',
  answer: 'Answers',
  todo: 'Todos'
}

export interface TimelineSettings {
  range: TimelineRange
  /** Only these projects (none: every project of the view). */
  projectIds: string[]
  /** Only lanes in these states (none: all). */
  states: TimelineLaneState[]
  order: TimelineOrder
  group: TimelineGroup
  /** Which reports show as marks. */
  marks: TimelineMarkType[]
}

export const DEFAULT_TIMELINE_SETTINGS: TimelineSettings = {
  range: 'today',
  projectIds: [],
  states: [],
  order: 'wait',
  group: 'none',
  marks: [...TIMELINE_MARK_TYPES]
}

const oneOf = <T extends string>(list: readonly T[], v: unknown, fallback: T): T =>
  (list as readonly unknown[]).includes(v) ? (v as T) : fallback
const someOf = <T extends string>(list: readonly T[], v: unknown, fallback: T[]): T[] =>
  Array.isArray(v)
    ? [...new Set(v.filter((x): x is T => (list as readonly unknown[]).includes(x)))]
    : fallback

/** A Timeline panel's settings from its instance settings; defaults for what is absent. */
export function timelineSettingsOf(raw: Record<string, unknown>): TimelineSettings {
  const d = DEFAULT_TIMELINE_SETTINGS
  return {
    range: oneOf(TIMELINE_RANGES, raw.range, d.range),
    projectIds: Array.isArray(raw.projectIds)
      ? [...new Set(raw.projectIds.filter((x): x is string => typeof x === 'string' && !!x))]
      : d.projectIds,
    states: someOf(TIMELINE_LANE_STATES, raw.states, d.states),
    order: oneOf(TIMELINE_ORDERS, raw.order, d.order),
    group: oneOf(TIMELINE_GROUPS, raw.group, d.group),
    marks: someOf(TIMELINE_MARK_TYPES, raw.marks, d.marks)
  }
}

// ── What the hub sends ───────────────────────────────────────────────────────

/** One state an agent tab held (`task_agent_states`). `endedAt` null: it still does. */
export interface TimelineSpan {
  tabId: string
  state: string
  startedAt: string
  endedAt: string | null
}

/**
 * An ask, from when it was asked until its answer (null: still open).
 * @deprecated Asks were removed: this hub always sends `waits: []` (kept on the wire so
 * an older app reading `waits` still works); the panel never reads it.
 */
export interface TimelineWait {
  askId: string
  question: string
  askedAt: string
  answeredAt: string | null
}

/** A report drawn as a mark. */
export interface TimelineMark {
  id: string
  type: string
  text: string | null
  /** A todo's state. */
  state: string | null
  author: ReportAuthor
  createdAt: string
}

/** One task with agent activity since the range's start. */
export interface TimelineTask {
  taskId: string
  title: string
  projectId: string
  projectName: string | null
  projectColor: string | null
  /** In a done (terminal) status. */
  done: boolean
  spans: TimelineSpan[]
  /** @deprecated Always empty (see {@link TimelineWait}); never read. */
  waits: TimelineWait[]
  marks: TimelineMark[]
}

// ── Derivation ──────────────────────────────────────────────────────────────

const MINUTE = 60_000
const HOUR = 60 * MINUTE

/**
 * Agent states drawn as running: the main loop working, or only its helpers. Not
 * `starting` (an agent booting does no work: opening a task would draw a bar).
 */
const RUN_STATES: ReadonlySet<string> = new Set(['running', 'background'])

/** Spans this close together are one bar (a state flip, a restart). */
const JOIN_MS = 1_000

const startOfDay = (t: number, daysBack = 0): number => {
  const d = new Date(t)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - daysBack).getTime()
}

const floorHour = (t: number): number => {
  const d = new Date(t)
  d.setMinutes(0, 0, 0)
  return d.getTime()
}

/**
 * Where a range's data starts: what the panel asks the hub for. Stable for an hour at
 * least, so polling keeps one query: today from midnight, 24 hours from the hour at or
 * before a day ago, 7 days from the midnight six days back.
 */
export function timelineSince(range: TimelineRange, now: number): number {
  if (range === 'today') return startOfDay(now)
  if (range === '7d') return startOfDay(now, 6)
  return floorHour(now - 24 * HOUR)
}

export interface TimelineWindow {
  from: number
  /** A little past now, so the now line and its flags have room. */
  to: number
  now: number
}

/**
 * The time a range shows. Today starts at the hour of its first activity (not before
 * midnight, and at least an hour back), so a day that began at 9 is not mostly empty.
 */
export function timelineWindow(
  range: TimelineRange,
  now: number,
  earliest: number | null
): TimelineWindow {
  let from: number
  if (range === 'today') {
    const first = Math.min(earliest ?? now, now - HOUR)
    from = Math.max(startOfDay(now), floorHour(first))
  } else if (range === '24h') from = now - 24 * HOUR
  else from = startOfDay(now, 6)
  const to = now + Math.max(5 * MINUTE, (now - from) * 0.03)
  return { from, to, now }
}

const pad = (n: number): string => String(n).padStart(2, '0')
const hhmm = (t: number): string => {
  const d = new Date(t)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export interface TimelineTick {
  at: number
  label: string
}

/** The axis: labeled ticks, and lines at each midnight inside the window. */
export function timelineAxis(
  range: TimelineRange,
  w: TimelineWindow
): { ticks: TimelineTick[]; dayLines: number[] } {
  const today = startOfDay(w.now)
  const midnights: number[] = []
  for (let back = 0; ; back++) {
    const m = startOfDay(w.now, back)
    if (m <= w.from) break
    midnights.unshift(m)
  }
  if (range === '7d') {
    const days = [startOfDay(w.from), ...midnights].filter((m) => m >= w.from)
    return {
      ticks: days.map((m) => ({
        at: m,
        label: m === today ? 'Today' : WEEKDAYS[new Date(m).getDay()]
      })),
      dayLines: midnights
    }
  }
  const span = w.now - w.from
  const step = range === '24h' ? 3 : span <= 6 * HOUR ? 1 : span <= 12 * HOUR ? 2 : 3
  const ticks: TimelineTick[] = []
  const first = new Date(w.from)
  first.setMinutes(0, 0, 0)
  if (first.getTime() < w.from) first.setHours(first.getHours() + 1)
  for (const d = first; d.getTime() <= w.now; d.setHours(d.getHours() + 1)) {
    if (d.getHours() % step !== 0) continue
    const at = d.getTime()
    ticks.push({ at, label: range === '24h' && at === today ? 'Today' : hhmm(at) })
  }
  return { ticks, dayLines: range === '24h' ? midnights : [] }
}

/** `45m`, `2h 5m`. */
export function formatTimelineDuration(ms: number): string {
  const m = Math.max(0, Math.floor(ms / MINUTE))
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`
}

interface Interval {
  from: number
  to: number
}

const ms = (iso: string): number => Date.parse(iso)

/** Sorted, merged. */
function union(list: Interval[]): Interval[] {
  const sorted = list.filter((i) => i.to > i.from).sort((a, b) => a.from - b.from)
  const out: Interval[] = []
  for (const i of sorted) {
    const last = out[out.length - 1]
    if (last && i.from <= last.to + JOIN_MS) last.to = Math.max(last.to, i.to)
    else out.push({ ...i })
  }
  return out
}

/** `a` minus `b` (both merged). */
function subtract(a: Interval[], b: Interval[]): Interval[] {
  const out: Interval[] = []
  for (const i of a) {
    let pieces: Interval[] = [i]
    for (const cut of b) {
      pieces = pieces.flatMap((p) => {
        if (cut.to <= p.from || cut.from >= p.to) return [p]
        const keep: Interval[] = []
        if (cut.from > p.from) keep.push({ from: p.from, to: cut.from })
        if (cut.to < p.to) keep.push({ from: cut.to, to: p.to })
        return keep
      })
    }
    out.push(...pieces)
  }
  return out
}

const clip = (list: Interval[], from: number, to: number): Interval[] =>
  list.flatMap((i) =>
    i.to <= from || i.from >= to ? [] : [{ from: Math.max(i.from, from), to: Math.min(i.to, to) }]
  )

const total = (list: Interval[]): number => list.reduce((s, i) => s + (i.to - i.from), 0)

export interface TimelineSegment {
  /** `done`: the agent ran on a task that is done now. */
  kind: 'run' | 'wait' | 'done'
  from: number
  to: number
  /** Still going on now. */
  open: boolean
}

export interface TimelineMarkGroup {
  /** Where it is drawn: the mean time of its reports. */
  at: number
  /** `ask` when any is an ask, else the latest one's type. */
  kind: TimelineMarkType
  marks: TimelineMark[]
}

export interface TimelineLane {
  task: TimelineTask
  state: TimelineLaneState
  segments: TimelineSegment[]
  marks: TimelineMarkGroup[]
  /** How long it has been waiting on you, now (0: it does not need you). */
  waitingFor: number
  /** Agent time in the window. */
  agentTime: number
  lastActivity: number
}

/** Who wrote a report, as the Activity panel says it. */
export function timelineWho(author: ReportAuthor): string {
  if (author.type === 'user') return 'You'
  if (author.type === 'hook') return 'Auto'
  return author.id ?? 'Agent'
}

/** One mark's line in its tooltip: `09:12 · Auto · Snapshot tests · doing`. */
export function timelineMarkLine(mark: TimelineMark, withDay: boolean): string {
  const at = ms(mark.createdAt)
  const when = withDay ? `${WEEKDAYS[new Date(at).getDay()]} ${hhmm(at)}` : hhmm(at)
  const text =
    mark.type === 'answer'
      ? `“${mark.text ?? ''}”`
      : mark.type === 'todo' && mark.state
        ? `${mark.text ?? ''} · ${mark.state}`
        : (mark.text ?? '')
  return `${when} · ${timelineWho(mark.author)} · ${text}`
}

const isMarkType = (t: string): t is TimelineMarkType =>
  (TIMELINE_MARK_TYPES as readonly string[]).includes(t)

/**
 * One task's lane in window `w`, or null when it had no activity in it. `waitingSince`:
 * when the task began to need you, if it does now (epoch ms; null: it does not).
 */
export function timelineLane(
  task: TimelineTask,
  w: TimelineWindow,
  marks: readonly TimelineMarkType[],
  waitingSince: number | null = null
): TimelineLane | null {
  const OPEN = Number.POSITIVE_INFINITY
  const runAll = union(
    task.spans
      .filter((s) => RUN_STATES.has(s.state))
      .map((s) => ({ from: ms(s.startedAt), to: s.endedAt ? ms(s.endedAt) : OPEN }))
  )
  const waitAll = waitingSince === null ? [] : [{ from: waitingSince, to: OPEN }]
  const run = clip(runAll, w.from, w.now)
  const wait = clip(waitAll, w.from, w.now)
  const inWindow = task.marks.filter((m) => {
    const at = ms(m.createdAt)
    return at >= w.from && at <= w.now
  })
  if (run.length === 0 && wait.length === 0 && inWindow.length === 0) return null

  const openWait = waitAll.find((i) => i.to === OPEN)
  const openRun = runAll.some((i) => i.to === OPEN)
  const state: TimelineLaneState = openWait ? 'wait' : openRun ? 'run' : task.done ? 'done' : 'idle'
  const runKind = task.done ? 'done' : 'run'
  const segments: TimelineSegment[] = [
    ...subtract(run, wait).map((i) => ({
      kind: runKind as TimelineSegment['kind'],
      from: i.from,
      to: i.to,
      open: openRun && i.to >= w.now
    })),
    ...wait.map((i) => ({
      kind: 'wait' as const,
      from: i.from,
      to: i.to,
      open: !!openWait && i.to >= w.now
    }))
  ]

  // Marks closer than ~1.2% of the window are one.
  const near = (w.to - w.from) * 0.012
  const groups: TimelineMarkGroup[] = []
  const shown = inWindow
    .filter((m) => isMarkType(m.type) && marks.includes(m.type))
    .sort((a, b) => ms(a.createdAt) - ms(b.createdAt))
  let current: TimelineMark[] = []
  const flush = (): void => {
    if (current.length === 0) return
    const at = current.reduce((s, m) => s + ms(m.createdAt), 0) / current.length
    const kind = current.some((m) => m.type === 'ask')
      ? 'ask'
      : (current[current.length - 1].type as TimelineMarkType)
    groups.push({ at, kind, marks: current })
    current = []
  }
  for (const m of shown) {
    const last = current[current.length - 1]
    if (last && ms(m.createdAt) - ms(last.createdAt) >= near) flush()
    current.push(m)
  }
  flush()

  const lastActivity = Math.max(
    Number.NEGATIVE_INFINITY,
    ...inWindow.map((m) => ms(m.createdAt)),
    ...run.map((i) => i.to),
    ...wait.map((i) => i.to)
  )
  return {
    task,
    state,
    segments,
    marks: groups,
    waitingFor: openWait ? Math.max(0, w.now - openWait.from) : 0,
    agentTime: total(run),
    lastActivity
  }
}

/**
 * Which tasks a view's Timeline considers: THE one place a view's own task filters
 * apply — its projects, and `include` for any other the view has (its task filters).
 * The panel's Filter (projects, states) narrows what this returns.
 */
export interface TimelineViewFilter {
  /** The view's projects; empty: all projects. */
  projectIds: readonly string[]
  include?: (task: TimelineTask) => boolean
}

export function timelineTasksInView(
  tasks: readonly TimelineTask[],
  filter: TimelineViewFilter
): TimelineTask[] {
  return tasks.filter(
    (t) =>
      (filter.projectIds.length === 0 || filter.projectIds.includes(t.projectId)) &&
      (!filter.include || filter.include(t))
  )
}

const RANK: Record<TimelineLaneState, number> = { wait: 0, run: 1, idle: 2, done: 3 }

export interface TimelineProject {
  id: string
  name: string
  color: string | null
}

export interface DerivedTimeline {
  window: TimelineWindow
  ticks: TimelineTick[]
  dayLines: number[]
  /** The lanes shown, in order. */
  lanes: TimelineLane[]
  /** With grouping by project: the lanes by project, in lane order. */
  groups: { project: TimelineProject; lanes: TimelineLane[] }[] | null
  /** Projects with a lane in the view (the Filter's choices). */
  projects: TimelineProject[]
  /** Summed over the lanes shown. */
  waitingNow: number
  waitingTasks: number
  agentTime: number
}

const projectOf = (t: TimelineTask): TimelineProject => ({
  id: t.projectId,
  name: t.projectName ?? 'Unknown project',
  color: t.projectColor
})

/**
 * Everything the Timeline panel draws, from the hub's data. `waitingSince`: when a task
 * began to need you, if it does now (the live agent group; absent: none does).
 */
export function deriveTimeline(
  tasks: readonly TimelineTask[],
  opts: {
    now: number
    settings: TimelineSettings
    view: TimelineViewFilter
    waitingSince?: (taskId: string) => number | null
  }
): DerivedTimeline {
  const { now, settings } = opts
  const inView = timelineTasksInView(tasks, opts.view)
  const since = timelineSince(settings.range, now)
  let earliest: number | null = null
  const waitingOf = (taskId: string): number | null => opts.waitingSince?.(taskId) ?? null
  for (const t of inView) {
    const since0 = waitingOf(t.taskId)
    const times = [
      ...t.spans.filter((s) => RUN_STATES.has(s.state)).map((s) => ms(s.startedAt)),
      ...(since0 === null ? [] : [since0]),
      ...t.marks.map((m) => ms(m.createdAt))
    ]
    for (const at of times) {
      const clamped = Math.max(at, since)
      if (earliest === null || clamped < earliest) earliest = clamped
    }
  }
  const window = timelineWindow(settings.range, now, earliest)
  const all = inView.flatMap((t) => {
    const lane = timelineLane(t, window, settings.marks, waitingOf(t.taskId))
    return lane ? [lane] : []
  })
  const projects = new Map<string, TimelineProject>()
  for (const l of all)
    if (!projects.has(l.task.projectId)) projects.set(l.task.projectId, projectOf(l.task))
  const lanes = all
    .filter(
      (l) =>
        (settings.projectIds.length === 0 || settings.projectIds.includes(l.task.projectId)) &&
        (settings.states.length === 0 || settings.states.includes(l.state))
    )
    .sort((a, b) =>
      settings.order === 'wait'
        ? RANK[a.state] - RANK[b.state] ||
          b.waitingFor - a.waitingFor ||
          b.lastActivity - a.lastActivity ||
          a.task.title.localeCompare(b.task.title)
        : b.lastActivity - a.lastActivity || a.task.title.localeCompare(b.task.title)
    )
  let groups: DerivedTimeline['groups'] = null
  if (settings.group === 'project') {
    const byProject = new Map<string, { project: TimelineProject; lanes: TimelineLane[] }>()
    for (const l of lanes) {
      const g = byProject.get(l.task.projectId) ?? { project: projectOf(l.task), lanes: [] }
      g.lanes.push(l)
      byProject.set(l.task.projectId, g)
    }
    groups = [...byProject.values()]
  }
  const { ticks, dayLines } = timelineAxis(settings.range, window)
  return {
    window,
    ticks,
    dayLines,
    lanes,
    groups,
    projects: [...projects.values()].sort((a, b) => a.name.localeCompare(b.name)),
    waitingNow: lanes.reduce((s, l) => s + l.waitingFor, 0),
    waitingTasks: lanes.filter((l) => l.state === 'wait').length,
    agentTime: lanes.reduce((s, l) => s + l.agentTime, 0)
  }
}
