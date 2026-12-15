// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRef, useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@slayzone/ui'
import type { BrowserTabsState } from '../shared'
import { BrowserPanel, type BrowserPanelHandle } from './BrowserPanel'
import { registerBrowserTaskSource } from './BrowserTaskSource'
import { browserViewKeeper } from './browser-view-keeper'

const { invoke, relay } = vi.hoisted(() => ({
  invoke: vi.fn(),
  relay: { noteUse: vi.fn(), setActiveTab: vi.fn(), tabLive: vi.fn(), tabGone: vi.fn() }
}))

vi.mock('@slayzone/transport/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@slayzone/transport/client')>()
  const rawBrowserHost = { invoke, on: () => () => undefined }
  return {
    ...actual,
    electronBootstrap: { ...actual.electronBootstrap, browserHost: () => rawBrowserHost },
    getClientHost: () => ({ call: async () => 1 }),
    useClientHostEvent: () => undefined,
    useSubscription: () => undefined
  }
})

vi.mock('./useBrowserRelayHost', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./useBrowserRelayHost')>()),
  useBrowserRelayHost: () => relay
}))

vi.mock('./trpc', () => {
  const client = { app: { window: { focusRenderer: { mutate: async () => undefined } } } }
  return {
    useTRPC: () => ({ menu: { onBrowserAgentTouched: { subscriptionOptions: () => ({}) } } }),
    useTRPCClient: () => client
  }
})

const taskUrl = 'https://example.test/task'
const signInUrl = 'https://example.test/sign-in?a=%2F#test'
const taskId = 'private-sign-in-task'
const setLocked = vi.fn()
registerBrowserTaskSource({ useImportTasks: () => [], useSetBrowserTabLocked: () => setLocked })

function snapshot(viewId: string, url: string) {
  return {
    viewId,
    type: 'state-snapshot',
    url,
    title: 'Test site',
    favicon: '',
    canGoBack: false,
    canGoForward: false,
    isLoading: false,
    error: null,
    domReady: true,
    hasLoadedRealPage: true
  }
}

beforeEach(() => {
  invoke.mockImplementation(async (method: string) => {
    switch (method) {
      case 'onePassword.available':
        return true
      case 'onePassword.signInUrl':
        return signInUrl
      case 'view.create':
        return 'task-view'
      case 'view.getWebContentsId':
        return 101
      case 'view.stateSnapshots':
        return [snapshot('task-view', taskUrl)]
      case 'launch.create':
        return 'private-view'
      case 'launch.stateSnapshots':
        return [snapshot('private-view', signInUrl)]
      case 'launch.onePasswordStatus':
        return { version: null }
      case 'launch.onePassword':
        return { version: '8.12.48.25' }
    }
  })
})

afterEach(() => {
  cleanup()
  browserViewKeeper.discard(taskId)
  vi.resetAllMocks()
})

function setup() {
  const browser = createRef<BrowserPanelHandle>()
  const queryClient = new QueryClient()
  function Workspace({ active }: { active: boolean }) {
    const [tabs, setTabs] = useState<BrowserTabsState>({
      tabs: [{ id: 'tab', url: taskUrl, title: 'Test site' }],
      activeTabId: 'tab'
    })
    return (
      <>
        <input aria-label="Task terminal" defaultValue="existing" />
        <section aria-label="Task Browser panel">
          <BrowserPanel
            taskId={taskId}
            ref={browser}
            isActive={active}
            tabs={tabs}
            onTabsChange={setTabs}
          />
        </section>
      </>
    )
  }
  const workspace = (active: boolean) => (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Workspace active={active} />
      </TooltipProvider>
    </QueryClientProvider>
  )
  const result = render(workspace(true))
  const panel = within(screen.getByRole('region', { name: 'Task Browser panel' }))
  const openPrivate = async () => {
    await waitFor(() => expect(browser.current?.getActiveViewId()).toBe('task-view'))
    fireEvent.keyDown(panel.getByRole('button', { name: 'Panel menu' }), { key: 'Enter' })
    const row = await screen.findByRole('menuitem', { name: 'Open with 1Password' })
    await waitFor(() => expect(row.hasAttribute('data-disabled')).toBe(false))
    fireEvent.click(row)
    return panel.findByRole('region', { name: 'Private sign-in' })
  }
  return { panel, browser, openPrivate, deactivate: () => result.rerender(workspace(false)) }
}

it('opens the selected site inside the Browser panel and restores the original view on close', async () => {
  const { panel, browser, openPrivate } = setup()
  const terminal = screen.getByRole<HTMLInputElement>('textbox', { name: 'Task terminal' })
  await waitFor(() => expect(browser.current?.getActiveViewId()).toBe('task-view'))
  const taskPage = screen
    .getByRole('region', { name: 'Task Browser panel' })
    .querySelector('[data-view-id]')
  expect(taskPage).toBeTruthy()
  await openPrivate()
  expect(
    panel.getByRole<HTMLInputElement>('textbox', { name: 'Private browser address' }).value
  ).toBe(signInUrl)
  expect(screen.getByRole('textbox', { name: 'Task terminal' })).toBe(terminal)
  expect(terminal.closest('[hidden], [inert]')).toBeNull()
  fireEvent.change(terminal, { target: { value: 'editing while signed in' } })
  expect(terminal.value).toBe('editing while signed in')
  expect(browser.current?.getActiveViewId()).toBeNull()
  expect(invoke).toHaveBeenCalledWith('onePassword.signInUrl', ['task-view'])
  expect(invoke).toHaveBeenCalledWith('launch.create', [expect.any(String), signInUrl])
  expect(invoke.mock.calls.filter(([method]) => method === 'tabs.register')).toEqual([
    ['tabs.register', [taskId, 'tab', 101]]
  ])
  expect(invoke).toHaveBeenCalledWith('view.setBounds', [
    'task-view',
    expect.objectContaining({ x: -20000, y: -20000 })
  ])

  fireEvent.click(await panel.findByRole('button', { name: 'Install 1Password' }))
  fireEvent.click(await panel.findByRole('button', { name: 'Open 1Password' }))
  expect(invoke).toHaveBeenCalledWith('launch.onePassword', [
    'open',
    'private-view',
    { x: 0, y: 0 }
  ])

  fireEvent.click(panel.getByRole('button', { name: 'Close private sign-in' }))
  expect(panel.queryByRole('region', { name: 'Private sign-in' })).toBeNull()
  expect(browser.current?.getActiveViewId()).toBe('task-view')
  expect(
    screen.getByRole('region', { name: 'Task Browser panel' }).querySelector('[data-view-id]')
  ).toBe(taskPage)
  expect(invoke).toHaveBeenCalledWith('launch.destroy', ['private-view'])
})

it('hides the native private view when the task goes into the background', async () => {
  const { openPrivate, deactivate } = setup()
  await openPrivate()
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith('launch.setVisible', ['private-view', true])
  )
  deactivate()
  expect(invoke).toHaveBeenCalledWith('launch.setVisible', ['private-view', false])
})
