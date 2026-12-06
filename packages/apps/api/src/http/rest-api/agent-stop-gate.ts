import { readEffectiveSettingValue } from '@slayzone/settings-core/server'
import { hasTurnClosingReportSince, latestAgentReportAt } from '@slayzone/task/server'
import {
  AGENT_REPORT_ENFORCEMENT_SETTING,
  isGatedNudge,
  isGatedStop,
  parseAgentReportEnforcement,
  REPORT_NUDGE_INTERVAL_MS,
  reportNudgeOutput,
  stopReportBlock,
  type AgentReportNudge,
  type AgentStopBlock,
  type ResolvedAgentHook
} from '@slayzone/terminal-contracts'
import { unadoptedWarmAgent } from '@slayzone/terminal/hub'
import { getAuthGate } from '@slayzone/trpc-server'
import type { RestApiDeps } from './types'
import { hookReporterMayTouch, type HookReporter } from './agent-hook-owner'

/**
 * The server half of report enforcement (terminal-contracts agent-stop-gate.ts): the
 * Stop gate's block and the mid-turn nudge, decided where the database is.
 *
 * Callers: the local `/api/agent-hook` route (its own turn clock) and the hub's
 * `agentHook.stopDecision` / `agentHook.nudgeDecision` handlers (the relaying
 * computer's turn clock — an age, so clock skew cannot matter).
 */

interface DecideOpts {
  reporter?: HookReporter
  warmId?: string
  now?: number
}

/**
 * The task this gated hook may be answered for, when report enforcement is on for
 * its project; null otherwise. A warm agent's hooks belong to the pool, not a task;
 * an unknown task, a hub with login whose reporter may not touch the task, or the
 * setting off (the default): null. Throws on a database failure (callers: no output).
 */
async function enforcedTask(
  hook: ResolvedAgentHook,
  deps: Pick<RestApiDeps, 'db'>,
  opts: DecideOpts
): Promise<string | null> {
  const taskId = hook.taskId
  if (!taskId || opts.warmId || unadoptedWarmAgent(taskId)) return null
  if (
    getAuthGate() &&
    !(await hookReporterMayTouch(deps.db, opts.reporter, { taskId }, hook.hookEvent))
  )
    return null
  const task = await deps.db.get<{ id: string; project_id: string | null }>(
    'SELECT id, project_id FROM tasks WHERE id = ?',
    [taskId]
  )
  if (!task) return null
  const on = parseAgentReportEnforcement(
    await readEffectiveSettingValue(deps.db, AGENT_REPORT_ENFORCEMENT_SETTING, task.project_id)
  )
  return on ? task.id : null
}

/**
 * The report-before-you-stop gate: the block decision for an agent's Stop, or null to
 * let it stop.
 *
 * Blocks only a gated Stop ({@link isGatedStop}: claude/codex in a task, not already
 * continuing because of a Stop hook) whose turn is known (`turnAgeMs`: how long ago
 * the session's latest UserPromptSubmit was seen — null when it never was, e.g. after a
 * restart), in a task with report enforcement on, that has no agent-authored
 * turn-closing report since the turn began. Any failure: no block. The gate never
 * stands between an agent and its stop because of SlayZone's own trouble.
 */
export async function decideAgentStop(
  hook: ResolvedAgentHook,
  deps: Pick<RestApiDeps, 'db'>,
  turnAgeMs: number | null,
  opts: DecideOpts = {}
): Promise<AgentStopBlock | null> {
  if (!isGatedStop(hook) || turnAgeMs === null || !Number.isFinite(turnAgeMs)) return null
  try {
    const taskId = await enforcedTask(hook, deps, opts)
    if (!taskId) return null
    const since = new Date((opts.now ?? Date.now()) - Math.max(0, turnAgeMs)).toISOString()
    return (await hasTurnClosingReportSince(deps.db, taskId, since)) ? null : stopReportBlock()
  } catch {
    return null
  }
}

export interface AgentNudgeDecision {
  /** The PostToolUse hook output to hand the agent, or null. */
  output: AgentReportNudge | null
  /** When the turn clock may ask about this session again. */
  recheckInMs: number
}

/**
 * The mid-turn nudge: a reminder for a gated agent ({@link isGatedNudge}) whose turn
 * has run {@link REPORT_NUDGE_INTERVAL_MS} (`turnAgeMs`, null when unknown: never)
 * with no agent-authored report of any type in the last interval, in a task with
 * report enforcement on. `recheckInMs` tells the turn clock when the answer could
 * change, so the per-tool hot path asks at most once per window: after a nudge or a
 * "no" for any reason, a full interval; after a recent report, the rest of the
 * interval since it.
 */
export async function decideAgentNudge(
  hook: ResolvedAgentHook,
  deps: Pick<RestApiDeps, 'db'>,
  turnAgeMs: number | null,
  opts: DecideOpts = {}
): Promise<AgentNudgeDecision> {
  const interval = REPORT_NUDGE_INTERVAL_MS
  const none = (recheckInMs = interval): AgentNudgeDecision => ({ output: null, recheckInMs })
  if (!isGatedNudge(hook) || turnAgeMs === null || !Number.isFinite(turnAgeMs)) return none()
  if (turnAgeMs < interval) return none(interval - Math.max(0, turnAgeMs))
  try {
    const taskId = await enforcedTask(hook, deps, opts)
    if (!taskId) return none()
    const latest = await latestAgentReportAt(deps.db, taskId)
    const quietMs = latest ? (opts.now ?? Date.now()) - Date.parse(latest) : Infinity
    if (quietMs < interval) return none(interval - Math.max(0, quietMs))
    return { output: reportNudgeOutput(), recheckInMs: interval }
  } catch {
    return none()
  }
}
