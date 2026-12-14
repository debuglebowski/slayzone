import { EventEmitter } from 'node:events'
import type { BrowserWindow, Session, WebContents } from 'electron'
import { expect, it, vi } from 'vitest'
import { registerBrowserHostIpc, type BrowserHostImpl } from './browser-host-ipc'
import { BrowserViewManager, browserViewEvents } from './browser-view-manager'
import { registerHumanSignInSession } from './human-sign-in-context'
import { createLaunchBrowserHost } from './launch-browser-host'

const fake = vi.hoisted(() => ({
  subscribe: vi.fn(),
  invoke: vi.fn(),
  steps: [] as string[],
  views: [] as Array<{ webContents: import('node:events').EventEmitter }>
}))

vi.mock('./task-windows', () => ({
  isAppWindowWebContents: (contents: { id: number }) => contents.id < 3
}))

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    app: { getPath: () => '/test/profile' },
    ipcMain: { on: fake.subscribe, handle: fake.invoke },
    session: { fromPartition: () => ({}) },
    webContents: {},
    clipboard: {},
    Menu: {},
    shell: {},
    WebContentsView: class {
      bounds = { x: 0, y: 0, width: 1, height: 1 }
      webContents = Object.assign(new EventEmitter(), {
        id: 100,
        ipc: new EventEmitter(),
        debugger: new EventEmitter(),
        url: '',
        isDestroyed: () => false,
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

function renderer(id: number) {
  return Object.assign(new EventEmitter(), {
    id,
    session: {},
    mainFrame: {},
    isDestroyed: () => false,
    getURL: () => 'file:///slayzone/index.html',
    send: vi.fn()
  })
}

it('allows only primary renderer launch navigation while ordinary views refuse the protected session', async () => {
  const primary = renderer(1)
  const second = renderer(2)
  const children: unknown[] = []
  const win = {
    isDestroyed: () => false,
    getContentBounds: () => ({ x: 0, y: 0, width: 800, height: 600 }),
    webContents: primary,
    contentView: {
      children,
      addChildView: (view: unknown) => {
        children.push(view)
        fake.steps.push('attach')
      }
    }
  } as unknown as BrowserWindow
  const protectedSession = { storagePath: '/test/profile/Partitions/launch-browser' } as Session
  registerHumanSignInSession(protectedSession)

  const tasks = new BrowserViewManager()
  tasks.setMainWindow(win)
  tasks.setSessionResolver(() => protectedSession)
  const launchEvents = new EventEmitter()
  const launch = new BrowserViewManager({
    getSession: () => protectedSession,
    events: launchEvents
  })
  launch.setMainWindow(win)
  const taskOpts = {
    taskId: 'task',
    tabId: 'tab',
    url: 'https://example.test/a',
    bounds: { x: 0, y: 0, width: 1, height: 1 }
  }
  const onePassword = {
    status: vi.fn(() => ({ version: null })),
    run: vi.fn(async () => ({ version: '8.12.48.25' }))
  }
  const impl: Partial<BrowserHostImpl> = {
    ...createLaunchBrowserHost({
      views: launch,
      ready: () => true,
      takeUrls: () => [taskOpts.url],
      onePassword
    }),
    'view.create': (_sender: WebContents, opts: typeof taskOpts) => tasks.createView(opts),
    'view.getWebContentsId': (_sender: WebContents, id: string) => tasks.getWebContentsId(id),
    'view.executeJs': (_sender: WebContents, id: string, code: string) => tasks.executeJs(id, code),
    'view.openDevTools': (_sender: WebContents, id: string, mode) => tasks.openDevTools(id, mode),
    'view.list': () => tasks.listViews(),
    'view.stateSnapshots': () => tasks.getAllStateSnapshots()
  }
  const notifyUrls = registerBrowserHostIpc({
    impl: impl as BrowserHostImpl,
    viewEvents: browserViewEvents,
    launchEvents,
    primaryRenderer: () => primary as unknown as WebContents,
    webviewEvents: new EventEmitter()
  })
  const subscribe = fake.subscribe.mock.calls[0][1]
  const invoke = fake.invoke.mock.calls[0][1]
  const primaryEvent = { sender: primary, senderFrame: primary.mainFrame }
  const secondEvent = { sender: second, senderFrame: second.mainFrame }
  subscribe(primaryEvent)
  subscribe(secondEvent)

  expect(
    invoke(primaryEvent, 'view.create', [{ ...taskOpts, partition: 'persist:launch-browser' }])
  ).toBeNull()
  expect(invoke(primaryEvent, 'view.create', [taskOpts])).toBeNull()
  expect(() => invoke(secondEvent, 'launch.create', ['launch-tab', taskOpts.url])).toThrow(
    'primary window'
  )
  expect(() => invoke({ sender: primary, senderFrame: {} }, 'launch.takeUrls', [])).toThrow(
    'primary window'
  )

  const id = invoke(primaryEvent, 'launch.create', ['launch-tab', taskOpts.url])
  expect(id).toEqual(expect.any(String))
  expect(fake.steps).toEqual(['attach', `load ${taskOpts.url}`])
  expect(fake.views[0].webContents).toHaveProperty('session', protectedSession)
  expect(() =>
    invoke({ sender: fake.views[0].webContents }, 'launch.navigate', [id, taskOpts.url])
  ).toThrow('app renderer')
  expect(invoke(primaryEvent, 'view.getWebContentsId', [id])).toBeNull()
  expect(invoke(primaryEvent, 'view.list', [])).toEqual([])
  expect(invoke(primaryEvent, 'view.stateSnapshots', [])).toEqual([])
  await expect(invoke(primaryEvent, 'view.executeJs', [id, '1'])).resolves.toBeUndefined()
  invoke(primaryEvent, 'view.openDevTools', [id, 'detach'])
  expect(fake.views[0].webContents).toHaveProperty('openDevTools.mock.calls', [])
  expect(tasks.getActiveWebContents()).toBeNull()

  const next = 'https://example.test/b?q=%26#fragment'
  invoke(primaryEvent, 'launch.navigate', [id, next])
  expect(fake.steps.at(-1)).toBe(`load ${next}`)
  expect(invoke(primaryEvent, 'launch.stateSnapshots', [])).toEqual([
    expect.objectContaining({ viewId: id, url: next })
  ])
  expect(() => invoke(secondEvent, 'launch.stateSnapshots', [])).toThrow('primary window')
  expect(invoke(primaryEvent, 'launch.onePasswordStatus', [])).toEqual({ version: null })
  expect(() => invoke(secondEvent, 'launch.onePassword', ['install', null, 0])).toThrow(
    'primary window'
  )
  expect(() =>
    invoke({ sender: fake.views[0].webContents }, 'launch.onePassword', ['open', id, 40])
  ).toThrow('app renderer')
  expect(() => invoke(primaryEvent, 'launch.onePassword', ['unknown', id, 40])).toThrow(
    /1Password/
  )
  await expect(invoke(primaryEvent, 'launch.onePassword', ['open', id, 40])).resolves.toEqual({
    version: '8.12.48.25'
  })
  expect(onePassword.run).toHaveBeenCalledOnce()
  expect(onePassword.run).toHaveBeenCalledWith(
    'open',
    win,
    fake.views[0].webContents,
    40
  )

  notifyUrls()
  fake.views[0].webContents.emit('did-navigate', {}, next)
  expect(primary.send).toHaveBeenCalledWith(
    'browser-host:event',
    'launch-urls-available',
    undefined
  )
  expect(primary.send).toHaveBeenCalledWith(
    'browser-host:event',
    'launch-event',
    expect.objectContaining({ viewId: id, url: next })
  )
  const contents = fake.views[0].webContents as EventEmitter & {
    setWindowOpenHandler: ReturnType<typeof vi.fn>
  }
  const openPopup = contents.setWindowOpenHandler.mock.calls[0][0]
  expect(openPopup({ url: next, disposition: 'new-window', features: 'width=640' })).toEqual({
    action: 'deny'
  })
  expect(primary.send).toHaveBeenCalledWith(
    'browser-host:event',
    'launch-event',
    expect.objectContaining({ type: 'new-tab-request', viewId: id, url: next })
  )
  expect(second.send).not.toHaveBeenCalled()
})
