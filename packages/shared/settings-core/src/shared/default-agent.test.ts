import { describe, expect, it } from 'vitest'
import {
  defaultAgentValueError,
  formatDefaultAgent,
  parseDefaultAgent,
  pickDefaultAgent,
  primaryDefaultAgentId,
  RANDOM_DEFAULTS,
  randomOdds,
  readsAgentLimits
} from './default-agent'
import { settingValueError } from './registry'

describe('default agent setting', () => {
  it('reads a plain agent id, and none as claude-code', () => {
    expect(parseDefaultAgent('codex')).toEqual({ kind: 'agent', agentId: 'codex' })
    expect(parseDefaultAgent(null)).toEqual({ kind: 'agent', agentId: 'claude-code' })
    expect(parseDefaultAgent('')).toEqual({ kind: 'agent', agentId: 'claude-code' })
  })

  it('reads a random pool, trimmed and without repeats', () => {
    expect(parseDefaultAgent('random:claude-code, codex,claude-code,,')).toEqual({
      kind: 'random',
      pool: ['claude-code', 'codex'],
      odds: 'limits',
      skipAt: 95
    })
  })

  it('reads the random rules after the pool, and writes only the ones not default', () => {
    const value = 'random:a,b;odds=equal;skip=off'
    expect(parseDefaultAgent(value)).toEqual({
      kind: 'random',
      pool: ['a', 'b'],
      odds: 'equal',
      skipAt: null
    })
    expect(formatDefaultAgent(parseDefaultAgent(value))).toBe(value)
    expect(formatDefaultAgent(parseDefaultAgent('random:a; skip=80 ;odds=limits'))).toBe(
      'random:a;skip=80'
    )
    expect(formatDefaultAgent(parseDefaultAgent('random:a;skip=95'))).toBe('random:a')
  })

  it('refuses unknown rules and percents out of range', () => {
    expect(defaultAgentValueError('random:a;skip=80;odds=equal')).toBeNull()
    for (const rule of ['skip=0', 'skip=101', 'skip=x', 'odds=best', 'nope']) {
      expect(defaultAgentValueError(`random:a;${rule}`)).toContain(`"${rule}"`)
    }
    expect(defaultAgentValueError('random:;skip=80')).toMatch(/at least one/)
  })

  it('writes what it reads', () => {
    expect(
      formatDefaultAgent({ kind: 'random', pool: ['codex', 'claude-chat'], ...RANDOM_DEFAULTS })
    ).toBe('random:codex,claude-chat')
    expect(formatDefaultAgent({ kind: 'agent', agentId: 'gemini' })).toBe('gemini')
    const value = 'random:codex,claude-chat'
    expect(formatDefaultAgent(parseDefaultAgent(value))).toBe(value)
  })

  it('refuses an empty pool and malformed ids', () => {
    expect(defaultAgentValueError('random:')).toMatch(/at least one/)
    expect(defaultAgentValueError('random')).toMatch(/at least one/)
    expect(defaultAgentValueError('random: , ')).toMatch(/at least one/)
    expect(defaultAgentValueError('random:codex,bad id')).toMatch(/bad id/)
    expect(defaultAgentValueError('')).toMatch(/empty/)
    expect(defaultAgentValueError('random:codex')).toBeNull()
    expect(defaultAgentValueError('cursor-agent')).toBeNull()
  })

  it('is checked for default_agent_id only', () => {
    expect(settingValueError('default_agent_id', 'random:')).toMatch(/at least one/)
    expect(settingValueError('some_other_key', 'random:')).toBeNull()
  })

  it('picks uniformly among the enabled agents of the pool', () => {
    const setting = parseDefaultAgent('random:a,b,c')
    const enabled = ['a', 'b', 'c', 'd']
    expect(pickDefaultAgent(setting, enabled, {}, () => 0)).toBe('a')
    expect(pickDefaultAgent(setting, enabled, {}, () => 0.34)).toBe('b')
    expect(pickDefaultAgent(setting, enabled, {}, () => 0.999)).toBe('c')
    const seen = new Set<string>()
    for (let i = 0; i < 300; i++) seen.add(pickDefaultAgent(setting, enabled))
    expect([...seen].sort()).toEqual(['a', 'b', 'c'])
  })

  it('skips disabled pool agents; all disabled → the whole pool', () => {
    const setting = parseDefaultAgent('random:a,b,c')
    expect(pickDefaultAgent(setting, ['b'], {}, () => 0.9)).toBe('b')
    expect(pickDefaultAgent(setting, [], {}, () => 0.9)).toBe('c')
  })

  it('a plain agent is picked as is', () => {
    expect(pickDefaultAgent(parseDefaultAgent('gemini'), [], {}, () => 0.5)).toBe('gemini')
  })

  it('one id for readers that need one: the agent, else the first in the pool', () => {
    expect(primaryDefaultAgentId('codex')).toBe('codex')
    expect(primaryDefaultAgentId('random:claude-chat,codex')).toBe('claude-chat')
    expect(primaryDefaultAgentId(null)).toBe('claude-code')
    expect(primaryDefaultAgentId('random:')).toBe('claude-code')
  })
})

describe('random odds by usage limits', () => {
  const at = (used: number, resetsAt: number | null = null) => ({ used, resetsAt })
  const all = ['a', 'b', 'c']
  const odds = (value: string, limits: Record<string, ReturnType<typeof at>>, enabled = all) => {
    const setting = parseDefaultAgent(value)
    if (setting.kind !== 'random') throw new Error('not random')
    const map = randomOdds(setting, enabled, limits)
    return setting.pool.map((id) => Math.round((map.get(id) ?? 0) * 100))
  }

  it('weighs each agent by the limit it has left', () => {
    expect(odds('random:a,b', { a: at(40), b: at(80) })).toEqual([75, 25])
    expect(odds('random:a,b;odds=equal', { a: at(40), b: at(80) })).toEqual([50, 50])
  })

  it('skips an agent at the percent, never when off', () => {
    expect(odds('random:a,b', { a: at(95), b: at(90) })).toEqual([0, 100])
    expect(odds('random:a,b;skip=80;odds=equal', { a: at(79), b: at(80) })).toEqual([100, 0])
    expect(odds('random:a,b;skip=off;odds=equal', { a: at(100), b: at(0) })).toEqual([50, 50])
  })

  it('an agent with no known usage counts as average; none known → equal', () => {
    expect(odds('random:a,b,c', { a: at(20), b: at(60) })).toEqual([44, 22, 33])
    expect(odds('random:a,b,c', { a: at(99), b: at(99) })).toEqual([0, 0, 100])
    expect(odds('random:a,b', {})).toEqual([50, 50])
  })

  it('all at their limit: the one with most left, then the one that resets first', () => {
    expect(odds('random:a,b', { a: at(99), b: at(97) })).toEqual([0, 100])
    expect(odds('random:a,b,c', { a: at(100, 9), b: at(100, 5), c: at(100) })).toEqual([0, 100, 0])
    expect(odds('random:a,b;skip=off', { a: at(100), b: at(100) })).toEqual([50, 50])
  })

  it('a disabled agent stays out, however much limit it has left', () => {
    expect(odds('random:a,b', { a: at(0), b: at(99) }, ['b'])).toEqual([0, 100])
  })

  it('the pick follows the odds', () => {
    const setting = parseDefaultAgent('random:a,b')
    const limits = { a: at(40), b: at(80) }
    expect(pickDefaultAgent(setting, all, limits, () => 0.74)).toBe('a')
    expect(pickDefaultAgent(setting, all, limits, () => 0.76)).toBe('b')
  })

  it('limits are read only when they can change the pick', () => {
    expect(readsAgentLimits(parseDefaultAgent('random:a,b'))).toBe(true)
    expect(readsAgentLimits(parseDefaultAgent('random:a,b;odds=equal'))).toBe(true)
    expect(readsAgentLimits(parseDefaultAgent('random:a,b;odds=equal;skip=off'))).toBe(false)
    expect(readsAgentLimits(parseDefaultAgent('random:a'))).toBe(false)
    expect(readsAgentLimits(parseDefaultAgent('a'))).toBe(false)
  })
})
