// @vitest-environment jsdom
import React from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import type { AgentDefinition, ProviderUsage } from '@slayzone/terminal-contracts'

/** The tiles show the odds the hub picks with right now, and the limit behind them. */

vi.mock('@slayzone/terminal', () => ({
  getModeLabel: (m: { label: string }) => m.label,
  groupAgents: (modes: AgentDefinition[]) => ({ builtin: modes, custom: [] })
}))
vi.mock('./AgentLogo', () => ({ AgentLogo: () => null }))

const { NewTaskAgentCard } = await import('./NewTaskAgentCard')

const MODES = ['claude-chat', 'codex', 'gemini'].map(
  (id, order) =>
    ({ id, label: id, order, enabled: true, isBuiltin: true, type: id }) as AgentDefinition
)
const usage = (provider: string, utilization: number): ProviderUsage => ({
  provider,
  label: provider,
  windows: [{ key: '5h', label: '5h', utilization, resetsAt: '2999-01-01T00:00:00Z' }],
  error: null,
  fetchedAt: 0
})
const show = (value: string, data: ProviderUsage[]) =>
  render(<NewTaskAgentCard value={value} onChange={() => undefined} modes={MODES} usage={data} />)
const text = (id: string) => screen.queryByTestId(id)?.textContent

afterEach(cleanup)

it('random: odds follow the limits left', () => {
  show('random:claude-chat,codex', [usage('claude', 80), usage('codex', 40)])
  expect(text('default-agent-odds-claude-chat')).toBe('25%')
  expect(text('default-agent-odds-codex')).toBe('75%')
  expect(text('default-agent-limit-codex')).toBe('5h limit 40% used')
  expect(text('default-agent-limit-gemini')).toBeUndefined()
})

it('random: an agent at its limit has no odds; no usage known → equal', () => {
  show('random:claude-chat,codex', [usage('claude', 96), usage('codex', 40)])
  expect(text('default-agent-odds-claude-chat')).toBe('0%')
  expect(text('default-agent-odds-codex')).toBe('100%')
  cleanup()
  show('random:claude-chat,codex', [])
  expect(text('default-agent-odds-codex')).toBe('50%')
})

it('one agent: no limits, no rules', () => {
  show('codex', [usage('codex', 40)])
  expect(screen.queryByTestId('default-agent-limit-codex')).toBeNull()
  expect(screen.queryByTestId('random-rules')).toBeNull()
})
