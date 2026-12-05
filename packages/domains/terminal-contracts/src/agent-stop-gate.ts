/**
 * The report-before-you-stop gate: every agent turn in a SlayZone task ends with a
 * `slay report`. When an agent tries to end a turn without one, its Stop hook answers
 * with a block decision once, telling it to report.
 *
 * The SERVER decides (local: the sidecar's `/api/agent-hook` route; remote: the hub,
 * asked by the computer's loopback relay over `agentHook.stopDecision`). The shared
 * `notify.sh` stays a dumb forwarder: it echoes the endpoint's body to the agent only
 * when the response carries {@link AGENT_HOOK_OUTPUT_CONTENT_TYPE}, so an older
 * endpoint's `{"ok":true}` never reaches an agent (Codex refuses unknown fields).
 *
 * This module holds the parts both sides share: which Stops are gated, the turn clock
 * (when a session's current turn began), and the block itself.
 */
import type { HookAgentId, ResolvedAgentHook } from './agent-hook'

/**
 * Content type of an agent-hook response that IS hook output for the agent (Claude
 * Code / Codex hook JSON). Anything else the endpoint answers is not forwarded.
 */
export const AGENT_HOOK_OUTPUT_CONTENT_TYPE = 'application/vnd.slayzone.hook-output+json'

/**
 * Agents whose Stop hook takes `{"decision":"block","reason":…}` and continues the
 * turn with `reason` as its instruction, and whose Stop payload says
 * `stop_hook_active` (so a continued turn is never blocked again). Gemini's AfterAgent,
 * Antigravity's and OpenCode's hooks have no such contract.
 */
const GATED_AGENTS: ReadonlySet<HookAgentId> = new Set<HookAgentId>(['claude-code', 'codex'])

/** What the agent is told when it stops without reporting. */
export const STOP_REPORT_REASON =
  'Before you end this turn, report it: `slay report done|note|waiting|blocked "<one line>"`, ' +
  'or `slay report ask "<question>"` if you need the user. Load the slay skill first.'

export interface AgentStopBlock {
  decision: 'block'
  reason: string
}

export function stopReportBlock(): AgentStopBlock {
  return { decision: 'block', reason: STOP_REPORT_REASON }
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

export interface AgentTurnClock {
  /** Feed every hook: a `UserPromptSubmit` starts the session's turn, `SessionEnd` forgets it. */
  observe(hook: Pick<ResolvedAgentHook, 'hookEvent' | 'taskId' | 'sessionId'>): void
  /** How long ago the session's current turn began, or null when it was never seen. */
  ageMs(hook: Pick<ResolvedAgentHook, 'taskId' | 'sessionId'>): number | null
}

/**
 * When each session's current turn began, on this process's clock. Kept where the hooks
 * arrive (the sidecar route, the computer's loopback relay); the computer sends the
 * turn's AGE to the hub, never a time, so clock skew cannot matter. In memory only: a
 * restart forgets the turns in flight, and an unknown turn is never blocked.
 */
export function createAgentTurnClock(
  opts: { max?: number; now?: () => number } = {}
): AgentTurnClock {
  const max = opts.max ?? 2_000
  const now = opts.now ?? Date.now
  const started = new Map<string, number>()
  const keyOf = (h: { taskId?: string; sessionId?: string }): string | null =>
    h.taskId && h.sessionId ? `${h.taskId}\u0000${h.sessionId}` : null
  return {
    observe(hook) {
      const key = keyOf(hook)
      if (!key) return
      if (hook.hookEvent === 'UserPromptSubmit') {
        started.delete(key)
        started.set(key, now())
        while (started.size > max) started.delete(started.keys().next().value!)
      } else if (hook.hookEvent === 'SessionEnd') {
        started.delete(key)
      }
    },
    ageMs(hook) {
      const key = keyOf(hook)
      const at = key ? started.get(key) : undefined
      return at === undefined ? null : Math.max(0, now() - at)
    }
  }
}
