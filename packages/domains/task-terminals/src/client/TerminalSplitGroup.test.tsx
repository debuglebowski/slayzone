// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { TerminalSplitGroup } from './TerminalSplitGroup'
import type { TerminalTab } from '../shared/types'

vi.mock('@slayzone/transport/client', () => ({ useHubId: () => 'hub' }))
vi.mock('@slayzone/terminal/client/LazyTerminal', () => ({ Terminal: () => null }))
vi.mock('./TerminalStarter', () => ({ TerminalStarter: () => null }))
vi.mock('./TerminalContextMenu', () => ({ TerminalContextMenu: () => null }))
vi.mock('./chat/ChatPanel', () => ({
  ChatPanel: ({ tabId }: { tabId: string }) => <textarea aria-label={`Composer ${tabId}`} />
}))

afterEach(cleanup)

test('chat composers render on the first commit without a second lazy-loading boundary', () => {
  const tab: TerminalTab = {
    id: 'main',
    taskId: 'task',
    groupId: 'group',
    label: null,
    mode: 'claude-chat',
    isMain: true,
    position: 0,
    createdAt: '2026-11-03',
    agentState: 'new',
    chatFontSize: null
  }
  render(
    <TerminalSplitGroup
      isActive
      panes={['main', 'split'].map((id) => ({
        tab: { ...tab, id },
        taskId: 'task',
        sessionId: id,
        cwd: '/repo'
      }))}
    />
  )
  // An async assertion would hide the first-open fallback and its visible pause.
  expect(screen.getByRole('textbox', { name: 'Composer main' })).toBeTruthy()
  expect(screen.getByRole('textbox', { name: 'Composer split' })).toBeTruthy()
})

test('provider change remounts composer authority while the logical tab stays the same', () => {
  const pane = {
    tab: {
      id: 'main',
      taskId: 'task',
      groupId: 'main',
      label: null,
      mode: 'claude-chat',
      isMain: true,
      position: 0,
      createdAt: '2026-11-03',
      agentState: 'new'
    } as TerminalTab,
    taskId: 'task',
    sessionId: 'task:main',
    cwd: '/repo'
  }
  const view = render(<TerminalSplitGroup isActive panes={[pane]} />)
  const previous = screen.getByRole('textbox')
  view.rerender(
    <TerminalSplitGroup isActive panes={[{ ...pane, tab: { ...pane.tab, mode: 'codex-chat' } }]} />
  )
  expect(screen.getByRole('textbox')).not.toBe(previous)
})

test('splitting and unsplitting keep the existing chat pane mounted', () => {
  const tab = {
    id: 'main',
    taskId: 'task',
    groupId: 'group',
    label: null,
    mode: 'claude-chat',
    isMain: true,
    position: 0,
    createdAt: '2026-11-03',
    agentState: 'new'
  } as TerminalTab
  const chat = { tab, taskId: 'task', sessionId: 'task:main', cwd: '/repo' }
  const terminal = {
    tab: { ...tab, id: 'split', mode: 'terminal', isMain: false } as TerminalTab,
    taskId: 'task',
    sessionId: 'task:split',
    cwd: '/repo'
  }
  const view = render(<TerminalSplitGroup isActive panes={[chat]} />)
  const before = screen.getByRole('textbox', { name: 'Composer main' })
  view.rerender(<TerminalSplitGroup isActive panes={[chat, terminal]} />)
  expect(screen.getByRole('textbox', { name: 'Composer main' })).toBe(before)
  view.rerender(<TerminalSplitGroup isActive panes={[chat]} />)
  expect(screen.getByRole('textbox', { name: 'Composer main' })).toBe(before)
})

test('a paused group blacks out its terminal panes only; chat panes stay visible', () => {
  const tab = {
    id: 'main',
    taskId: 'task',
    groupId: 'group',
    label: null,
    mode: 'claude-chat',
    isMain: true,
    position: 0,
    createdAt: '2026-11-03',
    agentState: 'new'
  } as TerminalTab
  const chat = { tab, taskId: 'task', sessionId: 'task:main', cwd: '/repo' }
  const terminal = {
    tab: { ...tab, id: 'split', mode: 'terminal', isMain: false } as TerminalTab,
    taskId: 'task',
    sessionId: 'task:split',
    cwd: '/repo'
  }
  const covers = (): string[] =>
    screen
      .queryAllByTestId('agent-resize-cover')
      .map((c) => c.closest('[data-session-id]')?.getAttribute('data-session-id') ?? '')
  const view = render(
    <TerminalSplitGroup isActive paused coverPausedTerminals panes={[chat, terminal]} />
  )
  expect(covers()).toEqual(['task:split'])
  // Not paused: nothing covered.
  view.rerender(<TerminalSplitGroup isActive coverPausedTerminals panes={[chat, terminal]} />)
  expect(covers()).toEqual([])
  // Paused without the opt-in (a plain terminal panel): no cover, as before.
  view.rerender(<TerminalSplitGroup isActive paused panes={[chat, terminal]} />)
  expect(covers()).toEqual([])
})
