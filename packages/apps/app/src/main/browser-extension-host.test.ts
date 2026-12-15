import { EventEmitter } from 'node:events'
import type { BrowserWindow, Session } from 'electron'
import { expect, it, vi } from 'vitest'
import { registerBrowserHostIpc, type BrowserHostImpl } from './browser-host-ipc'
import { BrowserViewManager, browserViewEvents } from './browser-view-manager'
import { createBrowserExtensionHost } from './browser-extension-host'

const fake = vi.hoisted(() => ({
  subscribe: vi.fn(),
  invoke: vi.fn(),
  steps: [] as string[],
  views: [] as Array<{ webContents: import('node:events').EventEmitter }>,
  windows: new Map<number, import('electron').BrowserWindow>()
}))

vi.mock('./task-windows', () => ({
  isAppWindowWebContents: (contents: { id: number }) => contents.id < 3
}))

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    app: { getPath: () => '/test/profile' },
    ipcMain: { on: fake.subscribe, handle: fake.invoke },
    BrowserWindow: {
      fromWebContents: (contents: { id: number }) => fake.windows.get(contents.id) ?? null
    },
    session: { fromPartition: () => ({}) },
    webContents: {},
    clipboard: {},
    Menu: {},
    shell: {},
    WebContentsView: class {
      closed = false
      bounds = { x: 0, y: 0, width: 1, height: 1 }
      webContents = Object.assign(new EventEmitter(), {
        id: 100,
        ipc: new EventEmitter(),
        debugger: new EventEmitter(),
        url: '',
        isDestroyed: () => this.closed,
        close: () => {
          this.closed = true
          this.webContents.emit('destroyed')
        },
        isLoading: () => false,
        getTitle: () => 'Test page',
        getURL: () => this.webContents.url,
        setWindowOpenHandler: vi.fn(),
        setVisualZoomLevelLimits: async () => {},
        focus: vi.fn(),
        navigationHistory: {
          goBack: vi.fn(),
          goForward: vi.fn(),
          canGoBack: () => true,
          canGoForward: () => false
        },
        loadURL: async (url: string) => {
          fake.steps.push(`load ${url}`)
          this.webContents.url = url
        },
        executeJavaScript: vi.fn(),
        openDevTools: vi.fn()
      })

      constructor(options: { webPreferences: { session: Session } }) {
        Object.assign(this.webContents, { session: options.webPreferences.session })
        fake.views.push(this)
      }

      getBounds() {
        return this.bounds
      }

      setBounds(bounds: typeof this.bounds) {
        this.bounds = bounds
      }
    }
  }
})

function renderer(id: number, zoom = 1) {
  return Object.assign(new EventEmitter(), {
    id,
    session: {},
    mainFrame: {},
    isDestroyed: () => false,
    getZoomFactor: () => zoom,
    getURL: () => 'file:///slayzone/index.html',
    send: vi.fn()
  })
}

function makeWindow(contents: ReturnType<typeof renderer>): BrowserWindow {
  const children: unknown[] = []
  const win = {
    isDestroyed: () => false,
    getContentBounds: () => ({ x: 0, y: 0, width: 800, height: 600 }),
    webContents: contents,
    contentView: {
      children,
      addChildView: (view: unknown) => {
        children.push(view)
        fake.steps.push('attach')
      },
      removeChildView: (view: unknown) => {
        const index = children.indexOf(view)
        if (index >= 0) children.splice(index, 1)
      }
    }
  } as unknown as BrowserWindow
  fake.windows.set(contents.id, win)
  return win
}

it('opens 1Password on the local task view owned by the requesting window', async () => {
  const primary = renderer(1, 1.5)
  const second = renderer(2)
  const win = makeWindow(primary)
  makeWindow(second)
  const localSession = { storagePath: '/test/profile/Partitions/browser-tabs' } as Session
  const views = new BrowserViewManager()
  views.setMainWindow(win)
  views.setSessionResolver((partition) =>
    partition === 'persist:browser-tabs' ? localSession : ({} as Session)
  )
  const taskOpts = {
    taskId: 'task',
    tabId: 'tab',
    url: 'https://example.test/a',
    bounds: { x: 0, y: 0, width: 1, height: 1 }
  }
  const onePassword = {
    status: vi.fn(async () => ({
      key: '1password' as const,
      name: '1Password',
      version: null,
      managed: false
    })),
    run: vi.fn(async () => {})
  }
  const impl = createBrowserExtensionHost({
    views,
    extensions: new Map([['1password', onePassword]]),
    changed: () => browserViewEvents.emit('extensions-changed', null)
  })
  registerBrowserHostIpc({
    impl: impl as BrowserHostImpl,
    viewEvents: browserViewEvents,
    webviewEvents: new EventEmitter()
  })
  const subscribe = fake.subscribe.mock.calls[0][1]
  const invoke = fake.invoke.mock.calls[0][1]
  const primaryEvent = { sender: primary, senderFrame: primary.mainFrame }
  const secondEvent = { sender: second, senderFrame: second.mainFrame }
  subscribe(primaryEvent)
  subscribe(secondEvent)
  expect(views.createView({ ...taskOpts, partition: 'persist:launch-browser' })).toBeNull()
  const id = views.createView(taskOpts)!
  expect(fake.views[0].webContents).toHaveProperty('session', localSession)
  expect(views.getWebContentsId(id)).toBe(100)
  expect(await invoke(primaryEvent, 'extensions.catalog', [])).toMatchObject([
    { key: '1password', version: null }
  ])
  expect(() =>
    invoke(primaryEvent, 'extensions.run', ['unknown', 'install', null, { x: 0, y: 0 }])
  ).toThrow(/unavailable/)
  const anchor = { x: 200, y: 40 }
  const open = ['1password', 'open', id, anchor]
  expect(() => invoke(secondEvent, 'extensions.run', open)).toThrow(/extension/i)
  expect(() => invoke({ sender: primary, senderFrame: {} }, 'extensions.run', open)).toThrow(
    'app frame'
  )
  expect(() => invoke({ sender: fake.views[0].webContents }, 'extensions.run', open)).toThrow(
    'app renderer'
  )
  expect(() =>
    invoke(primaryEvent, 'extensions.run', ['1password', 'unknown', id, anchor])
  ).toThrow(/extension/i)
  await invoke(primaryEvent, 'extensions.run', open)
  expect(onePassword.run).toHaveBeenCalledOnce()
  expect(onePassword.run).toHaveBeenCalledWith('open', win, fake.views[0].webContents, {
    x: 300,
    y: 60
  })
  const remote = views.createView({
    ...taskOpts,
    partition: 'browser-tabs-isolated',
    tabId: 'remote'
  })
  expect(() =>
    invoke(primaryEvent, 'extensions.run', ['1password', 'open', remote, anchor])
  ).toThrow(/extension/i)
  const extensionTab = views.createTabForExtension({ url: 'https://example.test/open-and-fill' })
  const opening = primary.send.mock.calls.at(-1)?.[2]
  expect(opening).toMatchObject({ type: 'new-tab-request', viewId: id, taskId: 'task' })
  views.createView({ ...taskOpts, tabId: opening.tabId, url: opening.url })
  await expect(extensionTab).resolves.toEqual([fake.views.at(-1)!.webContents, win])
  await invoke(primaryEvent, 'extensions.run', ['1password', 'install', null, anchor])
  for (const window of [primary, second]) {
    expect(window.send).toHaveBeenCalledWith('browser-host:event', 'extensions-changed', null)
  }
})
