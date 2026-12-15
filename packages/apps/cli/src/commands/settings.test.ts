import { describe, expect, test } from 'vitest'
import { defaultAgentValueFromArgs, describeDefaultAgent, settingsCommand } from './settings'

describe('slay settings default-agent', () => {
  test('set builds the stored value: an agent, or random with its pool', () => {
    expect(defaultAgentValueFromArgs('codex')).toBe('codex')
    expect(defaultAgentValueFromArgs('random', 'claude-code, codex,,claude-chat')).toBe(
      'random:claude-code,codex,claude-chat'
    )
  })

  test('set refuses random without a pool, and a pool without random', () => {
    expect(() => defaultAgentValueFromArgs('random')).toThrow(/--pool/)
    expect(() => defaultAgentValueFromArgs('random', ' , ')).toThrow(/at least one/)
    expect(() => defaultAgentValueFromArgs('codex', 'gemini')).toThrow(/only goes with random/)
  })

  test('get prints what new tasks get and where it comes from', () => {
    expect(
      describeDefaultAgent({
        value: 'random:codex,claude-chat',
        source: 'hub',
        locked: false,
        kind: 'random',
        pool: ['codex', 'claude-chat']
      })
    ).toBe('random, one of: codex, claude-chat  (from hub)')
    expect(
      describeDefaultAgent({
        value: 'gemini',
        source: 'project',
        locked: false,
        kind: 'agent',
        agentId: 'gemini'
      })
    ).toBe("gemini  (project's own)")
  })

  test('has get, set and reset', () => {
    const agent = settingsCommand().commands.find((c) => c.name() === 'default-agent')
    expect(agent?.commands.map((c) => c.name())).toEqual(['get', 'set', 'reset'])
  })
})
