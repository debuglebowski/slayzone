import type { SlayzoneDb } from '@slayzone/platform'
import {
  OUT_OF_NEEDS_YOU,
  statusStage,
  taskAgentGroup,
  type SnoozeWatchFacts
} from '@slayzone/task-contracts'
import { parseColumnsConfig } from '@slayzone/projects-contracts'
import type { TerminalState } from '@slayzone/terminal-contracts'
import { needsYouScopesOf } from './needs-you-scopes.js'

/**
 * What the hub knows of tasks waited for — a "blocked by" link's blocker
 * (`blocker-wait.ts` in @slayzone/task-contracts): {@link readSnoozeWatchFacts}. The
 * hub's waker (`snooze-wake.ts`, `blocker-wake.ts`) clears a link when its blocker
 * gets there.
 */

/** The hub's live agent facts (`agent-facts.ts`): each task's main agent and blockers. */
export interface SnoozeAgentFactsReader {
  mainState(taskId: string, tabId?: string): TerminalState | undefined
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
  main_agent_tab_id: string | null
  status: string
  needs_attention: number
  is_blocked: number
  blocked_now: number
  snoozed_until: string | null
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
    `SELECT t.id, t.title, t.main_agent_tab_id, t.status, t.needs_attention, t.is_blocked, t.blocked_now, t.snoozed_until,
            p.columns_config
       FROM tasks t LEFT JOIN projects p ON p.id = t.project_id
      WHERE t.deleted_at IS NULL AND t.archived_at IS NULL
        AND t.id IN (${ids.map(() => '?').join(', ')})`,
    ids
  )
  // The agent group each task's own person sees (their Needs you rules).
  const scopes = await needsYouScopesOf(
    db,
    rows.map((r) => r.id)
  )
  const facts = new Map<string, WatchedTask>()
  for (const row of rows) {
    const columns = parseColumnsConfig(row.columns_config)
    const mainState = agentFactsReader?.mainState(row.id, row.main_agent_tab_id ?? row.id)
    const blocked = agentFactsReader?.blocked(row.id) ?? false
    const task = {
      snoozed_until: row.snoozed_until,
      is_blocked: !!row.is_blocked,
      blocked_now: !!row.blocked_now
    }
    const scope = scopes.get(row.id) ?? OUT_OF_NEEDS_YOU
    facts.set(row.id, {
      title: row.title,
      status: row.status,
      columns,
      mainState,
      agentGroup: taskAgentGroup(
        task,
        mainState,
        blocked,
        statusStage(row.status, columns),
        scope,
        now
      )
    })
  }
  return facts
}
