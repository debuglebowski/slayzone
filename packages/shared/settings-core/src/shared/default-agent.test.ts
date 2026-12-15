import { describe, expect, it } from 'vitest'
import {
  defaultAgentValueError,
  formatDefaultAgent,
  parseDefaultAgent,
  pickDefaultAgent,
  primaryDefaultAgentId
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
      pool: ['claude-code', 'codex']
    })
  })

  it('writes what it reads', () => {
    expect(formatDefaultAgent({ kind: 'random', pool: ['codex', 'claude-chat'] })).toBe(
      'random:codex,claude-chat'
    )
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
    expect(pickDefaultAgent(setting, enabled, () => 0)).toBe('a')
    expect(pickDefaultAgent(setting, enabled, () => 0.34)).toBe('b')
    expect(pickDefaultAgent(setting, enabled, () => 0.999)).toBe('c')
    const seen = new Set<string>()
    for (let i = 0; i < 300; i++) seen.add(pickDefaultAgent(setting, enabled))
    expect([...seen].sort()).toEqual(['a', 'b', 'c'])
  })

  it('skips disabled pool agents; all disabled → the whole pool', () => {
    const setting = parseDefaultAgent('random:a,b,c')
    expect(pickDefaultAgent(setting, ['b'], () => 0.9)).toBe('b')
    expect(pickDefaultAgent(setting, [], () => 0.9)).toBe('c')
  })

  it('a plain agent is picked as is', () => {
    expect(pickDefaultAgent(parseDefaultAgent('gemini'), [], () => 0.5)).toBe('gemini')
  })

  it('one id for readers that need one: the agent, else the first in the pool', () => {
    expect(primaryDefaultAgentId('codex')).toBe('codex')
    expect(primaryDefaultAgentId('random:claude-chat,codex')).toBe('claude-chat')
    expect(primaryDefaultAgentId(null)).toBe('claude-code')
    expect(primaryDefaultAgentId('random:')).toBe('claude-code')
  })
})
