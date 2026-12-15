import { describe, expect, it } from 'vitest'
import { defaultProvidersFromSetting } from './provider-registry'

describe('defaultProvidersFromSetting', () => {
  it('a plain agent → its provider; unset → claude', () => {
    expect(defaultProvidersFromSetting('codex')).toEqual(['codex'])
    expect(defaultProvidersFromSetting(null)).toEqual(['claude'])
  })

  it('a random pool → each distinct provider of the pool', () => {
    expect(
      defaultProvidersFromSetting('random:claude-code,claude-chat,codex,codex-chat,gemini')
    ).toEqual(['claude', 'codex', 'gemini'])
    expect(defaultProvidersFromSetting('random:codex-chat')).toEqual(['codex'])
  })
})
