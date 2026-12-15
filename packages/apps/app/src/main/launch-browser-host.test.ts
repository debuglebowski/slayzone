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

it('scopes private views to the window opening them and keeps the task browser out of the private session', async () => {
  const primary = renderer(1)
  const second = renderer(2, 1.5)
  const win = makeWindow(primary)
  const secondWin = makeWindow(second)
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
      taskViews: tasks,
      onePassword
    }),
    'view.create': (_sender: WebContents, opts: typeof taskOpts) => tasks.createView(opts),
    'view.getWebContentsId': (_sender: WebContents, id: string) => tasks.getWebContentsId(id),
    'view.executeJs': (_sender: WebContents, id: string, code: string) => tasks.executeJs(id, code),
    'view.openDevTools': (_sender: WebContents, id: string, mode) => tasks.openDevTools(id, mode),
    'view.list': () => tasks.listViews(),
    'view.stateSnapshots': () => tasks.getAllStateSnapshots()
  }
  registerBrowserHostIpc({
    impl: impl as BrowserHostImpl,
    viewEvents: browserViewEvents,
    launchEvents,
    launchOwner: (viewId) => launch.getViewOwner(viewId),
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
  expect(() =>
    invoke({ sender: primary, senderFrame: {} }, 'launch.create', ['subframe', taskOpts.url])
  ).toThrow('app frame')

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
  expect(invoke(secondEvent, 'launch.stateSnapshots', [])).toEqual([])
  invoke(secondEvent, 'launch.navigate', [id, 'https://other.example.test/'])
  invoke(secondEvent, 'launch.destroy', [id])
  expect(launch.getUrl(id)).toBe(next)
  expect(invoke(primaryEvent, 'launch.onePasswordStatus', [])).toEqual({ version: null })
  const anchor = { x: 200, y: 40 }
  expect(() => invoke(secondEvent, 'launch.onePassword', ['open', id, anchor])).toThrow(
    'Invalid 1Password toolbar request.'
  )
  expect(() =>
    invoke({ sender: fake.views[0].webContents }, 'launch.onePassword', ['open', id, anchor])
  ).toThrow('app renderer')
  expect(() => invoke(primaryEvent, 'launch.onePassword', ['unknown', id, anchor])).toThrow(
    /1Password/
  )
  await expect(invoke(primaryEvent, 'launch.onePassword', ['open', id, anchor])).resolves.toEqual({
    version: '8.12.48.25'
  })
  expect(onePassword.run).toHaveBeenCalledOnce()
  expect(onePassword.run).toHaveBeenCalledWith('open', win, fake.views[0].webContents, anchor)
  expect(invoke(primaryEvent, 'onePassword.available', [])).toBe(true)
  expect(invoke(primaryEvent, 'onePassword.signInUrl', [id])).toBeNull()
  tasks.setSessionResolver(() => ({}) as Session)
  const taskViewId = tasks.createView(taskOpts)
  if (!taskViewId) throw new Error('Could not create the task browser view')
  // The Browser panel hides its native view while the menu overlaps it.
  tasks.setVisible(taskViewId, false)
  expect(tasks.isViewNativelyVisible(taskViewId)).toBe(false)
  expect(invoke(secondEvent, 'onePassword.signInUrl', [taskViewId])).toBeNull()
  expect(() =>
    invoke({ sender: primary, senderFrame: {} }, 'onePassword.signInUrl', [taskViewId])
  ).toThrow('app frame')
  expect(invoke(primaryEvent, 'onePassword.signInUrl', [taskViewId])).toBe(taskOpts.url)
  tasks.navigate(taskViewId, 'http://example.test/')
  expect(invoke(primaryEvent, 'onePassword.signInUrl', [taskViewId])).toBeNull()
  tasks.navigate(taskViewId, 'https://name:password@example.test/')
  expect(invoke(primaryEvent, 'onePassword.signInUrl', [taskViewId])).toBeNull()

  fake.views[0].webContents.emit('did-navigate', {}, next)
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

  const secondTaskView = tasks.createView(taskOpts, secondWin)
  expect(invoke(secondEvent, 'onePassword.signInUrl', [secondTaskView])).toBe(taskOpts.url)
  const secondPrivateView = invoke(secondEvent, 'launch.create', ['second-tab', taskOpts.url])
  expect(launch.getViewOwner(secondPrivateView)).toBe(second)
  const secondContents = fake.views.at(-1)!.webContents
  expect(secondWin.contentView.children).toContain(fake.views.at(-1))
  expect(invoke(primaryEvent, 'launch.stateSnapshots', [])).toEqual([
    expect.objectContaining({ viewId: id })
  ])
  expect(invoke(secondEvent, 'launch.stateSnapshots', [])).toEqual([
    expect.objectContaining({ viewId: secondPrivateView })
  ])
  await expect(
    invoke(secondEvent, 'launch.onePassword', ['open', secondPrivateView, anchor])
  ).resolves.toEqual({
    version: '8.12.48.25'
  })
  expect(onePassword.run).toHaveBeenLastCalledWith('open', secondWin, secondContents, {
    x: 300,
    y: 60
  })
  primary.send.mockClear()
  secondContents.emit('did-navigate', {}, next)
  expect(second.send).toHaveBeenCalledWith(
    'browser-host:event',
    'launch-event',
    expect.objectContaining({ viewId: secondPrivateView, url: next })
  )
  expect(primary.send).not.toHaveBeenCalled()

  second.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
  expect(launch.getViewOwner(secondPrivateView)).toBe(second)
  second.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
  expect(launch.getViewOwner(secondPrivateView)).toBeNull()
  expect(launch.getViewOwner(id)).toBe(primary)
})
