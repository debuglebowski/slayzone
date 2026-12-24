/**
 * The default agent setting (`default_agent_id`): which agent a new task runs when
 * nothing else names one (task create, its imports, subtasks, Slack runs).
 *
 * The value is either one agent id (`codex`) or `random:<id>,<id>,…`: each new task
 * gets one agent of that pool, picked when the task is created and stored on it like a
 * chosen one, so it never changes later. One key, so a project's override and the hub's
 * lock cover the pool too.
 *
 * How the pool picks follows the ids, written only where it differs from
 * {@link RANDOM_DEFAULTS}: `random:codex,claude-chat;odds=equal;skip=off`.
 * - `odds`: `limits` = an agent with more of its usage limit left is picked more often;
 *   `equal` = same odds for all.
 * - `skip`: an agent that has used this percent of a limit is not picked (`off` = never
 *   skipped).
 *
 * Lean leaf (no imports): read by the server's task create paths and by every client
 * that shows or edits the setting.
 */

export const DEFAULT_AGENT_KEY = 'default_agent_id'
/** The agent when the setting is unset (or unreadable). */
export const FALLBACK_AGENT_ID = 'claude-code'
const RANDOM_PREFIX = 'random:'
const AGENT_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/

export type RandomOdds = 'limits' | 'equal'

export interface RandomRules {
  odds: RandomOdds
  /** Percent of a usage limit (1-100) from which an agent is not picked; null: never skipped. */
  skipAt: number | null
}

export const RANDOM_DEFAULTS: Readonly<RandomRules> = { odds: 'limits', skipAt: 95 }

export type DefaultAgentSetting =
  | { kind: 'agent'; agentId: string }
  | ({ kind: 'random'; pool: string[] } & RandomRules)

/** How much of its usage limits an agent has used, from its fullest one. */
export interface AgentLimitUse {
  /** Percent, 0-100. */
  used: number
  /** When that limit resets (epoch ms), or null when unknown. */
  resetsAt: number | null
}

/** By agent id. An agent without an entry has no known usage. */
export type AgentLimits = Readonly<Record<string, AgentLimitUse | undefined>>

function isRandomValue(value: string): boolean {
  return value === 'random' || value.startsWith(RANDOM_PREFIX)
}

/** The parts of a random value: the pool's ids, then its `name=value` rules. */
function partsOf(value: string): { pool: string[]; rules: string[] } {
  const [ids, ...rules] = value
    .slice(value.startsWith(RANDOM_PREFIX) ? RANDOM_PREFIX.length : value.length)
    .split(';')
    .map((part) => part.trim())
  const pool = ids
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id !== '')
  return { pool: [...new Set(pool)], rules: rules.filter((rule) => rule !== '') }
}

/** One rule read into `rules`; false when it is not one. */
function readRule(rule: string, rules: RandomRules): boolean {
  if (rule === 'odds=limits' || rule === 'odds=equal') {
    rules.odds = rule === 'odds=equal' ? 'equal' : 'limits'
    return true
  }
  if (rule === 'skip=off') {
    rules.skipAt = null
    return true
  }
  const percent = /^skip=(\d{1,3})$/.exec(rule)
  if (!percent || !isSkipPercent(Number(percent[1]))) return false
  rules.skipAt = Number(percent[1])
  return true
}

/** Whether `n` can be {@link RandomRules.skipAt}. */
export function isSkipPercent(n: number): boolean {
  return Number.isInteger(n) && n >= 1 && n <= 100
}

/** The setting's meaning. Unset → {@link FALLBACK_AGENT_ID}. */
export function parseDefaultAgent(value: string | null | undefined): DefaultAgentSetting {
  const v = value?.trim() ?? ''
  if (v === '') return { kind: 'agent', agentId: FALLBACK_AGENT_ID }
  if (isRandomValue(v)) {
    const { pool, rules: written } = partsOf(v)
    const rules: RandomRules = { ...RANDOM_DEFAULTS }
    for (const rule of written) readRule(rule, rules)
    return { kind: 'random', pool, ...rules }
  }
  return { kind: 'agent', agentId: v }
}

/** The stored value of a setting. */
export function formatDefaultAgent(setting: DefaultAgentSetting): string {
  if (setting.kind === 'agent') return setting.agentId
  const { pool, odds, skipAt } = setting
  return [
    RANDOM_PREFIX + pool.join(','),
    ...(odds === RANDOM_DEFAULTS.odds ? [] : [`odds=${odds}`]),
    ...(skipAt === RANDOM_DEFAULTS.skipAt ? [] : [`skip=${skipAt ?? 'off'}`])
  ].join(';')
}

/** Why `value` cannot be stored as the default agent, or null when it can. */
export function defaultAgentValueError(value: string): string | null {
  const v = value.trim()
  if (v === '') return 'The default agent cannot be empty'
  const random = isRandomValue(v) ? partsOf(v) : null
  const ids = random?.pool ?? [v]
  if (ids.length === 0) return 'Random needs at least one agent in its pool'
  const badRule = random?.rules.find((rule) => !readRule(rule, { ...RANDOM_DEFAULTS }))
  if (badRule !== undefined) {
    return `"${badRule}" is not a random rule (odds=limits|equal, skip=1-100|off)`
  }
  const bad = ids.find((id) => !AGENT_ID.test(id))
  return bad === undefined ? null : `"${bad}" is not an agent id`
}

/**
 * Each pool agent's chance (0-1, together 1) of being the next pick.
 *
 * Disabled agents have none, unless the whole pool is disabled: then the user's choice
 * still holds. Of the rest, `skipAt` drops the ones at their limit and `odds` weighs
 * what is left by the limit left. An agent with no known usage is never skipped and
 * weighs as much as the average known one. All at their limit → the one with most left,
 * and of equals the one that resets first.
 */
export function randomOdds(
  setting: DefaultAgentSetting & { kind: 'random' },
  enabledAgentIds: readonly string[],
  limits: AgentLimits = {}
): Map<string, number> {
  const enabled = new Set(enabledAgentIds)
  const usable = setting.pool.filter((id) => enabled.has(id))
  const from = usable.length > 0 ? usable : setting.pool
  const { skipAt } = setting
  const open = from.filter((id) => skipAt === null || (limits[id]?.used ?? 0) < skipAt)

  if (open.length === 0) {
    // Every one is at its limit, so every one has known usage.
    const [best] = [...from].sort((a, b) => {
      const [x, y] = [limits[a], limits[b]]
      const byUse = (x?.used ?? 0) - (y?.used ?? 0)
      return byUse !== 0 ? byUse : (x?.resetsAt ?? Infinity) < (y?.resetsAt ?? Infinity) ? -1 : 1
    })
    return new Map(setting.pool.map((id) => [id, id === best ? 1 : 0]))
  }

  const left = open.flatMap((id) => {
    const use = limits[id]
    return use ? [Math.max(0, 100 - use.used)] : []
  })
  const average = left.length > 0 ? left.reduce((a, b) => a + b, 0) / left.length : 1
  const weightOf = (id: string): number => {
    const use = limits[id]
    return use ? Math.max(0, 100 - use.used) : average
  }
  const total = open.reduce((sum, id) => sum + weightOf(id), 0)
  const equal = setting.odds === 'equal' || total === 0
  return new Map(
    setting.pool.map((id) => [
      id,
      !open.includes(id) ? 0 : equal ? 1 / open.length : weightOf(id) / total
    ])
  )
}

/** Whether a pick from this setting looks at the agents' usage limits at all. */
export function readsAgentLimits(setting: DefaultAgentSetting): boolean {
  return (
    setting.kind === 'random' &&
    setting.pool.length > 1 &&
    (setting.odds === 'limits' || setting.skipAt !== null)
  )
}

/**
 * The agent a new task gets: the one named, or one of the pool by {@link randomOdds}.
 * An empty pool (never stored: refused on write) → {@link FALLBACK_AGENT_ID}.
 */
export function pickDefaultAgent(
  setting: DefaultAgentSetting,
  enabledAgentIds: readonly string[],
  limits: AgentLimits = {},
  random: () => number = Math.random
): string {
  if (setting.kind === 'agent') return setting.agentId
  const odds = [...randomOdds(setting, enabledAgentIds, limits)].filter(([, chance]) => chance > 0)
  let at = random()
  for (const [id, chance] of odds) {
    if (at < chance) return id
    at -= chance
  }
  // Rounding left a sliver past the last one.
  return odds.at(-1)?.[0] ?? FALLBACK_AGENT_ID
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
