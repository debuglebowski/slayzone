import { describe, expect, test } from 'vitest'
import { defaultAgentValueFromArgs, describeDefaultAgent, settingsCommand } from './settings'

describe('slay settings default-agent', () => {
  test('set builds the stored value: an agent, or random with its pool', () => {
    expect(defaultAgentValueFromArgs('codex')).toBe('codex')
    expect(defaultAgentValueFromArgs('random', 'claude-code, codex,,claude-chat')).toBe(
      'random:claude-code,codex,claude-chat'
    )
  })

  test('set adds the random rules given, and refuses them without random', () => {
    expect(defaultAgentValueFromArgs('random', 'a,b', { odds: 'equal', skipAt: '80%' })).toBe(
      'random:a,b;odds=equal;skip=80'
    )
    expect(defaultAgentValueFromArgs('random', 'a,b', { skipAt: 'off' })).toBe(
      'random:a,b;skip=off'
    )
    expect(() => defaultAgentValueFromArgs('codex', undefined, { skipAt: '80' })).toThrow(
      /--skip-at only goes with random/
    )
  })

  test('get says how a random pool picks', () => {
    const view = { value: '', source: 'hub', locked: false, kind: 'random', pool: ['a'] } as const
    const say = (odds: 'limits' | 'equal', skipAt: number | null) =>
      describeDefaultAgent({ ...view, pool: ['a'], odds, skipAt })
    expect(say('limits', 95)).toBe(
      'random, one of: a; more often the ones with more limit left, skipping agents at 95% of a limit  (from hub)'
    )
    expect(say('equal', null)).toBe('random, one of: a; equal odds  (from hub)')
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
