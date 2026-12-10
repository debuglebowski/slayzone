import { z } from 'zod'
import {
  WORKFLOW_CATEGORIES,
  getColumnById,
  resolveStatusId,
  type ColumnConfig,
  type WorkflowCategory
} from '@slayzone/workflow'
import type { TerminalState } from '@slayzone/terminal-contracts'
import type { AgentGroup } from './agent-group'
import { timeOf } from './time'
import type { Task } from './types'

/**
 * Snooze and the agent statuses — the ONE rule every surface follows.
 *
 * A snooze waits for a time (`snoozed_until`), for other tasks to reach a state
 * (`snooze_wake_on`: their status, or where their agent stands), or both — then it
 * wakes at whichever comes first. While a task is snoozed ({@link isTaskSnoozed}) it is
 * just snoozed: NEITHER unread (the dot, `needs_attention`) NOR unacknowledged (Needs
 * you). Both are masked, not erased: the hub keeps maintaining the stored flags, nothing
 * reads them until the task wakes. A blocker (a question or permission prompt) does not
 * pull a snoozed task into Needs you either — the user asked not to be bothered until
 * then.
 *
 * Waking — the time runs out or the watched tasks get there (the hub's scheduler,
 * `snooze-wake.ts` in `@slayzone/task`), or the user unsnoozes it — gives the task
 * BOTH: unread, stamped now, and unacknowledged ({@link snoozeWakePatch}), so it lands
 * in Needs you with its dot. Every wake is one write, the hub's `updateTask` clearing a
 * snooze the task had ({@link wakesFromSnooze}).
 */

// --- Waiting on other tasks --------------------------------------------------------

/** Where a watched task's agent stands, as a snooze can wait for it. */
export const SNOOZE_AGENT_STATES = ['stopped', 'needs-you', 'running'] as const
export type SnoozeAgentState = (typeof SNOOZE_AGENT_STATES)[number]

/** The most tasks one snooze can wait on. */
export const SNOOZE_WATCH_LIMIT = 20

export const snoozeWatchStateSchema = z.discriminatedUnion('kind', [
  /** The watched task is in this column of its project. */
  z.object({ kind: z.literal('status'), status: z.string().min(1) }),
  /** The watched task is in any column of this category (e.g. any completed one). */
  z.object({ kind: z.literal('category'), category: z.enum(WORKFLOW_CATEGORIES) }),
  /** The watched task's main agent stands here ({@link snoozeWatchMet}). */
  z.object({ kind: z.literal('agent'), agent: z.enum(SNOOZE_AGENT_STATES) })
])

const watchSchema = z.object({
  taskId: z.string().min(1),
  state: snoozeWatchStateSchema,
  /** When the hub saw it met (epoch ms): it stays met from then on. Set by the hub. */
  metAt: z.number().nullable().optional()
})

/** A snooze's condition: wake once all (or any) of these tasks reached their state. */
export const snoozeWakeOnSchema = z.object({
  match: z.enum(['all', 'any']),
  watches: z.array(watchSchema).min(1).max(SNOOZE_WATCH_LIMIT)
})

export type SnoozeWatchState = z.infer<typeof snoozeWatchStateSchema>
export type SnoozeWatch = z.infer<typeof watchSchema>
export type SnoozeWakeOn = z.infer<typeof snoozeWakeOnSchema>

/** Why the hub woke a task waiting on other tasks (`tasks.snooze_woke_by`). */
export interface SnoozeWokeBy {
  /** Epoch ms. */
  at: number
  /**
   * `met`: the watched tasks got there. `gone`: a watched task was deleted or archived.
   * `time`: a block by hand reached the time it was set to lift (`blocked_until`; only
   * in `tasks.unblocked_by`).
   */
  reason: 'met' | 'gone' | 'time'
  /** The watched tasks that did it. */
  taskIds: string[]
}

/** A stored condition (the JSON column, or already parsed); null when absent or malformed. */
export function parseSnoozeWakeOn(raw: unknown): SnoozeWakeOn | null {
  if (raw === null || raw === undefined || raw === '') return null
  let value = raw
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw)
    } catch {
      return null
    }
  }
  const parsed = snoozeWakeOnSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

/** A stored wake reason; null when absent or malformed. */
export function parseSnoozeWokeBy(raw: unknown): SnoozeWokeBy | null {
  if (raw === null || raw === undefined || raw === '') return null
  try {
    const v = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Partial<SnoozeWokeBy>
    if (
      typeof v?.at !== 'number' ||
      (v.reason !== 'met' && v.reason !== 'gone' && v.reason !== 'time') ||
      !Array.isArray(v.taskIds)
    )
      return null
    return { at: v.at, reason: v.reason, taskIds: v.taskIds.filter((id) => typeof id === 'string') }
  } catch {
    return null
  }
}

/** What the hub knows of a watched task (not deleted, not archived). */
export interface SnoozeWatchFacts {
  status: string
  /** Its project's columns. */
  columns: ColumnConfig[] | null | undefined
  /** Its main agent's state; undefined: no live agent. */
  mainState: TerminalState | undefined
  /** Its agent group (`taskAgentGroup`). */
  agentGroup: AgentGroup
}

const STOPPED: ReadonlySet<TerminalState | undefined> = new Set<TerminalState>([
  'idle',
  'error',
  'background',
  'hibernated'
])

/**
 * Whether a watched task is in `state`. Agent: `stopped` — its main agent finished its
 * turn, errored, only subagents left, or paused (no live agent is not stopped: it may
 * just not be back yet after a restart); `running` — working or starting; `needs-you`
 * — its agent group is Needs you.
 */
export function snoozeWatchMet(state: SnoozeWatchState, facts: SnoozeWatchFacts): boolean {
  switch (state.kind) {
    case 'status':
      return facts.status === state.status
    case 'category':
      return getColumnById(facts.status, facts.columns)?.category === state.category
    case 'agent':
      if (state.agent === 'stopped') return STOPPED.has(facts.mainState)
      if (state.agent === 'running')
        return facts.mainState === 'running' || facts.mainState === 'starting'
      return facts.agentGroup === 'needs-you'
  }
}

export interface SnoozeWakeOnVerdict {
  /** The condition with every watch met now latched (`metAt`). */
  wakeOn: SnoozeWakeOn
  /** A watch was latched: store `wakeOn`. */
  changed: boolean
  /** Wake the task, and why; null: keep waiting. */
  wake: Omit<SnoozeWokeBy, 'at'> | null
}

/**
 * Looks at a condition against its watched tasks now (`factsOf`: null = the task is
 * deleted or archived). A watch met is latched — it stays met even if its task moves on
 * — so "all" means every one got there at some point since the snooze. A watched task
 * gone wakes the task at once: it can never get there.
 */
export function evaluateSnoozeWakeOn(
  wakeOn: SnoozeWakeOn,
  factsOf: (taskId: string) => SnoozeWatchFacts | null,
  now: number
): SnoozeWakeOnVerdict {
  const gone: string[] = []
  let changed = false
  const watches = wakeOn.watches.map((watch) => {
    const facts = factsOf(watch.taskId)
    if (!facts) {
      gone.push(watch.taskId)
      return watch
    }
    if (watch.metAt != null || !snoozeWatchMet(watch.state, facts)) return watch
    changed = true
    return { ...watch, metAt: now }
  })
  const next = changed ? { ...wakeOn, watches } : wakeOn
  if (gone.length > 0) return { wakeOn: next, changed, wake: { reason: 'gone', taskIds: gone } }
  const met = watches.filter((w) => w.metAt != null).map((w) => w.taskId)
  const wakes = wakeOn.match === 'any' ? met.length > 0 : met.length === watches.length
  return { wakeOn: next, changed, wake: wakes ? { reason: 'met', taskIds: met } : null }
}

/**
 * A watched state as typed (`slay tasks snooze --wait <task>=<state>`): `agent:`,
 * `status:` or `category:` says which kind; bare, an agent word (stopped, needs-you,
 * running) first, then a column of the watched task's project (`columns`: id, label or
 * slug), then a category (completed, canceled, …). Null: none of them.
 */
export function resolveSnoozeWatchState(
  input: string,
  columns: ColumnConfig[] | null | undefined
): SnoozeWatchState | null {
  const text = input.trim()
  const at = text.indexOf(':')
  const kind = at === -1 ? null : text.slice(0, at).toLowerCase()
  const value = at === -1 ? text : text.slice(at + 1).trim()
  const agent = (SNOOZE_AGENT_STATES as readonly string[]).includes(value.toLowerCase())
    ? (value.toLowerCase() as SnoozeAgentState)
    : null
  const status = resolveStatusId(value, columns)
  const category = (WORKFLOW_CATEGORIES as readonly string[]).includes(value.toLowerCase())
    ? (value.toLowerCase() as WorkflowCategory)
    : null
  if (kind === 'agent') return agent ? { kind: 'agent', agent } : null
  if (kind === 'status') return status ? { kind: 'status', status } : null
  if (kind === 'category') return category ? { kind: 'category', category } : null
  if (kind !== null) return null
  if (agent) return { kind: 'agent', agent }
  if (status) return { kind: 'status', status }
  if (category) return { kind: 'category', category }
  return null
}

// --- Snoozed or not ----------------------------------------------------------------

/** The task fields a snooze is made of. `snooze_wake_on` absent: an older hub. */
export type SnoozeFields = Pick<Task, 'snoozed_until'> & Partial<Pick<Task, 'snooze_wake_on'>>

/**
 * Whether `task` is snoozed at `now` (epoch ms; default: the clock): its time is still
 * ahead, or it has no time and waits on other tasks. A time passed is due — the hub
 * wakes it — even if the tasks it waits on are not there yet.
 */
export function isTaskSnoozed(task: SnoozeFields, now: number = Date.now()): boolean {
  if (task.snoozed_until) return timeOf(task.snoozed_until) > now
  return !!task.snooze_wake_on
}

/** Whether `task` has a snooze at all: snoozed now, or run out and not woken yet. */
export function hasSnooze(task: SnoozeFields): boolean {
  return !!task.snoozed_until || !!task.snooze_wake_on
}

/** Whether `task` shows as unread: its `needs_attention`, masked while it is snoozed. */
export function isUnread(
  task: Pick<Task, 'needs_attention'> & SnoozeFields,
  now: number = Date.now()
): boolean {
  return !!task.needs_attention && !isTaskSnoozed(task, now)
}

/** The row a task wakes to (`now`: epoch ms): unread from now, unacknowledged, not snoozed. */
export function snoozeWakePatch(now: number): {
  snoozed_until: null
  snooze_wake_on: null
  needs_attention: true
  needs_attention_at: number
  acknowledged: false
} {
  return {
    snoozed_until: null,
    snooze_wake_on: null,
    needs_attention: true,
    needs_attention_at: now,
    acknowledged: false
  }
}

/** A task write's snooze fields (`UpdateTaskInput`). */
export interface SnoozeWrite {
  snoozedUntil?: string | null
  snoozeWakeOn?: SnoozeWakeOn | null
}

/**
 * The snooze a write leaves; undefined: it writes none. A snooze is one thing: writing
 * either field replaces all of it, the other cleared — so `snoozedUntil: null` (every
 * Unsnooze) ends a snooze of any kind, and snoozing to a time drops a condition.
 */
export function snoozeOfWrite(
  write: SnoozeWrite
): { until: string | null; wakeOn: SnoozeWakeOn | null } | undefined {
  if (write.snoozedUntil === undefined && write.snoozeWakeOn === undefined) return undefined
  return { until: write.snoozedUntil ?? null, wakeOn: write.snoozeWakeOn ?? null }
}

/**
 * Whether a write wakes a task whose snooze was `before`: it ends a snooze the task had
 * — running or already run out (not woken yet). A new snooze (re-snoozing) is no wake.
 * A write that also closes the task (done, canceled) is not one either; the caller
 * rules that out.
 */
export function wakesFromSnooze(before: SnoozeFields, write: SnoozeWrite): boolean {
  const next = snoozeOfWrite(write)
  return hasSnooze(before) && !!next && next.until === null && next.wakeOn === null
}

/**
 * Of the timed snoozes `rows`, the ones due at `now` (`snoozed_until` reached), and when
 * the nearest one still ahead is due (epoch ms; null: none).
 */
export function nextSnoozeWake(
  rows: ReadonlyArray<{ id: string; snoozed_until: string }>,
  now: number
): { due: string[]; nextAt: number | null } {
  const due: string[] = []
  let nextAt: number | null = null
  for (const row of rows) {
    const at = timeOf(row.snoozed_until)
    if (at <= now) due.push(row.id)
    else if (nextAt === null || at < nextAt) nextAt = at
  }
  return { due, nextAt }
}

// --- Words -------------------------------------------------------------------------

const CATEGORY_LABELS: Record<WorkflowCategory, string> = {
  triage: 'triage',
  backlog: 'backlog',
  unstarted: 'not started',
  started: 'started',
  completed: 'done',
  canceled: 'canceled'
}

const AGENT_LABELS: Record<SnoozeAgentState, string> = {
  stopped: 'agent stops',
  'needs-you': 'needs you',
  running: 'agent runs'
}

/**
 * A watched state in words, to follow a task's title: "is in Review", "is done",
 * "agent stops". `columns`: the watched task's project's (for a column's label).
 */
export function describeSnoozeWatchState(
  state: SnoozeWatchState,
  columns?: ColumnConfig[] | null
): string {
  switch (state.kind) {
    case 'status':
      return `is in ${getColumnById(state.status, columns)?.label ?? state.status}`
    case 'category':
      return `is ${CATEGORY_LABELS[state.category]}`
    case 'agent':
      return AGENT_LABELS[state.agent]
  }
}

/**
 * What a snooze waits for, in words: each watched task's title and state, joined by
 * "and" (all) or "or" (any); a watch already met is marked ✓. `lookup`: a watched
 * task's title and its project's columns (undefined: unknown here — "a task").
 */
export function describeSnoozeWait(
  wakeOn: SnoozeWakeOn,
  lookup: (taskId: string) => { title: string; columns?: ColumnConfig[] | null } | undefined
): string {
  const parts = wakeOn.watches.map((watch) => {
    const known = lookup(watch.taskId)
    const met = watch.metAt != null ? ' ✓' : ''
    const title = known?.title ?? 'a task'
    // "Beta's agent stops", "Beta needs you", "Beta is in Review".
    const owner =
      watch.state.kind === 'agent' && watch.state.agent !== 'needs-you' ? `${title}'s` : title
    return `${owner} ${describeSnoozeWatchState(watch.state, known?.columns)}${met}`
  })
  const join = wakeOn.match === 'any' ? ' or ' : ' and '
  return parts.length <= 2
    ? parts.join(join)
    : `${parts.slice(0, -1).join(', ')}${join}${parts[parts.length - 1]}`
}
