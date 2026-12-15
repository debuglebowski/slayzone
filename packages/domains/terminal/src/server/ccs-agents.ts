/**
 * CCS ("Claude Code Switch", the `ccs` CLI) account profiles as agents: per
 * profile a terminal agent (`ccs-<profile>`, Claude Code in a terminal) and a chat
 * agent (`ccschat-<profile>`, Claude chat), both launched as `ccs <profile> …`.
 *
 * CCS does the launch — it sets the profile's `CLAUDE_CONFIG_DIR`, keychain item
 * and login — so SlayZone stores only the profile NAME. The names come from
 * `ccs auth list --json`, CCS's only JSON listing; other profile kinds (API keys,
 * CLIProxy) have no stable machine-readable list and are not synced. The computer
 * running a CCS chat also reads the profile's `instance_path` from that listing,
 * to find the chat's transcripts (`ccs-instances.ts`); it is never stored. No
 * token, key or settings file is read.
 *
 * The terminal agents are `type: 'claude-code'`, so hooks, status, resume and every
 * agent picker treat them as Claude Code (`modeAgentId`). The chat agents run as
 * the built-in `claude-chat` (`chatBaseMode`).
 *
 * @module terminal/server/ccs-agents
 */

import { CCS_PROFILE_NAME, ccsChatAgentId, ccsTerminalAgentId } from '@slayzone/terminal-contracts'

/** Run on the computer, by argv (no shell). */
export const CCS_AUTH_LIST_ARGV = { file: 'ccs', args: ['auth', 'list', '--json'] } as const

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
    if (typeof name === 'string' && CCS_PROFILE_NAME.test(name) && !names.includes(name))
      names.push(name)
  }
  return names
}

export interface CcsAgentTemplate {
  id: string
  profile: string
  /** Which built-in agent's default flags a new row starts with. */
  flagsFrom: 'claude-code' | 'claude-chat'
  label: string
  type: 'claude-code'
  initialCommand: string | null
  resumeCommand: string | null
  headlessCommand: string
}

/**
 * The agent rows a profile becomes: a terminal agent and a chat agent. The sync
 * rewrites these fields each run.
 */
export function ccsAgentTemplates(profile: string): CcsAgentTemplate[] {
  // `--print`, never `-p`: ccs takes `-p`/`--prompt` as a request for its own
  // delegation (and fails for profiles it cannot delegate to) instead of
  // passing it to claude.
  const headlessCommand = `ccs ${profile} --print {prompt} {flags}`
  return [
    {
      id: ccsTerminalAgentId(profile),
      profile,
      flagsFrom: 'claude-code',
      label: `Claude · ${profile} (CCS)`,
      type: 'claude-code',
      // CCS hands every arg it does not own to `claude`, so slay's own session ids
      // work as for the built-in Claude agent.
      initialCommand: `ccs ${profile} --session-id {id} {flags}`,
      resumeCommand: `ccs ${profile} --resume {id} {flags}`,
      headlessCommand
    },
    {
      // Claude chat through `ccs <profile>` (the chat backend builds the spawn;
      // a chat agent has no terminal commands), like the built-in `claude-chat`.
      id: ccsChatAgentId(profile),
      profile,
      flagsFrom: 'claude-chat',
      label: `Claude Chat · ${profile} (CCS)`,
      type: 'claude-code',
      initialCommand: null,
      resumeCommand: null,
      headlessCommand
    }
  ]
}

export interface CcsSyncedRow {
  id: string
  enabled: boolean
}

export interface CcsSyncPlan {
  /** Agents to create. */
  add: CcsAgentTemplate[]
  /** Agents that get the current templates (and are re-enabled if the sync had
   *  disabled them). Includes the added ones. */
  refresh: CcsAgentTemplate[]
  /** Ids of agents whose profile is gone: disabled, marked missing. */
  disable: string[]
}

/**
 * What a sync changes, given the profiles CCS lists and the agents earlier syncs
 * made. A gone profile's agents are disabled, never deleted (tasks keep their
 * ids); an agent the user disabled stays disabled either way.
 */
export function planCcsSync(profiles: string[], rows: CcsSyncedRow[]): CcsSyncPlan {
  const existing = new Set(rows.map((r) => r.id))
  const wanted = profiles.flatMap(ccsAgentTemplates)
  const wantedIds = new Set(wanted.map((t) => t.id))
  return {
    add: wanted.filter((t) => !existing.has(t.id)),
    refresh: wanted,
    disable: rows.filter((r) => !wantedIds.has(r.id) && r.enabled).map((r) => r.id)
  }
}
