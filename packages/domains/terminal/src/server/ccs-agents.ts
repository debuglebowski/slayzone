/**
 * CCS ("Claude Code Switch", the `ccs` CLI) account profiles as agents: one
 * Claude Code agent per profile, launched as `ccs <profile> …`.
 *
 * CCS does the launch — it sets the profile's `CLAUDE_CONFIG_DIR`, keychain item
 * and login — so SlayZone stores only the profile NAME. Nothing else CCS knows
 * (paths, tokens, settings files) is read into or kept by SlayZone. The names
 * come from `ccs auth list --json`, CCS's only JSON listing; other profile kinds
 * (API keys, CLIProxy) have no stable machine-readable list and are not synced.
 *
 * The agents are `type: 'claude-code'`, so hooks, status, resume and every agent
 * picker treat them as Claude Code (`modeAgentId`).
 *
 * @module terminal/server/ccs-agents
 */

/** Run on the computer, by argv (no shell). */
export const CCS_AUTH_LIST_ARGV = { file: 'ccs', args: ['auth', 'list', '--json'] } as const

/** CCS's own rule for an account profile name (`ACCOUNT_PROFILE_NAME_PATTERN`):
 *  also what keeps the name a single, unquoted word in the command templates. */
const PROFILE_NAME = /^[a-zA-Z][a-zA-Z0-9_-]*$/

/**
 * The account profile names in `ccs auth list --json` output. Only `name` is read.
 * Null = not that command's shape (another `ccs`, a changed format) — the caller
 * then changes nothing.
 */
export function parseCcsAuthList(stdout: string): string[] | null {
  const start = stdout.indexOf('{')
  if (start < 0) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout.slice(start))
  } catch {
    return null
  }
  const profiles = (parsed as { profiles?: unknown } | null)?.profiles
  if (!Array.isArray(profiles)) return null
  const names: string[] = []
  for (const p of profiles) {
    const name = (p as { name?: unknown } | null)?.name
    if (typeof name === 'string' && PROFILE_NAME.test(name) && !names.includes(name))
      names.push(name)
  }
  return names
}

export interface CcsAgentTemplate {
  id: string
  label: string
  type: 'claude-code'
  initialCommand: string
  resumeCommand: string
  headlessCommand: string
}

/** The agent row a profile becomes. The sync rewrites these fields each run. */
export function ccsAgentTemplate(profile: string): CcsAgentTemplate {
  return {
    id: `ccs-${profile}`,
    label: `Claude · ${profile} (CCS)`,
    type: 'claude-code',
    // CCS hands every arg it does not own to `claude`, so slay's own session ids
    // work as for the built-in Claude agent.
    initialCommand: `ccs ${profile} --session-id {id} {flags}`,
    resumeCommand: `ccs ${profile} --resume {id} {flags}`,
    // `--print`, never `-p`: ccs takes `-p`/`--prompt` as a request for its own
    // delegation (and fails for profiles it cannot delegate to) instead of
    // passing it to claude.
    headlessCommand: `ccs ${profile} --print {prompt} {flags}`
  }
}

export interface CcsSyncedRow {
  id: string
  sourceRef: string
  enabled: boolean
  sourceMissing: boolean
}

export interface CcsSyncPlan {
  /** Profiles without an agent yet. */
  add: string[]
  /** Profiles whose agent gets the current templates (and is re-enabled if the
   *  sync had disabled it). Includes the added ones. */
  refresh: string[]
  /** Agents whose profile is gone: disabled, marked missing. */
  disable: string[]
}

/**
 * What a sync changes, given the profiles CCS lists and the agents earlier syncs
 * made. A gone profile's agent is disabled, never deleted (tasks keep its id); an
 * agent the user disabled stays disabled either way.
 */
export function planCcsSync(profiles: string[], rows: CcsSyncedRow[]): CcsSyncPlan {
  const byRef = new Map(rows.map((r) => [r.sourceRef, r]))
  const listed = new Set(profiles)
  return {
    add: profiles.filter((p) => !byRef.has(p)),
    refresh: [...profiles],
    disable: rows.filter((r) => !listed.has(r.sourceRef) && r.enabled).map((r) => r.id)
  }
}
