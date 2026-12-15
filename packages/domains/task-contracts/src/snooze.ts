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
 * A snooze waits for a time (`snoozed_until`). Waiting for other tasks to reach a state
 * is blocking, not snoozing (`blocker-wait.ts`): the states it waits for are defined
 * here. While a task is snoozed ({@link isTaskSnoozed}) it is
 * just snoozed: NEITHER unread (the dot, `needs_attention`) NOR unacknowledged (Needs
 * you). Both are masked, not erased: the hub keeps maintaining the stored flags, nothing
 * reads them until the task wakes. A blocker (a question or permission prompt) does not
 * pull a snoozed task into Needs you either — the user asked not to be bothered until
 * then.
 *
 * Waking — the time runs out (the hub's scheduler, `snooze-wake.ts` in
 * `@slayzone/task`), or the user unsnoozes it — gives the task
 * BOTH: unread, stamped now, and unacknowledged ({@link snoozeWakePatch}), so it lands
 * in Needs you with its dot. Every wake is one write, the hub's `updateTask` clearing a
 * snooze the task had ({@link wakesFromSnooze}).
 *
 * A message reaching its agent ends a snooze too, whoever sent it (`attention.ts` in
 * `@slayzone/task`): the agent goes to running, and its turn ending puts the task in
 * Needs you. A block stays.
 */

// --- Waiting on other tasks (blockers) ---------------------------------------------

/** Where a watched task's agent stands, as a blocker can be waited for. */
export const SNOOZE_AGENT_STATES = ['stopped', 'needs-you', 'running'] as const
export type SnoozeAgentState = (typeof SNOOZE_AGENT_STATES)[number]

/** The most tasks one task can be blocked on at once. */
export const SNOOZE_WATCH_LIMIT = 20

export const snoozeWatchStateSchema = z.discriminatedUnion('kind', [
  /** The watched task is in this column of its project. */
  z.object({ kind: z.literal('status'), status: z.string().min(1) }),
  /** The watched task is in any column of this category (e.g. any completed one). */
  z.object({ kind: z.literal('category'), category: z.enum(WORKFLOW_CATEGORIES) }),
  /** The watched task's main agent stands here ({@link snoozeWatchMet}). */
  z.object({ kind: z.literal('agent'), agent: z.enum(SNOOZE_AGENT_STATES) })
])

export type SnoozeWatchState = z.infer<typeof snoozeWatchStateSchema>

/** Why the hub unblocked a task (`tasks.unblocked_by`). */
export interface SnoozeWokeBy {
  /** Epoch ms. */
  at: number
  /**
   * `met`: the blockers got there. `gone`: a blocker was deleted or archived. `time`:
   * the block reached the time it was set to lift (`blocked_until`).
   */
  reason: 'met' | 'gone' | 'time'
  /** The blockers that did it. */
  taskIds: string[]
}

/** A stored unblock reason; null when absent or malformed. */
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

/**
 * A watched state as typed (`slay tasks blockers --until <state>`): `agent:`,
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

/** The task fields a snooze is made of. */
export type SnoozeFields = Pick<Task, 'snoozed_until'>

/**
 * Whether `task` is snoozed at `now` (epoch ms; default: the clock): its time is still
 * ahead. A time passed is due — the hub wakes it.
 */
export function isTaskSnoozed(task: SnoozeFields, now: number = Date.now()): boolean {
  return !!task.snoozed_until && timeOf(task.snoozed_until) > now
}

/** Whether `task` has a snooze at all: snoozed now, or run out and not woken yet. */
export function hasSnooze(task: SnoozeFields): boolean {
  return !!task.snoozed_until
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
  needs_attention: true
  needs_attention_at: number
  acknowledged: false
} {
  return {
    snoozed_until: null,
    needs_attention: true,
    needs_attention_at: now,
    acknowledged: false
  }
}

/** A task write's snooze fields (`UpdateTaskInput`). */
export interface SnoozeWrite {
  snoozedUntil?: string | null
}

/** The snooze a write leaves; undefined: it writes none (`snoozedUntil: null`: Unsnooze). */
export function snoozeOfWrite(write: SnoozeWrite): { until: string | null } | undefined {
  if (write.snoozedUntil === undefined) return undefined
  return { until: write.snoozedUntil }
}

/**
 * Whether a write wakes a task whose snooze was `before`: it ends a snooze the task had
 * — running or already run out (not woken yet). A new snooze (re-snoozing) is no wake.
 * A write that also closes the task (done, canceled) is not one either; the caller
 * rules that out.
 */
export function wakesFromSnooze(before: SnoozeFields, write: SnoozeWrite): boolean {
  const next = snoozeOfWrite(write)
  return hasSnooze(before) && !!next && next.until === null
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
