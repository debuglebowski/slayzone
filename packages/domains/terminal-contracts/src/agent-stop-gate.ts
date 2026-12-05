/**
 * Report enforcement: agents in a SlayZone task report their progress with
 * `slay report`. Optional, OFF by default ({@link AGENT_REPORT_ENFORCEMENT_SETTING},
 * a hub setting a project may override). When on:
 *
 * - The report-before-you-stop gate: when an agent tries to end a turn without a
 *   turn-closing report, its Stop hook answers with a block decision once, telling it
 *   to report.
 * - The mid-turn nudge: when a turn has gone {@link REPORT_NUDGE_INTERVAL_MS} with no
 *   report of any kind, the agent's next PostToolUse hook answers with a non-blocking
 *   reminder (hook `additionalContext`), at most once per interval per session.
 *
 * The SERVER decides, where the database is (local: the sidecar's `/api/agent-hook`
 * route; remote: the hub, asked by the computer's loopback relay over
 * `agentHook.stopDecision` / `agentHook.nudgeDecision`). The shared `notify.sh` stays
 * a dumb forwarder: it echoes the endpoint's body to the agent only when the response
 * carries {@link AGENT_HOOK_OUTPUT_CONTENT_TYPE}, so an older endpoint's
 * `{"ok":true}` never reaches an agent (Codex refuses unknown fields).
 *
 * This module holds the parts both sides share: the setting, which hooks are gated,
 * the turn clock (when a session's current turn began, when it may next be nudged),
 * and the hook outputs themselves.
 */
import type { HookAgentId, ResolvedAgentHook } from './agent-hook'

/**
 * Settings key (hub-scoped, project-overridable): `'1'` turns report enforcement on;
 * anything else, or unset, is off. Read for the task's project by the server that
 * decides (`readEffectiveSettingValue`).
 */
export const AGENT_REPORT_ENFORCEMENT_SETTING = 'agent_report_enforcement'

export const DEFAULT_AGENT_REPORT_ENFORCEMENT = false

export function parseAgentReportEnforcement(raw: string | null | undefined): boolean {
  return raw === '1' ? true : raw === '0' ? false : DEFAULT_AGENT_REPORT_ENFORCEMENT
}

/**
 * Content type of an agent-hook response that IS hook output for the agent (Claude
 * Code / Codex hook JSON). Anything else the endpoint answers is not forwarded.
 */
export const AGENT_HOOK_OUTPUT_CONTENT_TYPE = 'application/vnd.slayzone.hook-output+json'

/**
 * Agents whose Stop hook takes `{"decision":"block","reason":…}` and continues the
 * turn with `reason` as its instruction, whose Stop payload says `stop_hook_active`
 * (so a continued turn is never blocked again), and whose PostToolUse hook takes
 * `hookSpecificOutput.additionalContext`. Gemini's AfterAgent, Antigravity's and
 * OpenCode's hooks have no such contract.
 */
const GATED_AGENTS: ReadonlySet<HookAgentId> = new Set<HookAgentId>(['claude-code', 'codex'])

/** What the agent is told when it stops without reporting. */
export const STOP_REPORT_REASON =
  'Before you end this turn, report it: `slay report done|note|blocked "<one line>"`, ' +
  'or `slay report ask "<question>"` if you need the user. Load the slay skill first.'

export interface AgentStopBlock {
  decision: 'block'
  reason: string
}

export function stopReportBlock(): AgentStopBlock {
  return { decision: 'block', reason: STOP_REPORT_REASON }
}

/** How long a turn may go without a report before the agent is nudged, and between nudges. */
export const REPORT_NUDGE_INTERVAL_MS = 10 * 60_000

/** The mid-turn reminder. */
export const REPORT_NUDGE_TEXT =
  'You have not reported for 10+ minutes. Post your progress: ' +
  '`slay report note "<one line>"` (or `slay report todo` for steps).'

/** PostToolUse hook output (Claude Code and Codex share the shape) adding the reminder. */
export interface AgentReportNudge {
  hookSpecificOutput: { hookEventName: 'PostToolUse'; additionalContext: string }
}

export function reportNudgeOutput(): AgentReportNudge {
  return {
    hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: REPORT_NUDGE_TEXT }
  }
}

/**
 * Whether this hook is a Stop the gate may block: a gated agent, in a task (an agent
 * outside SlayZone has none), with a session to time the turn by, and not already
 * continuing because of a Stop hook (`stop_hook_active`) — that is what keeps the
 * block to once per turn and rules out loops.
 */
export function isGatedStop(hook: ResolvedAgentHook): boolean {
  if (hook.hookEvent !== 'Stop' || !GATED_AGENTS.has(hook.agentId)) return false
  if (!hook.taskId || !hook.sessionId) return false
  const raw = hook.raw
  if (raw && typeof raw === 'object' && (raw as { stop_hook_active?: unknown }).stop_hook_active)
    return false
  return true
}

/** Whether this hook is a PostToolUse the mid-turn nudge may answer: a gated agent in a task session. */
export function isGatedNudge(hook: ResolvedAgentHook): boolean {
  return (
    hook.hookEvent === 'PostToolUse' &&
    GATED_AGENTS.has(hook.agentId) &&
    !!hook.taskId &&
    !!hook.sessionId
  )
}

type ClockKey = Pick<ResolvedAgentHook, 'taskId' | 'sessionId'>

export interface AgentTurnClock {
  /** Feed every hook: a `UserPromptSubmit` starts the session's turn, `SessionEnd` forgets it. */
  observe(hook: Pick<ResolvedAgentHook, 'hookEvent' | 'taskId' | 'sessionId'>): void
  /** How long ago the session's current turn began, or null when it was never seen. */
  ageMs(hook: ClockKey): number | null
  /**
   * Whether the session's turn may be nudged now: the turn is known, has run
   * {@link REPORT_NUDGE_INTERVAL_MS}, and no deferral ({@link deferNudge}) is pending.
   * The server still decides (the setting, the latest report); this only keeps the
   * per-tool hot path from asking it.
   */
  nudgeDue(hook: ClockKey): boolean
  /** Do not ask about a nudge for this turn again for `ms` (after a nudge, or a "not yet"). */
  deferNudge(hook: ClockKey, ms: number): void
}

interface Turn {
  startedAt: number
  /** Not nudge-due before this. */
  nudgeAt: number
}

/**
 * When each session's current turn began, on this process's clock. Kept where the hooks
 * arrive (the sidecar route, the computer's loopback relay); the computer sends the
 * turn's AGE to the hub, never a time, so clock skew cannot matter. In memory only: a
 * restart forgets the turns in flight, and an unknown turn is never blocked or nudged.
 */
export function createAgentTurnClock(
  opts: { max?: number; now?: () => number } = {}
): AgentTurnClock {
  const max = opts.max ?? 2_000
  const now = opts.now ?? Date.now
  const turns = new Map<string, Turn>()
  const keyOf = (h: { taskId?: string; sessionId?: string }): string | null =>
    h.taskId && h.sessionId ? `${h.taskId}\u0000${h.sessionId}` : null
  const turnOf = (h: ClockKey): Turn | undefined => {
    const key = keyOf(h)
    return key ? turns.get(key) : undefined
  }
  return {
    observe(hook) {
      const key = keyOf(hook)
      if (!key) return
      if (hook.hookEvent === 'UserPromptSubmit') {
        const at = now()
        turns.delete(key)
        turns.set(key, { startedAt: at, nudgeAt: at + REPORT_NUDGE_INTERVAL_MS })
        while (turns.size > max) turns.delete(turns.keys().next().value!)
      } else if (hook.hookEvent === 'SessionEnd') {
        turns.delete(key)
      }
    },
    ageMs(hook) {
      const turn = turnOf(hook)
      return turn === undefined ? null : Math.max(0, now() - turn.startedAt)
    },
    nudgeDue(hook) {
      const turn = turnOf(hook)
      return turn !== undefined && now() >= turn.nudgeAt
    },
    deferNudge(hook, ms) {
      const turn = turnOf(hook)
      if (turn) turn.nudgeAt = Math.max(turn.nudgeAt, now() + Math.max(0, ms))
    }
  }
}
