/**
 * Provider-aware chat-mode catalog. `claude-chat` and `codex-chat` expose
 * different permission/runtime vocabularies — this keys the ordered mode
 * lists, defaults, and validity by terminal mode so the mode picker + the IPC
 * handlers resolve the right set per provider.
 *
 * Claude modes mirror `chat-mode.ts` (`claude --permission-mode`). Codex modes
 * map onto `codex app-server`'s approval-policy / sandbox vocabulary — see
 * `agents/codex/codex-chat-session.ts` `mapRuntimePolicy`.
 *
 * @module shared/chat-mode-catalog
 */

import { rawPermissionModeToChatMode } from './chat-mode'
import { chatBaseMode } from './types'

/** Claude permission modes, dropdown order. */
const CLAUDE_MODES: string[] = ['plan', 'ask', 'auto-accept', 'auto', 'bypass']

/** Codex runtime modes, dropdown order (safest → most permissive). */
const CODEX_MODES: string[] = ['approval-required', 'auto-accept-edits', 'full-access']

/** Antigravity ACP modes, dropdown order (safest → most permissive). */
const ANTIGRAVITY_MODES: string[] = ['plan', 'default', 'accept-edits', 'auto', 'bypass']

/** Ordered mode ids offered for a terminal mode. */
export function chatModesForMode(mode: string): string[] {
  if (mode === 'codex-chat') return CODEX_MODES
  if (mode === 'antigravity-chat') return ANTIGRAVITY_MODES
  return CLAUDE_MODES
}

/** Default mode for a freshly created task in the given terminal mode. */
export function defaultChatModeForMode(mode: string): string {
  if (mode === 'codex-chat') return 'auto-accept-edits'
  if (mode === 'antigravity-chat') return 'accept-edits'
  return 'auto-accept'
}

/** True when `v` is a mode id valid for the given terminal mode. */
export function isValidChatModeForMode(mode: string, v: unknown): v is string {
  return typeof v === 'string' && chatModesForMode(mode).includes(v)
}

/**
 * `settings` key holding the user's default chat mode for a terminal mode
 * (Settings → Providers). Applies to tasks with no stored `chatMode`.
 */
export function defaultChatModeSettingKey(mode: string): string {
  return `chat_default_mode:${mode}`
}

/** The user's stored default when valid for the mode, else the built-in default. */
export function resolveDefaultChatMode(mode: string, stored: unknown): string {
  return isValidChatModeForMode(mode, stored) ? stored : defaultChatModeForMode(mode)
}

/**
 * Map a raw permission mode reported by a provider onto that mode's exposed
 * chatMode vocabulary. Claude translates CLI names (`default` → `ask`,
 * `acceptEdits` → `auto-accept`, …); other modes keep valid values verbatim so
 * Antigravity's `'default'` is never rewritten to Claude's `'ask'`.
 */
export function rawPermissionModeForMode(
  mode: string,
  raw: string | null | undefined
): string | null {
  if (chatBaseMode(mode) === 'claude-chat') return rawPermissionModeToChatMode(raw)
  return isValidChatModeForMode(mode, raw) ? raw : null
}

/**
 * `settings` keys holding the user's default chat model / reasoning effort for
 * a terminal mode (the pickers' "Set default"). Apply to tasks that never
 * picked one; validated against the mode's catalog where they are read.
 */
export function defaultChatModelSettingKey(mode: string): string {
  return `chat_default_model:${mode}`
}

export function defaultChatEffortSettingKey(mode: string): string {
  return `chat_default_effort:${mode}`
}
