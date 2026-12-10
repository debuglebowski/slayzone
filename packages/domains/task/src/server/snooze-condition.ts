import type { SlayzoneDb } from '@slayzone/platform'
import {
  describeSnoozeWatchState,
  evaluateSnoozeWakeOn,
  parseSnoozeWakeOn,
  snoozeWakeOnSchema,
  taskAgentGroup,
  type SnoozeWakeOn,
  type SnoozeWatchFacts
} from '@slayzone/task-contracts'
import { isKnownStatus, isTerminalStatus, parseColumnsConfig } from '@slayzone/projects-contracts'
import type { TerminalState } from '@slayzone/terminal-contracts'
import { listOpenAskTaskIds } from './reports.js'

/**
 * Snooze until other tasks reach a state (`snooze.ts` in @slayzone/task-contracts), on
 * the hub: what it knows of the watched tasks ({@link readSnoozeWatchFacts}) and the
 * check of a new snooze ({@link checkSnoozeWakeOn}). The hub's scheduler
 * (`snooze-wake.ts`) wakes the task when the condition is met.
 */

/** The hub's live agent facts (`agent-facts.ts`): each task's main agent and blockers. */
export interface SnoozeAgentFactsReader {
  mainState(taskId: string): TerminalState | undefined
  blocked(taskId: string): boolean
}

let agentFactsReader: SnoozeAgentFactsReader | null = null

/**
 * The hub's composition installs its agent facts. Without them (tests, a host with no
 * agents) every watched agent reads as having none: an agent state is never met.
 */
export function setSnoozeAgentFacts(reader: SnoozeAgentFactsReader | null): void {
  agentFactsReader = reader
}

/** A watched task's facts and its title (for messages). */
export type WatchedTask = SnoozeWatchFacts & { title: string }

interface WatchedRow {
  id: string
  title: string
  status: string
  acknowledged: number | null
  needs_attention: number
  snoozed_until: string | null
  snooze_wake_on: string | null
  columns_config: string | null
}

/**
 * The watched tasks as they stand now. A task deleted or archived is left out: it can
 * no longer reach any state.
 */
export async function readSnoozeWatchFacts(
  db: SlayzoneDb,
  taskIds: readonly string[],
  now: number = Date.now()
): Promise<Map<string, WatchedTask>> {
  const ids = [...new Set(taskIds)]
  if (ids.length === 0) return new Map()
  const rows = await db.all<WatchedRow>(
    `SELECT t.id, t.title, t.status, t.acknowledged, t.needs_attention, t.snoozed_until,
            t.snooze_wake_on, p.columns_config
       FROM tasks t LEFT JOIN projects p ON p.id = t.project_id
      WHERE t.deleted_at IS NULL AND t.archived_at IS NULL
        AND t.id IN (${ids.map(() => '?').join(', ')})`,
    ids
  )
  const asks = await listOpenAskTaskIds(db, ids)
  const facts = new Map<string, WatchedTask>()
  for (const row of rows) {
    const columns = parseColumnsConfig(row.columns_config)
    const mainState = agentFactsReader?.mainState(row.id)
    const blocked = (agentFactsReader?.blocked(row.id) ?? false) || asks.has(row.id)
    const task = {
      acknowledged: row.acknowledged === null ? undefined : !!row.acknowledged,
      needs_attention: !!row.needs_attention,
      snoozed_until: row.snoozed_until,
      snooze_wake_on: parseSnoozeWakeOn(row.snooze_wake_on)
    }
    facts.set(row.id, {
      title: row.title,
      status: row.status,
      columns,
      mainState,
      agentGroup: taskAgentGroup(
        task,
        mainState,
        blocked,
        isTerminalStatus(row.status, columns),
        now
      )
    })
  }
  return facts
}

/**
 * A new snooze's condition for `taskId`, checked: the watched tasks exist (not deleted,
 * not archived), are not the task itself nor named twice, and a watched column is one
 * of its task's project. Watches already met are latched (`metAt`: now); a condition
 * already met as a whole is refused — the snooze would wake at once. Any `metAt` the
 * caller sent is dropped: the hub alone says when a watch was met.
 */
export async function checkSnoozeWakeOn(
  db: SlayzoneDb,
  taskId: string,
  wakeOn: SnoozeWakeOn,
  now: number = Date.now()
): Promise<{ ok: true; wakeOn: SnoozeWakeOn } | { ok: false; error: string }> {
  // Parsed here, whoever called: `task.updateMany` takes its input unchecked.
  const parsed = snoozeWakeOnSchema.safeParse(wakeOn)
  if (!parsed.success)
    return { ok: false, error: `Invalid snooze condition: ${parsed.error.issues[0]?.message}` }
  const fresh: SnoozeWakeOn = {
    match: parsed.data.match,
    watches: parsed.data.watches.map(({ taskId: id, state }) => ({ taskId: id, state }))
  }
  const ids = fresh.watches.map((w) => w.taskId)
  if (ids.includes(taskId)) return { ok: false, error: 'A task cannot wait on itself.' }
  if (new Set(ids).size !== ids.length)
    return { ok: false, error: 'A snooze names each task it waits on once.' }
  const facts = await readSnoozeWatchFacts(db, ids, now)
  for (const watch of fresh.watches) {
    const watched = facts.get(watch.taskId)
    if (!watched)
      return { ok: false, error: `No task ${watch.taskId} to wait on (deleted or archived).` }
    if (watch.state.kind === 'status' && !isKnownStatus(watch.state.status, watched.columns))
      return {
        ok: false,
        error: `Unknown status ${JSON.stringify(watch.state.status)} for "${watched.title}".`
      }
  }
  const verdict = evaluateSnoozeWakeOn(fresh, (id) => facts.get(id) ?? null, now)
  if (verdict.wake) {
    const said = verdict.wake.taskIds.map((id) => {
      const watched = facts.get(id)!
      const state = fresh.watches.find((w) => w.taskId === id)!.state
      return `"${watched.title}" ${describeSnoozeWatchState(state, watched.columns)}`
    })
    return { ok: false, error: `Already the case: ${said.join(', ')}. Nothing to wait for.` }
  }
  return { ok: true, wakeOn: verdict.wakeOn }
}
