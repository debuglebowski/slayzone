/**
 * The default agent setting (`default_agent_id`): which agent a new task runs when
 * nothing else names one (task create, its imports, subtasks, Slack runs).
 *
 * The value is either one agent id (`codex`) or `random:<id>,<id>,…`: each new task
 * gets one agent of that pool, picked with equal odds when the task is created and
 * stored on it like a chosen one, so it never changes later. One key, so a project's
 * override and the hub's lock cover the pool too.
 *
 * Lean leaf (no imports): read by the server's task create paths and by every client
 * that shows or edits the setting.
 */

export const DEFAULT_AGENT_KEY = 'default_agent_id'
/** The agent when the setting is unset (or unreadable). */
export const FALLBACK_AGENT_ID = 'claude-code'
const RANDOM_PREFIX = 'random:'
const AGENT_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/

export type DefaultAgentSetting =
  | { kind: 'agent'; agentId: string }
  | { kind: 'random'; pool: string[] }

function isRandomValue(value: string): boolean {
  return value === 'random' || value.startsWith(RANDOM_PREFIX)
}

function poolOf(value: string): string[] {
  const ids = value
    .slice(value.startsWith(RANDOM_PREFIX) ? RANDOM_PREFIX.length : value.length)
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id !== '')
  return [...new Set(ids)]
}

/** The setting's meaning. Unset → {@link FALLBACK_AGENT_ID}. */
export function parseDefaultAgent(value: string | null | undefined): DefaultAgentSetting {
  const v = value?.trim() ?? ''
  if (v === '') return { kind: 'agent', agentId: FALLBACK_AGENT_ID }
  if (isRandomValue(v)) return { kind: 'random', pool: poolOf(v) }
  return { kind: 'agent', agentId: v }
}

/** The stored value of a setting. */
export function formatDefaultAgent(setting: DefaultAgentSetting): string {
  return setting.kind === 'agent' ? setting.agentId : RANDOM_PREFIX + setting.pool.join(',')
}

/** Why `value` cannot be stored as the default agent, or null when it can. */
export function defaultAgentValueError(value: string): string | null {
  const v = value.trim()
  if (v === '') return 'The default agent cannot be empty'
  const ids = isRandomValue(v) ? poolOf(v) : [v]
  if (isRandomValue(v) && ids.length === 0) {
    return 'Random needs at least one agent in its pool'
  }
  const bad = ids.find((id) => !AGENT_ID.test(id))
  return bad === undefined ? null : `"${bad}" is not an agent id`
}

/**
 * The agent a new task gets. A pool picks with equal odds among its agents that are
 * enabled (`enabledAgentIds`); none of them enabled → among the whole pool, so the
 * user's choice still holds. An empty pool (never stored: refused on write) →
 * {@link FALLBACK_AGENT_ID}.
 */
export function pickDefaultAgent(
  setting: DefaultAgentSetting,
  enabledAgentIds: readonly string[],
  random: () => number = Math.random
): string {
  if (setting.kind === 'agent') return setting.agentId
  const enabled = new Set(enabledAgentIds)
  const usable = setting.pool.filter((id) => enabled.has(id))
  const from = usable.length > 0 ? usable : setting.pool
  if (from.length === 0) return FALLBACK_AGENT_ID
  return from[Math.min(Math.floor(random() * from.length), from.length - 1)]
}

/**
 * One agent id for readers that need exactly one and create no task (the global
 * agent panel's starting mode, the usage view's provider, the skills sync): the
 * agent, or the first of the pool.
 */
export function primaryDefaultAgentId(value: string | null | undefined): string {
  const setting = parseDefaultAgent(value)
  if (setting.kind === 'agent') return setting.agentId
  return setting.pool[0] ?? FALLBACK_AGENT_ID
}

/** Every agent the setting may give a new task. */
export function defaultAgentCandidates(value: string | null | undefined): string[] {
  const setting = parseDefaultAgent(value)
  if (setting.kind === 'agent') return [setting.agentId]
  return setting.pool.length > 0 ? setting.pool : [FALLBACK_AGENT_ID]
}
