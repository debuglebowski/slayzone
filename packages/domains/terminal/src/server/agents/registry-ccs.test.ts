import { describe, expect, it } from 'vitest'
import { getBackend, supportsChatMode } from './registry'
import { claudeChatBackend } from './claude-session-driver'

const opts = {
  sessionId: '11111111-1111-1111-1111-111111111111',
  resume: false,
  providerFlags: ['--model', 'opus']
} as Parameters<typeof claudeChatBackend.buildSpawnArgs>[0]

describe('CCS chat backend', () => {
  it('runs Claude chat through `ccs <profile>`, with --print for -p', () => {
    const backend = getBackend('ccschat-work')
    expect(backend?.binaryName).toBe('ccs')
    const claude = claudeChatBackend.buildSpawnArgs(opts).args
    expect(claude[0]).toBe('-p')
    expect(backend?.buildSpawnArgs(opts).args).toEqual(['work', '--print', ...claude.slice(1)])
  })

  it('keeps Claude chat protocol and env', () => {
    const backend = getBackend('ccschat-work')
    expect(backend?.spawnEnv).toEqual(claudeChatBackend.spawnEnv)
    expect(backend?.createDriver().constructor).toBe(claudeChatBackend.createDriver().constructor)
  })

  it('only well-formed CCS chat modes', () => {
    expect(supportsChatMode('ccschat-work')).toBe(true)
    expect(supportsChatMode('ccschat-')).toBe(false)
    expect(supportsChatMode('ccs-work')).toBe(false)
    expect(getBackend('claude-chat')).toBe(claudeChatBackend)
  })
})
