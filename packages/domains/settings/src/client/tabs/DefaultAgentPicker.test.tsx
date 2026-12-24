// @vitest-environment jsdom
import React, { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { AgentDefinition } from '@slayzone/terminal-contracts'

/**
 * The default agent control: one agent or Random with a pool. Pins what the mode
 * switch and the pool chips write, that the pool can never be emptied, and the labels shown for a
 * random default elsewhere (hub overview, all-projects table).
 */

vi.mock('@slayzone/terminal', () => ({
  getModeLabel: (m: { label: string }) => m.label,
  groupAgents: (modes: AgentDefinition[]) => ({
    builtin: modes.filter((m) => m.isBuiltin),
    custom: modes.filter((m) => !m.isBuiltin)
  })
}))

const { DefaultAgentPicker, defaultAgentLabel, pickerAgents, togglePool } = await import(
  './DefaultAgentPicker'
)
const { parseDefaultAgent } = await import('@slayzone/settings-core/default-agent')

const mode = (id: string, label: string, order: number, enabled = true): AgentDefinition =>
  ({ id, label, order, enabled, isBuiltin: true, type: 'terminal' }) as AgentDefinition

const MODES = [
  mode('claude-code', 'Claude Code', 0),
  mode('claude-chat', 'Claude Chat', 1),
  mode('codex', 'Codex', 2),
  mode('codex-chat', 'Codex Chat', 3),
  mode('gemini', 'Gemini', 4, false)
]

function Harness({ initial, onWrite }: { initial: string; onWrite: (v: string) => void }) {
  const [value, setValue] = useState(initial)
  return (
    <DefaultAgentPicker
      value={value}
      modes={MODES}
      onChange={(v) => {
        onWrite(v)
        setValue(v)
      }}
    />
  )
}

afterEach(cleanup)

describe('DefaultAgentPicker', () => {
  it('a plain agent shows no pool', () => {
    render(<Harness initial="codex" onWrite={() => undefined} />)
    expect(screen.queryByTestId('default-agent-pool')).toBeNull()
  })

  it('random: one checkbox per enabled agent, the pool checked; toggling writes the pool', () => {
    const writes: string[] = []
    render(<Harness initial="random:codex" onWrite={(v) => writes.push(v)} />)
    expect(screen.getByTestId('default-agent-pool')).toBeTruthy()
    // Gemini is disabled and not in the pool: not offered.
    expect(screen.queryByTestId('default-agent-pool-gemini')).toBeNull()
    const codex = screen.getByTestId('default-agent-pool-codex')
    expect(codex.getAttribute('aria-checked')).toBe('true')
    // The last one is locked: Random cannot have an empty pool.
    expect(codex.hasAttribute('disabled')).toBe(true)

    fireEvent.click(screen.getByTestId('default-agent-pool-claude-chat'))
    expect(writes.at(-1)).toBe('random:claude-chat,codex')
    fireEvent.click(screen.getByTestId('default-agent-pool-codex-chat'))
    expect(writes.at(-1)).toBe('random:claude-chat,codex,codex-chat')
    fireEvent.click(screen.getByTestId('default-agent-pool-codex'))
    expect(writes.at(-1)).toBe('random:claude-chat,codex-chat')
  })

  it('random: a disabled agent in the pool stays listed', () => {
    render(<Harness initial="random:gemini,codex" onWrite={() => undefined} />)
    expect(screen.getByTestId('default-agent-pool-gemini').getAttribute('aria-checked')).toBe(
      'true'
    )
  })

  it('One agent ↔ Random: each side comes back as it was left', () => {
    const writes: string[] = []
    render(<Harness initial="codex" onWrite={(v) => writes.push(v)} />)
    // Random starts from the picked agent.
    fireEvent.click(screen.getByTestId('default-agent-random'))
    expect(writes.at(-1)).toBe('random:codex')
    fireEvent.click(screen.getByTestId('default-agent-pool-claude-chat'))
    expect(writes.at(-1)).toBe('random:claude-chat,codex')
    // Back to One agent: the agent picked before Random.
    fireEvent.click(screen.getByTestId('default-agent-one'))
    expect(writes.at(-1)).toBe('codex')
    // Random again: the pool as it was left.
    fireEvent.click(screen.getByTestId('default-agent-random'))
    expect(writes.at(-1)).toBe('random:claude-chat,codex')
    // Choosing the mode already on writes nothing.
    const n = writes.length
    fireEvent.click(screen.getByTestId('default-agent-random'))
    expect(writes.length).toBe(n)
  })

  it('random rules: each control writes its rule, and pool edits and mode switches keep them', () => {
    const writes: string[] = []
    render(<Harness initial="random:codex,claude-chat" onWrite={(v) => writes.push(v)} />)
    fireEvent.click(screen.getByTestId('random-odds-limits'))
    expect(writes.at(-1)).toBe('random:codex,claude-chat;odds=equal')
    const typePercent = (value: string) => {
      const input = screen.getByTestId('random-skip-percent')
      fireEvent.change(input, { target: { value } })
      fireEvent.blur(input)
    }
    typePercent('80')
    expect(writes.at(-1)).toBe('random:codex,claude-chat;odds=equal;skip=80')
    fireEvent.click(screen.getByTestId('default-agent-pool-codex-chat'))
    expect(writes.at(-1)).toBe('random:claude-chat,codex,codex-chat;odds=equal;skip=80')
    fireEvent.click(screen.getByTestId('default-agent-one'))
    fireEvent.click(screen.getByTestId('default-agent-random'))
    expect(writes.at(-1)).toBe('random:claude-chat,codex,codex-chat;odds=equal;skip=80')
    // Off and on again: the percent comes back.
    fireEvent.click(screen.getByTestId('random-skip'))
    expect(writes.at(-1)).toContain(';skip=off')
    fireEvent.click(screen.getByTestId('random-skip'))
    expect(writes.at(-1)).toContain(';skip=80')
    // A percent out of range is not saved.
    const n = writes.length
    typePercent('0')
    expect(writes.length).toBe(n)
    expect((screen.getByTestId('random-skip-percent') as HTMLInputElement).value).toBe('80')
  })

  it('One agent from a stored Random pool: its first agent', () => {
    const writes: string[] = []
    render(<Harness initial="random:codex-chat,claude-chat" onWrite={(v) => writes.push(v)} />)
    fireEvent.click(screen.getByTestId('default-agent-one'))
    expect(writes.at(-1)).toBe('codex-chat')
  })

  it('disabled: neither the mode nor the pool can change', () => {
    const onChange = vi.fn()
    render(
      <DefaultAgentPicker
        value="random:codex,claude-chat"
        modes={MODES}
        onChange={onChange}
        disabled
      />
    )
    fireEvent.click(screen.getByTestId('default-agent-one'))
    fireEvent.click(screen.getByTestId('default-agent-pool-claude-chat'))
    expect(onChange).not.toHaveBeenCalled()
  })
})

describe('default agent picker helpers', () => {
  it('togglePool keeps display order and refuses to empty the pool', () => {
    const order = ['a', 'b', 'c']
    expect(togglePool(['c'], 'a', true, order)).toEqual(['a', 'c'])
    expect(togglePool(['a', 'c'], 'a', false, order)).toEqual(['c'])
    expect(togglePool(['c'], 'c', false, order)).toBeNull()
    expect(togglePool(['gone'], 'a', true, order)).toEqual(['a', 'gone'])
  })

  it('pickerAgents: enabled agents plus the ones the setting names', () => {
    const ids = (v: string) => pickerAgents(MODES, parseDefaultAgent(v)).map((m) => m.id)
    expect(ids('codex')).toEqual(['claude-code', 'claude-chat', 'codex', 'codex-chat'])
    expect(ids('gemini')).toContain('gemini')
    expect(ids('random:gemini')).toContain('gemini')
  })

  it('labels: the agent, or Random with the pool', () => {
    expect(defaultAgentLabel('codex', MODES)).toBe('Codex')
    expect(defaultAgentLabel('random:claude-chat,codex', MODES)).toBe('Random: Claude Chat, Codex')
    expect(defaultAgentLabel('random:mystery', MODES)).toBe('Random: mystery')
    expect(defaultAgentLabel(null, MODES)).toBe('Claude Code')
  })
})
