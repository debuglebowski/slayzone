import type { AgentBackend } from './types'
import { claudeChatBackend } from './claude-session-driver'
import { codexChatBackend } from './codex/codex-chat-session'
import { antigravityChatBackend } from './antigravity/antigravity-chat-session'
import {
  CHAT_SUPPORTED_MODES,
  ccsProfileOfChatMode,
  type BaseChatMode
} from '@slayzone/terminal-contracts'

/**
 * Base chat mode → AgentBackend. Keys must match `CHAT_SUPPORTED_MODES`
 * exactly — TS enforces it, and the boot-time loop below fails fast on drift.
 * `'claude-code'`/`'codex'`/`'antigravity'` are intentionally absent: those are
 * PTY-only modes; chat lives in `'claude-chat'` / `'codex-chat'` /
 * `'antigravity-chat'`. A CCS profile's chat (`ccschat-<profile>`) gets
 * {@link ccsChatBackend}.
 */
const REGISTRY: Record<BaseChatMode, AgentBackend> = {
  'claude-chat': claudeChatBackend,
  'codex-chat': codexChatBackend,
  'antigravity-chat': antigravityChatBackend
}

// Defense-in-depth: catch drift between CHAT_SUPPORTED_MODES and REGISTRY at boot.
for (const mode of CHAT_SUPPORTED_MODES) {
  if (!REGISTRY[mode]) throw new Error(`Missing agent backend for chat-capable mode '${mode}'`)
}

/**
 * Claude chat run through a CCS account profile: `ccs <profile> --print …`. CCS
 * sets the profile's `CLAUDE_CONFIG_DIR` (login, settings, transcripts) and hands
 * every other arg to `claude`, so the spawn is Claude chat's own with the profile
 * in front. `--print`, never `-p`: ccs takes `-p` as a request for its own
 * delegation instead of passing it on.
 */
export function ccsChatBackend(profile: string): AgentBackend {
  return {
    ...claudeChatBackend,
    binaryName: 'ccs',
    buildSpawnArgs: (opts) => {
      const spawn = claudeChatBackend.buildSpawnArgs(opts)
      const args = spawn.args[0] === '-p' ? ['--print', ...spawn.args.slice(1)] : spawn.args
      return { ...spawn, args: [profile, ...args] }
    }
  }
}

export function getBackend(mode: string): AgentBackend | null {
  const profile = ccsProfileOfChatMode(mode)
  if (profile != null) return ccsChatBackend(profile)
  return (REGISTRY as Record<string, AgentBackend>)[mode] ?? null
}

export function supportsChatMode(mode: string): boolean {
  return getBackend(mode) != null
}
