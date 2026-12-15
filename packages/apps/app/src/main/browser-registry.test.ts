import { EventEmitter } from 'node:events'
import { afterEach, expect, test, vi } from 'vitest'

const electron = vi.hoisted(() => ({
  privateSession: { storagePath: '/fixture/private-profile/Partitions/human-sign-in' },
  hasSwitch: vi.fn((_name: string) => false),
  fromId: vi.fn()
}))

vi.mock('electron', () => ({
  app: {
    commandLine: { hasSwitch: electron.hasSwitch },
    on: () => {},
    getPath: () => '/fixture/private-profile'
  },
  session: { fromPartition: () => electron.privateSession },
  BrowserWindow: vi.fn(),
  webContents: { fromId: electron.fromId }
}))

import {
  browserCapturePng,
  browserExecJs,
  browserGetUrl,
  browserLoadUrl,
  clearBrowserRegistry,
  registerBrowserTab,
  setActiveBrowserTab,
  setBrowserNetworkPolicy,
  unregisterBrowserTab
} from './browser-registry'
import { createHumanSignInContext, registerHumanSignInSession } from './human-sign-in-context'
import { PanelNetworkPolicy } from './browser-panel-policy'
import { captureBrowserViewScreenshot } from './screenshot'

function contents(id: number, session: object = {}) {
  return Object.assign(new EventEmitter(), {
    id,
    session,
    isDestroyed: vi.fn(() => false),
    mainFrame: { executeJavaScript: vi.fn(async (_code: string): Promise<unknown> => 'ordinary') },
    capturePage: vi.fn(async () => ({
      isEmpty: () => false,
      toPNG: () => Buffer.from('fake PNG')
    })),
    loadURL: vi.fn(async (_url: string) => {}),
    getURL: vi.fn(() => 'https://ordinary.example.test/')
  })
}

afterEach(() => {
  clearBrowserRegistry()
  electron.fromId.mockReset()
})

test('ordinary automation still works and untrusted callers retain their session restriction', async () => {
  const normal = contents(1)
  const isolated = contents(2)
  electron.fromId.mockImplementation((id) => (id === 1 ? normal : isolated))
  setBrowserNetworkPolicy(new PanelNetworkPolicy(async () => ['8.8.8.8']), (wc) => wc.id === 2)
  registerBrowserTab('task', 'ordinary', normal.id)
  registerBrowserTab('task', 'isolated', isolated.id)
  setActiveBrowserTab('task', 'ordinary')

  await expect(browserGetUrl('task', null)).resolves.toBe(normal.getURL())
  await expect(browserExecJs('task', null, '1')).resolves.toBe('ordinary')
  await expect(
    browserLoadUrl('task', 'ordinary', 'https://next.example.test')
  ).resolves.toBeUndefined()
  await expect(browserCapturePng('task', null)).resolves.toEqual(
    new Uint8Array(Buffer.from('fake PNG'))
  )
  await expect(browserExecJs('task', 'ordinary', '1', { untrusted: true })).rejects.toThrow(
    /isolated/
  )
  await expect(browserExecJs('task', 'isolated', '1', { untrusted: true })).resolves.toBe(
    'ordinary'
  )
})

test('private contents cannot replace a registered tab or be read by ID or active selection', async () => {
  const context = createHumanSignInContext({ enabled: true })!
  const normal = contents(1)
  const privatePopup = contents(2, context.session)
  privatePopup.getURL.mockReturnValue('https://signin.example.test/private-marker')
  const nativeLaunch = contents(3, {
    storagePath: '/fixture/private-profile/Partitions/launch-browser'
  })
  electron.fromId.mockImplementation((id) =>
    id === 1 ? normal : id === 2 ? privatePopup : nativeLaunch
  )
  registerBrowserTab('task', 'ordinary', normal.id)
  setActiveBrowserTab('task', 'ordinary')

  for (const tabId of ['ordinary', 'private']) {
    expect(() => registerBrowserTab('task', tabId, privatePopup.id)).toThrow(/unavailable/i)
    expect(() => registerBrowserTab('task', tabId, nativeLaunch.id)).toThrow(/unavailable/i)
  }
  await expect(browserGetUrl('task', null)).resolves.toBe(normal.getURL())
  setActiveBrowserTab('task', 'private')
  for (const tabId of ['private', null]) {
    await expect(browserGetUrl('task', tabId)).resolves.toBeNull()
    await expect(browserExecJs('task', tabId, '1')).rejects.toThrow(/not available/i)
    await expect(browserLoadUrl('task', tabId, 'https://ordinary.example.test/')).rejects.toThrow(
      /not available/i
    )
    await expect(browserCapturePng('task', tabId)).rejects.toThrow(/not available/i)
  }
  const view = { getWebContentsId: () => privatePopup.id }
  await expect(captureBrowserViewScreenshot(view, 'guessed-view')).resolves.toEqual({
    success: false
  })
  await expect(
    captureBrowserViewScreenshot({ getWebContentsId: () => nativeLaunch.id }, 'guessed-view')
  ).resolves.toEqual({ success: false })
  expect(privatePopup.getURL).not.toHaveBeenCalled()
  expect(privatePopup.mainFrame.executeJavaScript).not.toHaveBeenCalled()
  expect(privatePopup.loadURL).not.toHaveBeenCalled()
  expect(privatePopup.capturePage).not.toHaveBeenCalled()
})

test('pending eval and capture drop their results when the original registration ends', async () => {
  const normal = contents(1)
  const evalResult = Promise.withResolvers<string>()
  const image = Promise.withResolvers<Awaited<ReturnType<typeof normal.capturePage>>>()
  normal.mainFrame.executeJavaScript.mockReturnValueOnce(evalResult.promise)
  normal.capturePage.mockReturnValueOnce(image.promise)
  electron.fromId.mockReturnValue(normal)
  registerBrowserTab('task', 'ordinary', normal.id)
  setActiveBrowserTab('task', 'ordinary')

  const evaluation = expect(browserExecJs('task', null, '1')).rejects.toThrow(/not available/i)
  const capture = expect(browserCapturePng('task', 'ordinary')).rejects.toThrow(/not available/i)
  unregisterBrowserTab('task', 'ordinary')
  registerBrowserTab('task', 'ordinary', normal.id)
  evalResult.resolve('stale')
  image.resolve({ isEmpty: () => false, toPNG: () => Buffer.from('stale') })
  await Promise.all([evaluation, capture])
})

test('ordinary launch-browser startup can register its session under CDP and Playwright', async () => {
  const launchSession = {
    storagePath: '/fixture/alternate-profile/Partitions/launch-browser'
  } as Electron.Session
  const launch = contents(1, launchSession)
  electron.fromId.mockReturnValue(launch)
  electron.hasSwitch.mockImplementation((name: string) => name === 'remote-debugging-port')
  vi.stubEnv('PLAYWRIGHT', '1')
  try {
    expect(() => registerHumanSignInSession(launchSession)).not.toThrow()
    expect(() => registerBrowserTab('task', 'launch', launch.id)).toThrow(/unavailable/i)
    setActiveBrowserTab('task', 'launch')
    await expect(browserExecJs('task', 'launch', '1')).rejects.toThrow(/not available/i)
    await expect(browserCapturePng('task', null, { untrusted: true })).rejects.toThrow(
      /not available/i
    )
    expect(launch.mainFrame.executeJavaScript).not.toHaveBeenCalled()
    expect(launch.capturePage).not.toHaveBeenCalled()
  } finally {
    electron.hasSwitch.mockReturnValue(false)
    vi.unstubAllEnvs()
  }
})

test('marking the original session private also drops a pending result from a stale registration', async () => {
  const session = {
    storagePath: '/fixture/other-profile/Partitions/launch-browser'
  } as Electron.Session
  const tab = contents(1, session)
  const result = Promise.withResolvers<string>()
  tab.mainFrame.executeJavaScript.mockReturnValueOnce(result.promise)
  electron.fromId.mockReturnValue(tab)
  registerBrowserTab('task', 'tab', tab.id)

  const evaluation = expect(browserExecJs('task', 'tab', '1')).rejects.toThrow(/not available/i)
  registerHumanSignInSession(session)
  result.resolve('private fixture')
  await evaluation
  await expect(browserGetUrl('task', 'tab')).resolves.toBeNull()
  expect(tab.getURL).not.toHaveBeenCalled()
})
