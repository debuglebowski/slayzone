import type { ProviderUsage } from './types'

/** The `ProviderUsage.provider` whose account limits an agent runs under. */
const USAGE_PROVIDER: Readonly<Record<string, string>> = {
  'claude-code': 'claude',
  'claude-chat': 'claude',
  codex: 'codex',
  'codex-chat': 'codex',
  antigravity: 'antigravity',
  'antigravity-chat': 'antigravity'
}

/** Built-in agents share their provider's limits; any other agent reports under its own id. */
export function usageProviderOfAgent(agentId: string): string {
  return Object.hasOwn(USAGE_PROVIDER, agentId) ? USAGE_PROVIDER[agentId] : agentId
}

export interface AgentLimit {
  /** Percent (0-100) used of the agent's fullest limit. */
  used: number
  /** When that limit resets (epoch ms), or null when unknown. */
  resetsAt: number | null
  /** That limit's name, e.g. "5h". */
  label: string
}

/**
 * How close `agentId` is to a usage limit: its fullest account-wide window. A window
 * whose reset time has passed counts as empty (the usage may be a few minutes old), and
 * limits of a single model do not count: they leave the agent's other models usable.
 * Null: no usage known.
 */
export function agentLimit(
  agentId: string,
  usage: readonly ProviderUsage[],
  now: number = Date.now()
): AgentLimit | null {
  const provider = usageProviderOfAgent(agentId)
  let fullest: AgentLimit | null = null
  for (const w of usage.find((u) => u.provider === provider)?.windows ?? []) {
    if (w.modelOnly || !Number.isFinite(w.utilization)) continue
    const at = Date.parse(w.resetsAt)
    const resetsAt = Number.isNaN(at) ? null : at
    const over = resetsAt !== null && resetsAt <= now
    const used = over ? 0 : Math.min(100, Math.max(0, w.utilization))
    if (!fullest || used > fullest.used) fullest = { used, resetsAt, label: w.label }
  }
  return fullest
}

/** {@link agentLimit} of each agent that has known usage, by agent id. */
export function agentLimits(
  agentIds: readonly string[],
  usage: readonly ProviderUsage[],
  now: number = Date.now()
): Record<string, AgentLimit> {
  return Object.fromEntries(
    agentIds.flatMap((id) => {
      const limit = agentLimit(id, usage, now)
      return limit ? [[id, limit] as const] : []
    })
  )
}
