import { describe, expect, it } from 'vitest'
import { flattenTerminalPanels, terminalTabIdOf } from './terminal-panels'
import type { TaskLayout } from './types'

const layout: TaskLayout = {
  v: 1,
  rev: 3,
  layoutId: 'classic',
  columns: [
    {
      id: 'terminal',
      size: { unit: 'fr', value: 1 },
      slots: [
        {
          id: 'terminal',
          weight: 1,
          activeInstanceId: 'terminal',
          tabs: [{ instanceId: 'terminal' }, { instanceId: 'agent:other' }]
        }
      ]
    }
  ],
  instances: {
    terminal: { id: 'terminal', kind: 'agent', settings: {} },
    'agent:other': { id: 'agent:other', kind: 'agent', settings: { terminalGroupIds: ['other'] } }
  }
}

const tabs = [
  { id: 'task', groupId: 'task', mode: 'codex-chat', label: null, isMain: true },
  { id: 'shell', groupId: 'task', mode: 'terminal', label: 'Logs', isMain: false },
  { id: 'orphan', groupId: 'orphan', mode: 'gemini', label: null, isMain: false },
  { id: 'other', groupId: 'other', mode: 'claude-chat', label: null, isMain: false },
  { id: 'helper', groupId: 'other', mode: 'codex', label: null, isMain: false }
]

describe('flattenTerminalPanels', () => {
  it('joins legacy split panes and retains the original panel and session identities', () => {
    const next = flattenTerminalPanels(layout, tabs)
    expect(next.rev).toBe(layout.rev)
    expect(next.columns[0].slots[0].tabs).toEqual([
      { instanceId: 'terminal' },
      { instanceId: 'terminal:tab-shell', joined: true },
      { instanceId: 'agent:tab-orphan' },
      { instanceId: 'agent:other' },
      { instanceId: 'agent:tab-helper', joined: true }
    ])
    expect(Object.values(next.instances).map(terminalTabIdOf).sort()).toEqual(
      ['task', 'shell', 'orphan', 'other', 'helper'].sort()
    )
    expect(next.instances['terminal:tab-shell'].name).toBe('Logs')
    expect(flattenTerminalPanels(next, tabs)).toBe(next)
  })

  it('keeps an existing panel join before appending other legacy groups', () => {
    const joined: TaskLayout = {
      ...layout,
      columns: [
        {
          ...layout.columns[0],
          slots: [
            {
              ...layout.columns[0].slots[0],
              tabs: [{ instanceId: 'terminal' }, { instanceId: 'agent:other', joined: true }]
            }
          ]
        }
      ]
    }
    const next = flattenTerminalPanels(joined, tabs)
    expect(next.columns[0].slots[0].tabs).toEqual([
      { instanceId: 'terminal' },
      { instanceId: 'terminal:tab-shell', joined: true },
      { instanceId: 'agent:other', joined: true },
      { instanceId: 'agent:tab-helper', joined: true },
      { instanceId: 'agent:tab-orphan' }
    ])
  })
})
