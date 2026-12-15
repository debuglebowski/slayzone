import { describe, expect, it } from 'vitest'
import {
  ccsChatAgentId,
  ccsProfileOfChatMode,
  chatBaseMode,
  chatModeSqlPredicate,
  isChatSupported,
  sessionFollowsFolderChange
} from './types'
import {
  chatAgentIdForTerminal,
  chatCapabilitiesForMode,
  terminalAgentIdForChat
} from './chat-capabilities'
import { chatOwnsSpawnFlags } from './chat-mode'
import { reportsOnlyRealTurns } from './real-turns'

describe('CCS chat modes', () => {
  it('a CCS profile chat is a chat mode running as claude-chat', () => {
    expect(ccsChatAgentId('work')).toBe('ccschat-work')
    expect(isChatSupported('ccschat-work')).toBe(true)
    expect(chatBaseMode('ccschat-work')).toBe('claude-chat')
    expect(ccsProfileOfChatMode('ccschat-work')).toBe('work')
  })

  it('base modes map to themselves; others are not chat', () => {
    expect(chatBaseMode('claude-chat')).toBe('claude-chat')
    expect(chatBaseMode('codex-chat')).toBe('codex-chat')
    for (const mode of ['claude-code', 'ccs-work', 'ccschat-', 'ccschat-1x', 'ccschat-a b'])
      expect(isChatSupported(mode), mode).toBe(false)
  })

  it('behaves as Claude chat', () => {
    expect(chatCapabilitiesForMode('ccschat-work')).toEqual(chatCapabilitiesForMode('claude-chat'))
    expect(chatOwnsSpawnFlags('ccschat-work')).toBe(true)
    expect(reportsOnlyRealTurns('ccschat-work')).toBe(true)
    expect(sessionFollowsFolderChange('ccschat-work')).toEqual({ ok: true })
  })

  it('hands off to and from the same profile terminal agent', () => {
    expect(terminalAgentIdForChat('ccschat-work')).toBe('ccs-work')
    expect(chatAgentIdForTerminal('ccs-work')).toBe('ccschat-work')
    expect(terminalAgentIdForChat('claude-chat')).toBe('claude-code')
    expect(chatAgentIdForTerminal('claude-code')).toBe('claude-chat')
    expect(chatAgentIdForTerminal('codex')).toBeNull()
  })

  it('SQL predicate names the base modes and checks the CCS profile name', () => {
    expect(chatModeSqlPredicate('t.mode')).toBe(
      "(t.mode IN ('claude-chat','codex-chat') OR (t.mode GLOB 'ccschat-[a-zA-Z]*' AND substr(t.mode, 9) NOT GLOB '*[^a-zA-Z0-9_-]*'))"
    )
  })
})

describe('CCS chat agent identity', () => {
  it('is its own agent (not hook-wired), whatever its row type', async () => {
    const { modeAgentId } = await import('./types')
    expect(modeAgentId('ccschat-work', 'claude-code')).toBe('ccschat-work')
    expect(modeAgentId('ccs-work', 'claude-code')).toBe('claude-code')
  })
})
