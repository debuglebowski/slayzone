import {
  CCS_CHAT_AGENT_PREFIX,
  CCS_TERMINAL_AGENT_PREFIX,
  ccsChatAgentId,
  ccsProfileOfChatMode,
  ccsProfileOfTerminalAgent,
  ccsTerminalAgentId
} from '@slayzone/terminal-contracts'

/** Storage identity survives changes to UI handoff capabilities. A CCS profile's
 *  terminal agent (`ccs-<p>`) stores as that profile's chat (`ccschat-<p>`). */
export function chatStorageMode(mode: string): string {
  if (mode === 'claude-code') return 'claude-chat'
  if (mode === 'codex') return 'codex-chat'
  if (mode === 'antigravity') return 'antigravity-chat'
  const profile = ccsProfileOfTerminalAgent(mode)
  return profile != null ? ccsChatAgentId(profile) : mode
}

/**
 * {@link chatStorageMode} in SQL, of `column`. The CCS case checks the whole
 * profile-name rule (`CCS_PROFILE_NAME`), as `ccsProfileOfTerminalAgent` does.
 */
export function chatStorageModeSql(column: string): string {
  const ccs = `(${column} GLOB '${CCS_TERMINAL_AGENT_PREFIX}[a-zA-Z]*' AND substr(${column}, ${CCS_TERMINAL_AGENT_PREFIX.length + 1}) NOT GLOB '*[^a-zA-Z0-9_-]*')`
  return `(CASE WHEN ${column} = 'claude-code' THEN 'claude-chat' WHEN ${column} = 'codex' THEN 'codex-chat' WHEN ${column} = 'antigravity' THEN 'antigravity-chat' WHEN ${ccs} THEN '${CCS_CHAT_AGENT_PREFIX}' || substr(${column}, ${CCS_TERMINAL_AGENT_PREFIX.length + 1}) ELSE ${column} END)`
}

export function terminalStorageAgentId(mode: string): string {
  if (mode === 'claude-chat') return 'claude-code'
  if (mode === 'codex-chat') return 'codex'
  if (mode === 'antigravity-chat') return 'antigravity'
  const profile = ccsProfileOfChatMode(mode)
  return profile != null ? ccsTerminalAgentId(profile) : mode
}

/** Storage-only owners (`artifact-store:`, `task-content:`) hold task-wide
 * storage — artifacts, legacy prompt history — never a provider session, and
 * have no terminal tab to reopen. */
export function isStorageOnlyChatOwner(owner: { taskId: string; tabId: string }): boolean {
  return owner.tabId.startsWith('artifact-store:') || owner.tabId === `task-content:${owner.taskId}`
}
