import { getClaudeSettingsPath } from '../dirs'
import { updateFileAtomically } from '../fs-utils'
import { formatHookCommand } from './hook-paths'

const MARKER_KEY = '_slayzoneManaged'

/**
 * Claude Code hook event names we install on. Each maps to one entry in
 * `settings.hooks[event]`. The last four tell when the agent waits on the user and
 * when it stops waiting (the agent tree's blocked state, terminal agent-tree.ts): a
 * permission prompt, an MCP elicitation and its result, and a tool that failed (the
 * agent moved on). All exist in every Claude Code
 * this app supports (`MIN_TESTED_CLAUDE_CLI_VERSION`).
 */
export const CLAUDE_HOOK_EVENTS = [
  'SessionStart',
  'SessionEnd',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'Stop',
  'SubagentStop',
  'Notification',
  'PreCompact',
  'PermissionRequest',
  'PostToolUseFailure',
  'Elicitation',
  'ElicitationResult'
] as const

const TOOL_MATCHED_EVENTS = new Set<string>([
  'PreToolUse',
  'PostToolUse',
  'Notification',
  'PermissionRequest',
  'PostToolUseFailure'
])

interface ClaudeHookCommand {
  type: 'command'
  command: string
  [MARKER_KEY]?: boolean
}

interface ClaudeHookEntry {
  matcher?: string
  hooks: ClaudeHookCommand[]
}

type ClaudeSettings = {
  hooks?: Record<string, ClaudeHookEntry[]>
  [key: string]: unknown
}

export interface InstallClaudeHooksOpts {
  /** Absolute path to the notify script. Forwarded into the hook command. */
  scriptPath: string
  /** Override target settings.json path. Defaults to `getClaudeSettingsPath()`. */
  settingsPath?: string
  /** Override list of hook events. Defaults to `CLAUDE_HOOK_EVENTS`. */
  events?: readonly string[]
}

export interface InstallClaudeHooksResult {
  installed: boolean
  eventsAdded: string[]
  reason?: string
}

/**
 * Merge SlayZone hook entries into `~/.claude/settings.json` (atomic, idempotent).
 *
 * Behavior:
 * - Missing file → starts from `{}`, mkdir parent.
 * - Malformed JSON → aborts (does NOT overwrite user data). Returns `installed: false`.
 * - For each event in `events`: replaces any existing SlayZone-managed entry,
 *   preserves all other user-defined entries.
 * - SlayZone-managed entries are identified by either:
 *     a) inner hook command containing `notify.sh`, OR
 *     b) inner hook carries `_slayzoneManaged: true` marker.
 *   This handles users who hand-edit or relocate the script.
 * - The read, the merge and the write are ONE guarded cycle
 *   (`updateFileAtomically`). This file is shared with the user and with any other
 *   SlayZone process on the machine — a standalone computer installs the same hooks
 *   — so computing the merge from a snapshot and writing it back separately would
 *   silently drop whatever a peer committed in between. On contention the merge is
 *   re-run against the peer's result instead.
 */
export async function installClaudeHooks(
  opts: InstallClaudeHooksOpts
): Promise<InstallClaudeHooksResult> {
  const target = opts.settingsPath ?? getClaudeSettingsPath()
  const events = opts.events ?? CLAUDE_HOOK_EVENTS

  // Set by the merge below; a decline (`null`) leaves the refusal reason in place.
  let result: InstallClaudeHooksResult = { installed: false, eventsAdded: [], reason: 'unwritten' }

  await updateFileAtomically(target, (current) => {
    let settings: ClaudeSettings
    if (current === null) {
      settings = {}
    } else {
      let parsed: unknown
      try {
        parsed = JSON.parse(current.toString('utf8'))
      } catch {
        result = {
          installed: false,
          eventsAdded: [],
          reason: 'settings.json is not valid JSON — refusing to overwrite'
        }
        return null
      }
      if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        result = {
          installed: false,
          eventsAdded: [],
          reason: 'settings.json is not a JSON object'
        }
        return null
      }
      settings = parsed as ClaudeSettings
    }

    const hooks = (settings.hooks ??= {})
    const added: string[] = []

    for (const event of events) {
      const list = (hooks[event] ??= [])
      const filtered = list
        .map(stripManagedFromEntry)
        .filter((entry): entry is ClaudeHookEntry => entry !== null && entry.hooks.length > 0)
      const managedEntry = buildManagedEntry(event, opts.scriptPath)
      filtered.push(managedEntry)
      hooks[event] = filtered
      added.push(event)
    }

    result = { installed: true, eventsAdded: added }
    return JSON.stringify(settings, null, 2) + '\n'
  })

  return result
}

function buildManagedEntry(event: string, scriptPath: string): ClaudeHookEntry {
  const entry: ClaudeHookEntry = {
    hooks: [
      {
        type: 'command',
        command: formatHookCommand(scriptPath),
        [MARKER_KEY]: true
      }
    ]
  }
  if (TOOL_MATCHED_EVENTS.has(event)) entry.matcher = '*'
  return entry
}

/**
 * Returns the entry with any SlayZone-managed inner hooks removed.
 * Returns null if the entry's `hooks` array is missing or malformed.
 */
function stripManagedFromEntry(entry: unknown): ClaudeHookEntry | null {
  if (entry == null || typeof entry !== 'object') return null
  const e = entry as Partial<ClaudeHookEntry>
  if (!Array.isArray(e.hooks)) return null
  const innerHooks = e.hooks.filter((h) => !isManagedSlayzoneHook(h))
  return { ...e, hooks: innerHooks } as ClaudeHookEntry
}

/**
 * Predicate: does this inner-hook entry belong to SlayZone? Matches by marker
 * first (canonical), falls back to script path substring (handles legacy /
 * hand-edited installs).
 */
export function isManagedSlayzoneHook(hook: unknown): boolean {
  if (hook == null || typeof hook !== 'object') return false
  const h = hook as ClaudeHookCommand
  if (h[MARKER_KEY] === true) return true
  const cmd = typeof h.command === 'string' ? h.command : ''
  // Deliberately narrow: only a path under a `slayzone` dir. This settings file
  // is SHARED with other tools, and `<something>/hooks/notify.sh` is not a
  // SlayZone-specific shape — Superset registers
  // `"$SUPERSET_HOME_DIR/hooks/notify.sh"`, which a broader pattern matches and
  // this installer then DELETES as if it were ours. That is not hypothetical: a
  // wider regex shipped briefly and stripped a user's Superset hooks from every
  // event SlayZone installs. Recognising our own orphans is not worth being able
  // to destroy someone else's config, and the `_slayzoneManaged` marker above
  // already identifies everything we have ever written.
  return cmd.includes('.slayzone/hooks/notify.sh') || cmd.includes('/slayzone/hooks/notify.sh')
}
