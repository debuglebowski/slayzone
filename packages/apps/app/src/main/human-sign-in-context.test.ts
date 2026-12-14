import { EventEmitter } from 'node:events'
import { expect, test, vi } from 'vitest'

const electron = vi.hoisted(() => {
  const pilot = { storagePath: '/fixture/private-profile/Partitions/human-sign-in' }
  return {
    hasSwitch: vi.fn((_name: string) => false),
    on: vi.fn(),
    fromPartition: vi.fn((_partition: string) => pilot),
    makeWindow: vi.fn()
  }
})

vi.mock('electron', () => ({
  app: {
    commandLine: { hasSwitch: electron.hasSwitch },
    on: electron.on,
    getPath: () => '/fixture/private-profile'
  },
  session: { fromPartition: electron.fromPartition },
  BrowserWindow: class {
    constructor(options: unknown) {
      electron.makeWindow(options)
    }
  }
}))

import {
  createHumanSignInContext,
  humanSignInStorageRoots,
  isHumanSignInContents,
  isHumanSignInPartition,
  isHumanSignInSession,
  registerHumanSignInSession,
  resolveBrowserExtensionPartition
} from './human-sign-in-context'
import { isBrowserPanelPartition } from '@slayzone/task-browser/shared'

test('default-off and automation modes create no private session', () => {
  expect(createHumanSignInContext({ enabled: false })).toBeNull()
  for (const flag of ['remote-debugging-port', 'remote-debugging-pipe']) {
    electron.hasSwitch.mockImplementation((name: string) => name === flag)
    expect(() => createHumanSignInContext({ enabled: true })).toThrow(/remote debugging/i)
  }
  electron.hasSwitch.mockReturnValue(false)
  vi.stubEnv('PLAYWRIGHT', '1')
  try {
    expect(() => createHumanSignInContext({ enabled: true })).toThrow(/Playwright/i)
  } finally {
    vi.unstubAllEnvs()
  }
  expect(electron.fromPartition).not.toHaveBeenCalled()
})

test('private windows and web popups use the reserved session from creation', () => {
  const context = createHumanSignInContext({ enabled: true })!
  const partition = electron.fromPartition.mock.calls[0][0]
  expect(partition).toMatch(/^persist:/)
  expect(isBrowserPanelPartition(partition)).toBe(false)
  expect(createHumanSignInContext({ enabled: true })).toBe(context)

  context.createWindow({ width: 400, webPreferences: { nodeIntegration: true } })
  const preferences = {
    session: context.session,
    sandbox: true,
    nodeIntegration: false,
    contextIsolation: true,
    devTools: false,
    webviewTag: false
  }
  expect(electron.makeWindow).toHaveBeenCalledWith({ width: 400, webPreferences: preferences })

  const onCreated = electron.on.mock.calls.find(([event]) => event === 'web-contents-created')?.[1]
  const setWindowOpenHandler = vi.fn()
  const contents = Object.assign(new EventEmitter(), {
    session: context.session,
    setWindowOpenHandler
  })
  onCreated({}, contents)
  const contentsWithSession = { session: context.session }
  expect(context.owns(contentsWithSession)).toBe(true)
  expect(isHumanSignInContents(contentsWithSession)).toBe(true)
  expect(isHumanSignInContents({ session: {} as Electron.Session })).toBe(false)
  const open = setWindowOpenHandler.mock.calls[0][0]
  expect(open({ url: 'https://signin.example.test/' })).toEqual({
    action: 'allow',
    overrideBrowserWindowOptions: { webPreferences: preferences }
  })

  const preventDefault = vi.fn()
  contents.emit('will-attach-webview', { preventDefault })
  expect(preventDefault).toHaveBeenCalledOnce()
})

test('the future native launch partition is private even before explicit main-process registration', () => {
  expect(isHumanSignInPartition('persist:launch-browser')).toBe(true)
  expect(isHumanSignInPartition('persist:LAUNCH-BROWSER')).toBe(true)
  expect(isBrowserPanelPartition('persist:launch-browser')).toBe(false)
  expect(
    isHumanSignInSession({
      storagePath: '/fixture/private-profile/Partitions/launch-browser'
    } as Electron.Session)
  ).toBe(true)
  expect(
    isHumanSignInSession({
      storagePath: '/fixture/other-profile/Partitions/launch-browser'
    } as Electron.Session)
  ).toBe(false)
})

test('ordinary app file previews also exclude the separate macOS pilot profile', () => {
  expect(humanSignInStorageRoots()).toContain('/fixture/private-profile/Partitions/launch-browser')
  if (process.platform === 'darwin') {
    expect(humanSignInStorageRoots()).toContain('/fixture/private-profile/SlayZone 1Password Pilot')
  }
})

test('extension toolbar partition lookups preserve ordinary sessions and reject private ones', () => {
  const normalSession = { storagePath: '/fixture/private-profile/Partitions/browser-panel' }
  const protectedSession = { storagePath: '/fixture/private-profile/Partitions/user-browser' }
  registerHumanSignInSession(protectedSession as Electron.Session)

  electron.fromPartition.mockClear()
  for (const partition of ['persist:human-sign-in', 'persist:LAUNCH-BROWSER']) {
    expect(() => resolveBrowserExtensionPartition(partition)).toThrow(/private browser session/i)
  }
  expect(electron.fromPartition).not.toHaveBeenCalled()

  electron.fromPartition.mockReturnValueOnce(protectedSession)
  expect(() => resolveBrowserExtensionPartition('persist:user-browser')).toThrow(
    /private browser session/i
  )

  electron.fromPartition.mockReturnValueOnce(normalSession)
  expect(resolveBrowserExtensionPartition('persist:browser-panel')).toBe(normalSession)
})
