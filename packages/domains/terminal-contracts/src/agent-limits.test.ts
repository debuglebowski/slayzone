import { describe, expect, it } from 'vitest'
import { agentLimit, agentLimits } from './agent-limits'
import type { ProviderUsage, UsageWindow } from './types'

const NOW = Date.parse('2030-01-01T00:00:00Z')
const LATER = '2030-01-01T03:00:00Z'
const EARLIER = '2029-12-31T23:00:00Z'
const win = (label: string, utilization: number, resetsAt = LATER, modelOnly?: boolean) =>
  ({ key: label, label, utilization, resetsAt, modelOnly }) as UsageWindow
const usage = (provider: string, ...windows: UsageWindow[]): ProviderUsage => ({
  provider,
  label: provider,
  windows,
  error: null,
  fetchedAt: NOW
})

describe('agentLimit', () => {
  it('is the fullest window, shared by the terminal and chat agent of a provider', () => {
    const data = [
      usage('claude', win('5h', 20), win('7d', 70)),
      usage('codex', win('5h', 5)),
      usage('antigravity', win('5h', 12))
    ]
    const claude = { used: 70, label: '7d', resetsAt: Date.parse(LATER) }
    expect(agentLimit('claude-code', data, NOW)).toEqual(claude)
    expect(agentLimit('claude-chat', data, NOW)).toEqual(claude)
    expect(agentLimit('codex-chat', data, NOW)?.used).toBe(5)
    expect(agentLimit('antigravity', data, NOW)?.used).toBe(12)
    expect(agentLimit('antigravity-chat', data, NOW)?.used).toBe(12)
  })

  it('counts a window past its reset as empty, and ignores limits of one model', () => {
    expect(agentLimit('codex', [usage('codex', win('5h', 100, EARLIER))], NOW)?.used).toBe(0)
    const data = [usage('claude', win('5h', 10), win('Opus', 100, LATER, true))]
    expect(agentLimit('claude-code', data, NOW)?.used).toBe(10)
  })

  it('a custom agent has only the usage reported under its own id', () => {
    const data = [usage('claude', win('5h', 90)), usage('my-agent', win('30d', 40))]
    expect(agentLimit('my-agent', data, NOW)?.used).toBe(40)
    expect(agentLimit('claude-work', data, NOW)).toBeNull()
  })

  it('no windows (logged out, failed) is unknown, not empty', () => {
    expect(agentLimit('codex', [{ ...usage('codex'), error: 'Not logged in' }], NOW)).toBeNull()
    expect(agentLimits(['codex', 'gemini'], [usage('codex', win('5h', 1))], NOW)).toEqual({
      codex: { used: 1, label: '5h', resetsAt: Date.parse(LATER) }
    })
  })
})
