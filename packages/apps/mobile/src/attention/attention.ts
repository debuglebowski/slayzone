/**
 * The 🔔 sheet's rows, as plain data — desktop's agent status panel: every hub's agents
 * (`mergeHubAgents`, in the shared groups' order: Needs you, Running, Idle, Paused, No
 * agent), for all projects or one project of one hub; in sections per group
 * (`attentionSections`), and whether the hubs' agents are in yet (`attentionLoad`) —
 * "No agents" only when they are.
 */
import { type AgentGroup, canAcknowledge } from '@slayzone/task-contracts'
import { agentStateLabel } from '../agents/agent-status'
import {
  type AgentRow,
  agentGroupTitle,
  mergeHubAgents,
  NO_OPEN_ASKS,
  type OpenAskKeys
} from '../agents/hub-agents'
import type { HubFeed } from '../hub-board'
import type { ProjectRef } from '../projects/hub-projects'

export function attentionRows(
  feeds: readonly HubFeed[],
  scope: ProjectRef | null,
  asks: OpenAskKeys = NO_OPEN_ASKS
): AgentRow[] {
  const rows = mergeHubAgents(feeds, asks)
  if (!scope) return rows
  return rows.filter((r) => r.hubId === scope.hubId && r.task.project_id === scope.projectId)
}

/**
 * `Website · Idle` (with several hubs, the hub too): the state of the main agent (the
 * one the group follows; else the session the row shows), or "Waiting for you" while
 * an agent is blocked on the user (a question, a permission, an open ask).
 */
export function attentionSubtitle(row: AgentRow, showHub: boolean): string {
  const state = row.blocked ? 'Waiting for you' : agentStateLabel(row.mainState ?? row.state)
  return [row.project?.name ?? 'Unknown project', showHub ? row.hubLabel : null, state]
    .filter(Boolean)
    .join(' · ')
}

/** The rows of one group, under its title. */
export interface AttentionSection {
  group: AgentGroup
  title: string
  rows: AgentRow[]
}

/** `rows` (already in group order, `mergeHubAgents`) under a header per group. */
export function attentionSections(rows: readonly AgentRow[]): AttentionSection[] {
  const sections: AttentionSection[] = []
  for (const row of rows) {
    const last = sections.at(-1)
    if (last?.group === row.group) last.rows.push(row)
    else sections.push({ group: row.group, title: agentGroupTitle(row.group), rows: [row] })
  }
  return sections
}

export type AttentionLoad =
  | { kind: 'ready' }
  | { kind: 'loading' }
  /** A hub's board or agents could not be read (and were never read). */
  | { kind: 'error'; message: string }

/**
 * Whether every hub's agents can be listed: its board (titles) and its agent sessions
 * are in. A failure is reported over a hub still loading (the user can act on it).
 */
export function attentionLoad(feeds: readonly HubFeed[]): AttentionLoad {
  let loading = false
  for (const { hub, board, agents } of feeds) {
    const boardError = board.data === undefined ? board.error : null
    const agentsError = agents.loaded ? null : agents.error
    const error = boardError ?? agentsError
    if (error) return { kind: 'error', message: `${hub.label}: ${error}` }
    if (board.data === undefined || !agents.loaded) loading = true
  }
  return loading ? { kind: 'loading' } : { kind: 'ready' }
}

/**
 * Whether the row offers Acknowledge: its stopped main agent still needs the user
 * (`canAcknowledge`), or it is unread (acknowledging reads it too).
 */
export function offersAcknowledge(row: AgentRow): boolean {
  return row.unread || canAcknowledge(row.task, row.mainState)
}
