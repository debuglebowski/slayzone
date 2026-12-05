import { hasTurnClosingReportSince } from '@slayzone/task/server'
import {
  isGatedStop,
  stopReportBlock,
  type AgentStopBlock,
  type ResolvedAgentHook
} from '@slayzone/terminal-contracts'
import { unadoptedWarmAgent } from '@slayzone/terminal/hub'
import { getAuthGate } from '@slayzone/trpc-server'
import type { RestApiDeps } from './types'
import { hookReporterMayTouch, type HookReporter } from './agent-hook-owner'

/**
 * The server half of the report-before-you-stop gate (terminal-contracts
 * agent-stop-gate.ts): the block decision for an agent's Stop, or null to let it stop.
 *
 * Blocks only a gated Stop ({@link isGatedStop}: claude/codex in a task, not already
 * continuing because of a Stop hook) whose turn is known (`turnAgeMs`: how long ago
 * the session's latest UserPromptSubmit was seen — null when it never was, e.g. after a
 * restart) and whose task has no agent-authored turn-closing report since the turn
 * began. A warm agent's hooks belong to the pool, not a task; an unknown task, a hub
 * with login whose reporter may not touch the task, or any failure: no block. The
 * gate never stands between an agent and its stop because of SlayZone's own trouble.
 *
 * Callers: the local `/api/agent-hook` route (its own turn clock) and the hub's
 * `agentHook.stopDecision` handler (the relaying computer's turn clock — an age, so
 * clock skew cannot matter).
 */
export async function decideAgentStop(
  hook: ResolvedAgentHook,
  deps: Pick<RestApiDeps, 'db'>,
  turnAgeMs: number | null,
  opts: { reporter?: HookReporter; warmId?: string; now?: number } = {}
): Promise<AgentStopBlock | null> {
  if (!isGatedStop(hook) || turnAgeMs === null || !Number.isFinite(turnAgeMs)) return null
  const taskId = hook.taskId!
  if (opts.warmId) return null
  try {
    if (unadoptedWarmAgent(taskId)) return null
    if (
      getAuthGate() &&
      !(await hookReporterMayTouch(deps.db, opts.reporter, { taskId }, hook.hookEvent))
    )
      return null
    const task = await deps.db.get<{ id: string }>('SELECT id FROM tasks WHERE id = ?', [taskId])
    if (!task) return null
    const since = new Date((opts.now ?? Date.now()) - Math.max(0, turnAgeMs)).toISOString()
    return (await hasTurnClosingReportSince(deps.db, taskId, since)) ? null : stopReportBlock()
  } catch {
    return null
  }
}
