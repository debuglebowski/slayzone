// @vitest-environment jsdom
import { useState } from 'react'
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { TerminalGroup, TerminalTab } from '../shared/types'

const tab = (id: string, isMain: boolean): TerminalTab =>
  ({
    id,
    taskId: 'task',
    groupId: id,
    label: null,
    mode: isMain ? 'claude-chat' : 'terminal',
    isMain,
    position: isMain ? 0 : 1,
    createdAt: '2026-12-10',
    agentState: 'new'
  }) as TerminalTab

const mainGroup: TerminalGroup = { id: 'task', tabs: [tab('task', true)], isMain: true }
const otherGroup: TerminalGroup = { id: 'other', tabs: [tab('other', false)], isMain: false }
let groups: TerminalGroup[] = [mainGroup]
/** Sessions the main tab could switch to; two = History has something to show. */
let sessions: { id: string; isCurrent: boolean }[] = []

vi.mock('./useTaskTerminals', () => ({
  useTaskTerminals: () => {
    const [activeGroupId, setActiveGroupId] = useState('task')
    return {
      tabs: groups.flatMap((g) => g.tabs),
      groups,
      loadState: 'loaded',
      reload: vi.fn(),
      activeGroupId,
      setActiveGroupId,
      createTab: vi.fn(),
      splitTab: vi.fn(),
      closeTab: vi.fn(),
      movePane: vi.fn(),
      renameTab: vi.fn(),
      setChatFontSize: vi.fn(),
      getSessionId: (id: string) => `task:${id}`
    }
  }
}))
const mutate = { mutate: () => Promise.resolve() }
vi.mock('./trpc', () => ({
  useTRPCClient: () => ({
    app: { taskWindows: { claimSession: mutate, releaseSession: mutate } },
    pty: { kill: mutate }
  })
}))
vi.mock('@slayzone/terminal', () => ({
  markSkipCache: vi.fn(),
  usePty: () => ({ subscribePrompt: () => () => {}, subscribeTitle: () => () => {} })
}))
vi.mock('@slayzone/ui', async (orig) => ({
  ...(await orig<typeof import('@slayzone/ui')>()),
  useTheme: () => ({ terminalOverrideThemeId: null, contentVariant: 'dark' })
}))
vi.mock('./TerminalTabBar', () => ({
  TerminalTabBar: () => <div data-testid="terminal-tabbar" />
}))
vi.mock('./agent-prompts/AgentPromptsSidebar', () => ({
  AgentPromptsSidebar: () => null,
  usePromptsSidebarOpen: () => [false, () => {}]
}))
vi.mock('./agent-sessions/SessionsSidebar', () => ({
  SessionsSidebar: () => null,
  useSessionsSidebarOpen: () => [false, () => {}]
}))
vi.mock('./agent-sessions/useFamilySessions', () => ({ useFamilySessions: () => sessions }))
vi.mock('./chat/ChatFontSizeControl', () => ({
  ChatFontSizeControl: () => null,
  ChatFontSizeStepper: () => null
}))
vi.mock('./TerminalSplitGroup', () => ({ TerminalSplitGroup: () => null }))

const { TerminalContainer } = await import('./TerminalContainer')
const { AgentHeaderSlotContext } = await import('./agent-header-slot')
const { TooltipProvider } = await import('@slayzone/ui')

beforeEach(() => {
  groups = [mainGroup]
  pins = ['sessions']
  sessions = [
    { id: 'a', isCurrent: true },
    { id: 'b', isCurrent: false }
  ]
})
afterEach(cleanup)

/** The user's header pins (one list for every agent panel). */
let pins: string[] = ['sessions']
const container = (panelTabId?: string): React.JSX.Element => (
  <TerminalContainer
    isActive
    panelTabId={panelTabId}
    taskId="task"
    cwd="/repo"
    defaultMode="claude-chat"
    headerPins={{ pins, toggle: () => {}, move: () => {} }}
  />
)

/** A host's header with its slot, the agent under it (Slay Mode's Agent panel). */
function Host({ panelTabId }: { panelTabId?: string }): React.JSX.Element {
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  return (
    <TooltipProvider>
      <div data-testid="host-header" ref={setSlot} />
      <AgentHeaderSlotContext value={slot}>{container(panelTabId)}</AgentHeaderSlotContext>
    </TooltipProvider>
  )
}

test('without a host slot the tab bar shows', () => {
  render(container())
  expect(screen.getByTestId('terminal-tabbar')).toBeTruthy()
})

test('in a host with one session: no tab bar, its pins and ⋯ in the host header', () => {
  render(<Host />)
  expect(screen.queryByTestId('terminal-tabbar')).toBeNull()
  const header = screen.getByTestId('host-header')
  expect(within(header).getByTestId('session-history-toggle')).toBeTruthy()
  expect(within(header).getByTestId('panel-menu')).toBeTruthy()
})

test('in a host with a second session the tab bar comes back, the header stays empty', () => {
  groups = [mainGroup, otherGroup]
  render(<Host />)
  expect(screen.getByTestId('terminal-tabbar')).toBeTruthy()
  expect(screen.getByTestId('host-header').childElementCount).toBe(0)
})

test('a pane in the shared strip keeps its own header controls even with other runtime tabs', () => {
  groups = [mainGroup, otherGroup]
  render(<Host panelTabId="task" />)
  expect(screen.queryByTestId('terminal-tabbar')).toBeNull()
  expect(within(screen.getByTestId('host-header')).getByTestId('panel-menu')).toBeTruthy()
})

test('in a host with no other sessions the header shows ⋯ but no History', () => {
  sessions = [{ id: 'a', isCurrent: true }]
  render(<Host />)
  expect(screen.queryByTestId('terminal-tabbar')).toBeNull()
  const header = screen.getByTestId('host-header')
  expect(within(header).queryByTestId('session-history-toggle')).toBeNull()
  expect(within(header).getByTestId('panel-menu')).toBeTruthy()
})

test('in a host, an unpinned History stays in ⋯ only', () => {
  pins = []
  render(<Host />)
  const header = screen.getByTestId('host-header')
  expect(within(header).queryByTestId('session-history-toggle')).toBeNull()
  expect(within(header).getByTestId('panel-menu')).toBeTruthy()
})
