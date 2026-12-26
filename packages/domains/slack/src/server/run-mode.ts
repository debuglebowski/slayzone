/**
 * The permission mode a chat agent started from Slack runs in. Nobody watches it, and
 * its prompt holds the Slack thread, which anyone in the channel can write: so never
 * bypass, and nothing that stops at every command either.
 *
 * - Claude & Antigravity: always `auto` (auto mode reviews each action and refuses
 *   risky ones), whatever the user's or template's starting mode.
 * - Codex has no such mode: its starting mode, but `full-access` drops to
 *   `auto-accept-edits`.
 *
 * `agentId` is the chat terminal mode (`claude-chat`, `codex-chat`, `antigravity-chat`, …);
 * `start` is the mode the chat would otherwise start in (its template's, else the default setting).
 */
export function slackRunChatMode(agentId: string, start: string): string {
  if (agentId === 'codex-chat') return start === 'full-access' ? 'auto-accept-edits' : start
  return 'auto'
}
