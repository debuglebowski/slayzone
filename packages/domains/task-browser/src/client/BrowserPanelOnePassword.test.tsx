// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRef, useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@slayzone/ui'
import type { BrowserTabsState } from '../shared'
import { BrowserPanel, type BrowserPanelHandle } from './BrowserPanel'
import { registerBrowserTaskSource } from './BrowserTaskSource'
import { browserViewKeeper } from './browser-view-keeper'

const { invoke, relay, hostListeners } = vi.hoisted(() => ({
  invoke: vi.fn(),
  relay: { noteUse: vi.fn(), setActiveTab: vi.fn(), tabLive: vi.fn(), tabGone: vi.fn() },
  hostListeners: new Set<(name: string, payload: unknown) => void>()
}))

vi.mock('@slayzone/transport/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@slayzone/transport/client')>()
  const rawBrowserHost = {
    invoke,
    on: (listen: (name: string, payload: unknown) => void) => {
      hostListeners.add(listen)
      return () => hostListeners.delete(listen)
    }
  }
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

vi.mock('./useHubIsLocal', () => ({
  useHubIsLocal: () => true,
  useBrowserPartition: () => 'persist:browser-tabs'
}))

const taskUrl = 'https://example.test/task'
const taskId = 'browser-task'
const setLocked = vi.fn()
let installed: boolean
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
  installed = true
  const views = new Map<string, string>()
  invoke.mockImplementation(async (method: string, args: unknown[]) => {
    switch (method) {
      case 'view.create': {
        const { tabId, url } = args[0] as { tabId: string; url: string }
        const id = tabId === 'tab' ? 'task-view' : 'view-' + tabId
        views.set(id, url)
        return id
      }
      case 'view.getWebContentsId':
        return 101
      case 'view.stateSnapshots':
        return Array.from(views, ([id, url]) => snapshot(id, url))
      case 'onePassword.status':
        return { version: installed ? '8.12.48.25' : null }
      case 'onePassword.run':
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
  const savedTabs = vi.fn()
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
            onTabsChange={(next) => {
              savedTabs(next)
              setTabs(next)
            }}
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
  return { panel, browser, savedTabs, deactivate: () => result.rerender(workspace(false)) }
}

it('uses the existing task tab for 1Password and keeps new tabs in the same browser', async () => {
  const { panel, browser, savedTabs } = setup()
  const open = await panel.findByRole<HTMLButtonElement>('button', { name: 'Open 1Password' })
  await waitFor(() => expect(open.disabled).toBe(false))
  expect(browser.current?.getActiveViewId()).toBe('task-view')
  expect(invoke).toHaveBeenCalledWith('view.create', [
    expect.objectContaining({ url: taskUrl, partition: 'persist:browser-tabs' })
  ])
  expect(invoke).toHaveBeenCalledWith('tabs.register', [taskId, 'tab', 101])
  expect(panel.queryByRole('button', { name: 'New agent tab' })).toBeNull()
  fireEvent.click(open)
  expect(invoke).toHaveBeenCalledWith('onePassword.run', ['open', 'task-view', { x: 0, y: 0 }])
  fireEvent.click(panel.getByRole('button', { name: 'New tab' }))
  await waitFor(() => expect(savedTabs.mock.lastCall?.[0].tabs).toHaveLength(2))
  expect(invoke.mock.calls.filter(([name]) => name === 'view.create')).toHaveLength(2)
  expect(invoke.mock.calls.some(([name]) => name.startsWith('launch.'))).toBe(false)
})

it('updates the toolbar when installed or removed from Settings without replacing the tab', async () => {
  installed = false
  const { panel, browser } = setup()
  await waitFor(() => expect(browser.current?.getActiveViewId()).toBe('task-view'))
  expect(panel.queryByRole('button', { name: /1Password/ })).toBeNull()
  const changeVersion = (version: string | null) =>
    act(() => {
      for (const listener of hostListeners) listener('one-password-status', { version })
    })
  changeVersion('8.12.48.25')
  expect(await panel.findByRole('button', { name: 'Open 1Password' })).toBeTruthy()
  changeVersion(null)
  expect(panel.queryByRole('button', { name: /1Password/ })).toBeNull()
  expect(browser.current?.getActiveViewId()).toBe('task-view')
  expect(invoke.mock.calls.filter(([name]) => name === 'view.create')).toHaveLength(1)
})

it('keeps the original tab and selects Add an account in the regular Browser panel', async () => {
  const { browser, savedTabs } = setup()
  await waitFor(() => expect(browser.current?.getActiveViewId()).toBe('task-view'))
  await waitFor(() => expect(screen.queryByTestId('browser-loading-animation')).toBeNull())
  const url = 'https://start.1password.com/signin/?auth-only=1'
  const tabId = 'tab-ext-account'
  act(() => {
    for (const listener of hostListeners) {
      listener('event', {
        type: 'new-tab-request',
        viewId: 'task-view',
        taskId,
        tabId,
        url,
        background: false,
        isolated: false
      })
    }
  })
  await waitFor(() => expect(browser.current?.getActiveViewId()).toBe('view-' + tabId))
  await waitFor(() => {
    expect(screen.queryByTestId('browser-loading-animation')).toBeNull()
    expect(savedTabs.mock.lastCall?.[0]).toMatchObject({
      tabs: [
        { id: 'tab', url: taskUrl },
        { id: tabId, url }
      ],
      activeTabId: tabId
    })
  })
  expect(invoke).toHaveBeenCalledWith('view.create', [
    expect.objectContaining({ tabId, url, taskId, partition: 'persist:browser-tabs' })
  ])
})
