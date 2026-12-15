// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRef, useState } from 'react'
import { useTabStore } from '@slayzone/tabs-state'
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
let mail: boolean
const catalog = () => [
  { key: '1password', name: '1Password', version: installed ? '8.12.48.25' : null, managed: true },
  {
    key: 'superhuman',
    name: 'Superhuman Mail',
    version: mail ? '3.1' : null,
    managed: true,
    icon: 'data:image/png;base64,AAAA'
  }
]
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
  mail = false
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
      case 'extensions.catalog':
        return catalog()
      case 'extensions.run':
        return args[0] === 'superhuman' && args[1] === 'open'
          ? { launchUrl: 'https://mail.superhuman.com/' }
          : undefined
    }
  })
})

afterEach(() => {
  cleanup()
  browserViewKeeper.discard(taskId)
  vi.resetAllMocks()
})

function setup(initialTabs?: BrowserTabsState) {
  const browser = createRef<BrowserPanelHandle>()
  const queryClient = new QueryClient()
  const savedTabs = vi.fn()
  function Workspace({ active }: { active: boolean }) {
    const [tabs, setTabs] = useState<BrowserTabsState>(
      initialTabs ?? {
        tabs: [{ id: 'tab', url: taskUrl, title: 'Test site' }],
        activeTabId: 'tab'
      }
    )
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
  expect(invoke).toHaveBeenCalledWith('extensions.run', [
    '1password',
    'open',
    'task-view',
    { x: 0, y: 0 }
  ])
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
      installed = !!version
      for (const listener of hostListeners) listener('extensions-changed', null)
    })
  changeVersion('8.12.48.25')
  expect(await panel.findByRole('button', { name: 'Open 1Password' })).toBeTruthy()
  changeVersion(null)
  await waitFor(() => expect(panel.queryByRole('button', { name: /1Password/ })).toBeNull())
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

it('pins both installed extensions and opens the correct action from the active view', async () => {
  mail = true
  const { panel } = setup()
  const open = await panel.findByRole<HTMLButtonElement>('button', { name: 'Open Superhuman Mail' })
  await waitFor(() => expect(open.disabled).toBe(false))
  expect(open.querySelector('img')?.src).toBe('data:image/png;base64,AAAA')
  fireEvent.click(open)
  expect(invoke).toHaveBeenCalledWith('extensions.run', [
    'superhuman',
    'open',
    'task-view',
    { x: 0, y: 0 }
  ])
  const id = 'extension:superhuman'
  act(() => useTabStore.getState().toggleBrowserToolbarPin(id))
  expect(panel.queryByRole('button', { name: 'Open Superhuman Mail' })).toBeNull()
  expect(panel.getByRole('button', { name: 'Open 1Password' })).toBeTruthy()
  act(() => useTabStore.getState().toggleBrowserToolbarPin(id))
})

it('opens an unpinned action with its configured keyboard shortcut and respects unbinding', async () => {
  const { useShortcutStore, registry } = await import('@slayzone/ui')
  const { panel } = setup()
  const button = await panel.findByRole<HTMLButtonElement>('button', { name: 'Open 1Password' })
  await waitFor(() => expect(button.disabled).toBe(false))
  const previous = useShortcutStore.getState().overrides
  const key = 'browser-open-1password'
  const pin = 'extension:1password'
  const field = document.querySelector('[data-view-id="task-view"]')!
  const otherAction = vi.fn()
  const unregister = registry.register({
    id: 'other',
    scope: 'task',
    keys: 'ctrl+shift+i',
    handler: otherAction
  })
  const dispatch = (event: KeyboardEvent) => registry.dispatch(event, new Set(['task', 'browser']))
  window.addEventListener('keydown', dispatch, true)
  try {
    act(() => {
      useTabStore.getState().toggleBrowserToolbarPin(pin)
      useShortcutStore.setState({ overrides: { ...previous, [key]: 'ctrl+shift+i' } })
    })
    expect(panel.queryByRole('button', { name: 'Open 1Password' })).toBeNull()
    fireEvent.keyDown(field, { key: 'i', code: 'KeyI', ctrlKey: true, shiftKey: true })
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('extensions.run', [
        '1password',
        'open',
        'task-view',
        { x: 0, y: 0 }
      ])
    )
    expect(otherAction).not.toHaveBeenCalled()
    act(() => useShortcutStore.setState({ overrides: { ...previous, [key]: null } }))
    fireEvent.keyDown(field, { key: 'i', code: 'KeyI', ctrlKey: true, shiftKey: true })
    expect(invoke.mock.calls.filter(([name]) => name === 'extensions.run')).toHaveLength(1)
    expect(otherAction).toHaveBeenCalledOnce()
  } finally {
    unregister()
    window.removeEventListener('keydown', dispatch, true)
    act(() => {
      useShortcutStore.setState({ overrides: previous })
      useTabStore.getState().toggleBrowserToolbarPin(pin)
    })
  }
})

it('respects a rebound new tab shortcut and handles it just once in the browser toolbar', async () => {
  const { useShortcutStore } = await import('@slayzone/ui')
  const previous = useShortcutStore.getState().overrides
  const { panel, savedTabs } = setup()
  const pin = 'keyboard-passthrough'
  const originalPins = useTabStore.getState().browserToolbarPins
  const fromTask = vi.fn()
  try {
    act(() => {
      useTabStore.getState().toggleBrowserToolbarPin(pin)
      useShortcutStore.setState({ overrides: { ...previous, 'browser-new-tab': 'ctrl+shift+j' } })
    })
    const toggle = await panel.findByRole<HTMLButtonElement>('button', {
      name: 'Keyboard passthrough'
    })
    await waitFor(() => expect(toggle.disabled).toBe(false))
    fireEvent.click(toggle)
    const field = panel.getByPlaceholderText('Enter URL...')
    act(() => field.focus())
    window.addEventListener('keydown', fromTask)
    fireEvent.keyDown(field, { key: 'j', code: 'KeyJ', ctrlKey: true, shiftKey: true })
    expect(savedTabs.mock.lastCall?.[0].tabs).toHaveLength(2)
    expect(fromTask).not.toHaveBeenCalled()
  } finally {
    window.removeEventListener('keydown', fromTask)
    act(() => {
      useShortcutStore.setState({ overrides: previous })
      useTabStore.setState({ browserToolbarPins: originalPins })
    })
  }
})

it('opens Mail in this panel, preserves the original tab and reuses the inbox on repeat', async () => {
  mail = true
  const { panel, savedTabs, browser } = setup()
  const button = await panel.findByRole<HTMLButtonElement>('button', {
    name: 'Open Superhuman Mail'
  })
  await waitFor(() => expect(button.disabled).toBe(false))
  fireEvent.click(button)
  await waitFor(() => expect(savedTabs.mock.lastCall?.[0].tabs).toHaveLength(2))
  const inbox = savedTabs.mock.lastCall?.[0].tabs[1]
  expect(inbox.url).toBe('https://mail.superhuman.com/')
  await waitFor(() => expect(browser.current?.getActiveViewId()).toBe('view-' + inbox.id))
  expect(savedTabs.mock.lastCall?.[0].tabs[0].url).toBe(taskUrl)
  await waitFor(() => expect(button.disabled).toBe(false))
  fireEvent.click(button)
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('view.focus', ['view-' + inbox.id]))
  expect(invoke.mock.calls.some(([name]) => name === 'view.reload')).toBe(false)
  expect(savedTabs.mock.lastCall?.[0].tabs).toHaveLength(2)
})

it('switches to an existing regular Mail tab, ignoring isolated inboxes and lookalike domains', async () => {
  mail = true
  const { panel, browser, savedTabs } = setup({
    activeTabId: 'tab',
    tabs: [
      { id: 'tab', url: taskUrl, title: 'Original' },
      { id: 'isolated', url: 'https://mail.superhuman.com/', title: 'Isolated', isolated: true },
      { id: 'unrelated', url: 'https://mail.superhuman.com.example.org/', title: 'Other' },
      { id: 'locked', url: 'https://mail.superhuman.com/', title: 'Agent', locked: true },
      { id: 'inbox', url: 'https://mail.superhuman.com/account/active#inbox', title: 'Mail' }
    ]
  })
  const button = await panel.findByRole<HTMLButtonElement>('button', {
    name: 'Open Superhuman Mail'
  })
  await waitFor(() => expect(button.disabled).toBe(false))
  fireEvent.click(button)
  await waitFor(() => expect(browser.current?.getActiveViewId()).toBe('view-inbox'))
  expect(savedTabs.mock.lastCall?.[0].tabs).toHaveLength(5)
  expect(savedTabs.mock.lastCall?.[0].tabs[4].url).toBe(
    'https://mail.superhuman.com/account/active#inbox'
  )
  expect(invoke.mock.calls.some(([name]) => name === 'view.navigate')).toBe(false)
})

it('uses the blank tab for Mail instead of leaving an extra empty tab', async () => {
  mail = true
  const { panel, browser } = setup({
    activeTabId: 'tab',
    tabs: [{ id: 'tab', url: 'about:blank', title: 'New Tab' }]
  })
  const button = await panel.findByRole<HTMLButtonElement>('button', {
    name: 'Open Superhuman Mail'
  })
  await waitFor(() => expect(button.disabled).toBe(false))
  fireEvent.click(button)
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith('view.navigate', [
      'task-view',
      'https://mail.superhuman.com/'
    ])
  )
  expect(browser.current?.getActiveViewId()).toBe('task-view')
  expect(invoke.mock.calls.filter(([name]) => name === 'view.create')).toHaveLength(1)
})

it('ignores a delayed Mail launch when the user has left this task', async () => {
  mail = true
  const { panel, savedTabs, deactivate } = setup()
  const button = await panel.findByRole<HTMLButtonElement>('button', {
    name: 'Open Superhuman Mail'
  })
  await waitFor(() => expect(button.disabled).toBe(false))
  const pending = Promise.withResolvers<{ launchUrl: string }>()
  invoke.mockReturnValueOnce(pending.promise)
  fireEvent.click(button)
  expect(invoke).toHaveBeenCalledWith('extensions.run', [
    'superhuman',
    'open',
    'task-view',
    { x: 0, y: 0 }
  ])
  deactivate()
  await act(async () => pending.resolve({ launchUrl: 'https://mail.superhuman.com/' }))
  expect(savedTabs.mock.calls.some(([state]) => state.tabs.length > 1)).toBe(false)
  expect(invoke.mock.calls.some(([name]) => name === 'view.navigate')).toBe(false)
})

it('allows retrying a failed extension action without opening a second tab while busy', async () => {
  mail = true
  const { panel, savedTabs } = setup()
  const button = await panel.findByRole<HTMLButtonElement>('button', {
    name: 'Open Superhuman Mail'
  })
  await waitFor(() => expect(button.disabled).toBe(false))
  const pending = Promise.withResolvers<void>()
  invoke.mockReturnValueOnce(pending.promise)
  fireEvent.click(button)
  expect(button.disabled).toBe(true)
  fireEvent.click(button)
  expect(invoke.mock.calls.filter(([method]) => method === 'extensions.run')).toHaveLength(1)
  await act(async () => pending.reject(new Error('Extension unavailable')))
  await waitFor(() => expect(button.disabled).toBe(false))
  fireEvent.click(button)
  await waitFor(() => expect(savedTabs.mock.lastCall?.[0].tabs).toHaveLength(2))
  expect(savedTabs.mock.lastCall?.[0].tabs[1].url).toBe('https://mail.superhuman.com/')
})

it('reloads a failed Mail tab after worker recovery and keeps its account URL', async () => {
  mail = true
  const url = 'https://mail.superhuman.com/account/active#inbox'
  const { panel, savedTabs } = setup({
    activeTabId: 'tab',
    tabs: [{ id: 'tab', url, title: 'Mail' }]
  })
  const button = await panel.findByRole<HTMLButtonElement>('button', {
    name: 'Open Superhuman Mail'
  })
  await waitFor(() => expect(button.disabled).toBe(false))
  const original = invoke.getMockImplementation()!
  invoke.mockImplementation((method, args) =>
    method === 'extensions.run'
      ? Promise.resolve({ launchUrl: 'https://mail.superhuman.com/', reload: true })
      : original(method, args)
  )
  fireEvent.click(button)
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith('view.reload', ['task-view', undefined, 'panel'])
  )
  expect(invoke.mock.calls.some(([name]) => name === 'view.navigate')).toBe(false)
  expect(invoke.mock.calls.filter(([name]) => name === 'view.create')).toHaveLength(1)
  for (const [state] of savedTabs.mock.calls) expect(state.tabs[0].url).toBe(url)
})
