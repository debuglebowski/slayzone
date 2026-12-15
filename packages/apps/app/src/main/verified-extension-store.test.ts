import AdmZip from 'adm-zip'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createVerifiedExtensionStore,
  createOnePasswordStore,
  ONE_PASSWORD_ID
} from './verified-extension-store'
import { initializeBrowserExtension, EXTENSION_CATALOG } from './browser-extension-host'
import type { ElectronChromeExtensions } from 'electron-chrome-extensions'
import { verifyWebStoreCrx } from './web-store-crx'

vi.mock('electron', () => ({ BrowserWindow: {}, dialog: {} }))

vi.mock('./web-store-crx', () => ({
  verifyWebStoreCrx: vi.fn((crx: Buffer) => {
    const version = crx.toString()
    if (version === 'invalid') throw new Error('Invalid package signature.')
    const zip = new AdmZip()
    zip.addFile(
      'manifest.json',
      Buffer.from(JSON.stringify({ name: 'Synthetic fixture', manifest_version: 3, version }))
    )
    return { archive: zip.toBuffer(), manifestKey: 'verified-key' }
  })
}))

const chromiumVersion = '156.0.8078.100'
let root: string
const request = vi.fn<typeof fetch>()

function extensionHost(id = ONE_PASSWORD_ID) {
  let loaded: Electron.Extension | null = null
  return {
    getExtension: vi.fn(() => loaded),
    loadExtension: vi.fn(async (path: string): Promise<Electron.Extension> => {
      const manifest = JSON.parse(await readFile(join(path, 'manifest.json'), 'utf8'))
      expect(manifest.key).toBe('verified-key')
      loaded = {
        id,
        dynamicId: id,
        name: manifest.name,
        manifest,
        version: manifest.version,
        path,
        url: `chrome-extension://${id}/`
      }
      return loaded
    }),
    removeExtension: vi.fn(() => {
      loaded = null
    })
  }
}

function download(version: string) {
  const response = new Response(version)
  Object.defineProperty(response, 'url', { value: 'https://clients2.googleusercontent.com/crx' })
  request.mockResolvedValueOnce(response)
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'slz-verified-extension-'))
  request.mockReset()
  vi.clearAllMocks()
  vi.stubGlobal('fetch', request)
})

afterEach(async () => {
  vi.unstubAllGlobals()
  await rm(root, { recursive: true, force: true })
})

describe('verified 1Password package lifecycle', () => {
  it('installs an authenticated package and re-verifies it on restart', async () => {
    const host = extensionHost()
    download('8.12.48.25')
    await createOnePasswordStore(host, root, chromiumVersion).installOrUpdate()
    expect(host.getExtension()?.version).toBe('8.12.48.25')
    const restarted = extensionHost()
    await createOnePasswordStore(restarted, root, chromiumVersion).restore()
    expect(restarted.getExtension()?.version).toBe('8.12.48.25')
    expect(verifyWebStoreCrx).toHaveBeenCalledTimes(2)
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('rejects a changed cached CRX before loading it at startup', async () => {
    download('8.12.48.25')
    await createOnePasswordStore(extensionHost(), root, chromiumVersion).installOrUpdate()
    await writeFile(join(root, ONE_PASSWORD_ID, 'verified.crx'), 'invalid')
    const restarted = extensionHost()
    await expect(
      createOnePasswordStore(restarted, root, chromiumVersion).restore()
    ).rejects.toThrow(/signature/)
    expect(restarted.loadExtension).not.toHaveBeenCalled()
  })

  it('rejects a bad download before loading or caching it', async () => {
    const host = extensionHost()
    const store = createOnePasswordStore(host, root, chromiumVersion)
    download('invalid')
    await expect(store.installOrUpdate()).rejects.toThrow(/signature/)
    await store.restore()
    expect(host.loadExtension).not.toHaveBeenCalled()
  })

  it('keeps the previous extension on a bad update and uses the Store version parameter', async () => {
    const host = extensionHost()
    const store = createOnePasswordStore(host, root, chromiumVersion)
    download('8.12.48.25')
    await store.installOrUpdate()
    download('invalid')
    await expect(store.installOrUpdate()).rejects.toThrow(/signature/)
    const updateUrl = new URL(String(request.mock.calls[1][0]))
    expect(updateUrl.searchParams.get('x')).toContain('v=8.12.48.25')
    expect(host.getExtension()?.version).toBe('8.12.48.25')
    expect(host.removeExtension).not.toHaveBeenCalled()
  })

  it('continues using the previous version if loading the verified update fails', async () => {
    const host = extensionHost()
    const store = createOnePasswordStore(host, root, chromiumVersion)
    download('8.12.48.25')
    await store.installOrUpdate()
    download('8.12.48.26')
    host.loadExtension.mockRejectedValueOnce(new Error('Load rejected'))
    await expect(store.installOrUpdate()).rejects.toThrow()
    expect(host.getExtension()?.version).toBe('8.12.48.25')
    const restarted = extensionHost()
    await createOnePasswordStore(restarted, root, chromiumVersion).restore()
    expect(restarted.getExtension()?.version).toBe('8.12.48.25')
  })

  it('restores a successful update and removes its cached package on uninstall', async () => {
    const host = extensionHost()
    const store = createOnePasswordStore(host, root, chromiumVersion)
    download('8.12.48.25')
    await store.installOrUpdate()
    download('8.12.48.26')
    await store.installOrUpdate()
    const restarted = extensionHost()
    const restartStore = createOnePasswordStore(restarted, root, chromiumVersion)
    await restartStore.restore()
    expect(restarted.getExtension()?.version).toBe('8.12.48.26')
    await restartStore.remove()
    await restartStore.restore()
    expect(restarted.getExtension()).toBeNull()
    expect(restarted.loadExtension).toHaveBeenCalledTimes(1)
  })

  it('handles a current version and refuses to replace it with an older release', async () => {
    const host = extensionHost()
    const store = createOnePasswordStore(host, root, chromiumVersion)
    download('8.12.48.25')
    await store.installOrUpdate()
    request.mockResolvedValueOnce(new Response(null, { status: 204 }))
    await store.installOrUpdate()
    download('8.12.48.24')
    await expect(store.installOrUpdate()).rejects.toThrow(/older/)
    expect(host.loadExtension).toHaveBeenCalledTimes(1)
  })

  it('never restores unpacked files from the earlier pilot', async () => {
    const legacy = join(root, ONE_PASSWORD_ID, '8.12.48.25_0')
    await mkdir(legacy, { recursive: true })
    await writeFile(join(legacy, 'manifest.json'), '{}')
    const host = extensionHost()
    await createOnePasswordStore(host, root, chromiumVersion).restore()
    expect(host.loadExtension).not.toHaveBeenCalled()
  })
})

it('restores a signed install into the regular browser and activates its existing tab', async () => {
  download('8.12.48.25')
  await createOnePasswordStore(extensionHost(), root, chromiumVersion).installOrUpdate()
  const extensions = extensionHost()
  const session = { extensions } as unknown as Electron.Session
  const activate = vi.fn()
  const selectTab = vi.fn()
  const shim = Object.assign(new EventEmitter(), {
    selectTab,
    api: { browserAction: { activate } }
  }) as unknown as ElectronChromeExtensions
  const browser = await initializeBrowserExtension(
    EXTENSION_CATALOG[0],
    session,
    shim,
    root,
    vi.fn(),
    {
      createTabForExtension: vi.fn()
    }
  )
  const win = {
    isDestroyed: () => false,
    getContentBounds: () => ({ width: 900, height: 600 })
  } as Electron.BrowserWindow
  const tab = { id: 12, session, isDestroyed: () => false } as Electron.WebContents
  expect((await browser.status()).version).toBe('8.12.48.25')
  await browser.run('open', win, tab, { x: 800, y: 40 })
  expect(selectTab).toHaveBeenCalledWith(tab)
  expect(activate).toHaveBeenCalledWith(
    { type: 'frame', sender: tab },
    {
      eventType: 'click',
      extensionId: ONE_PASSWORD_ID,
      tabId: 12,
      anchorRect: { x: 800, y: 40, width: 0, height: 0 }
    }
  )
  expect(request).toHaveBeenCalledTimes(1)
  // Chromium can unload a managed extension independently of the Settings dialog.
  extensions.removeExtension()
  download('8.12.48.25')
  await browser.run('install', win, null, { x: 0, y: 0 })
  expect((await browser.status()).version).toBe('8.12.48.25')
})

it.each(['signin/?auth-only=1', 'native/signin'])(
  'opens Add an account (%s) in the invoking panel even after the toolbar popup closes',
  async (path) => {
    const session = {
      extensions: { getExtension: () => ({ version: 'test' }) }
    } as unknown as Electron.Session
    const win = {
      isDestroyed: () => false,
      getContentBounds: () => ({ width: 900, height: 600 }),
      focus: vi.fn()
    } as unknown as Electron.BrowserWindow
    const tab = { id: 32, session, isDestroyed: () => false } as Electron.WebContents
    const setWindowOpenHandler = vi.fn()
    const popup = {
      extensionId: ONE_PASSWORD_ID,
      parent: win,
      browserWindow: { webContents: { setWindowOpenHandler, session } },
      destroy: vi.fn()
    }
    const shim = Object.assign(new EventEmitter(), {
      selectTab: vi.fn(),
      api: { browserAction: { activate: () => shim.emit('browser-action-popup-created', popup) } }
    }) as unknown as ElectronChromeExtensions
    const createTabForExtension = vi.fn().mockResolvedValue([tab, win])
    const browser = await initializeBrowserExtension(
      EXTENSION_CATALOG[0],
      session,
      shim,
      root,
      vi.fn(),
      {
        createTabForExtension
      }
    )
    await browser.run('open', win, tab, { x: 800, y: 40 })
    expect(setWindowOpenHandler).toHaveBeenCalledOnce()
    const open = setWindowOpenHandler.mock.calls[0][0]
    const url = 'https://start.1password.com/' + path
    for (const blocked of ['file:///tmp/test', 'javascript:void(0)', 'http://example.test/']) {
      expect(open({ url: blocked })).toEqual({ action: 'deny' })
    }
    expect(open({ url, postBody: {} })).toEqual({ action: 'deny' })
    expect(createTabForExtension).not.toHaveBeenCalled()
    expect(open({ url })).toEqual({ action: 'deny' })
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(createTabForExtension).toHaveBeenCalledExactlyOnceWith({ url, openerTabId: 32 })
    expect(popup.destroy).toHaveBeenCalledOnce()
    expect(shim.listenerCount('browser-action-popup-created')).toBe(0)
  }
)

it('verifies Superhuman independently and removes only its own cached package', async () => {
  const id = 'dcgcnpooblobhncpnddnhoendgbnglpn'
  const first = extensionHost()
  download('8.0')
  await createOnePasswordStore(first, root, chromiumVersion).installOrUpdate()
  const second = extensionHost(id)
  const store = createVerifiedExtensionStore(second, root, chromiumVersion, id)
  download('3.1')
  await store.installOrUpdate()
  expect(verifyWebStoreCrx).toHaveBeenLastCalledWith(expect.any(Buffer), id)
  expect(new URL(String(request.mock.calls[1][0])).searchParams.get('x')).toContain('id=' + id)
  expect(second.getExtension()?.id).toBe(id)
  await store.remove()
  expect(second.getExtension()).toBeNull()
  expect(first.getExtension()?.version).toBe('8.0')
  expect(await readFile(join(root, ONE_PASSWORD_ID, 'verified.crx'), 'utf8')).toBe('8.0')
})

it('rejects a package with a different loaded identity', async () => {
  const host = extensionHost()
  download('3.1')
  const store = createVerifiedExtensionStore(
    host,
    root,
    chromiumVersion,
    'dcgcnpooblobhncpnddnhoendgbnglpn'
  )
  await expect(store.installOrUpdate()).rejects.toThrow(/unexpected/)
  expect(host.getExtension()).toBeNull()
})

it('reuses an existing Superhuman install and opens Mail beside the requesting tab only', async () => {
  const definition = EXTENSION_CATALOG.find(({ key }) => key === 'superhuman')!
  const path = join(root, 'external')
  await mkdir(path)
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB', 'base64')
  await writeFile(join(path, 'icon.png'), png)
  const session = {
    extensions: {
      getExtension: () => ({
        id: definition.id,
        version: '3.1',
        path,
        manifest: { icons: { 48: 'icon.png' } }
      })
    }
  } as unknown as Electron.Session
  const views = { createTabForExtension: vi.fn() }
  const browser = await initializeBrowserExtension(
    definition,
    session,
    {} as ElectronChromeExtensions,
    root,
    vi.fn(),
    views
  )
  const win = { isDestroyed: () => false } as Electron.BrowserWindow
  const tab = { id: 42, session, isDestroyed: () => false } as Electron.WebContents
  const anchor = { x: 0, y: 0 }
  await browser.run('install', win, null, anchor)
  expect(request).not.toHaveBeenCalled()
  await expect(browser.run('update', win, null, anchor)).rejects.toThrow(/managed elsewhere/)
  await expect(
    browser.run(
      'open',
      win,
      { id: 43, isDestroyed: () => false, session: {} } as Electron.WebContents,
      anchor
    )
  ).rejects.toThrow(/local browser/)
  expect(await browser.run('open', win, tab, anchor)).toEqual({
    launchUrl: 'https://mail.superhuman.com/'
  })
  expect(views.createTabForExtension).not.toHaveBeenCalled()
  expect(await browser.status()).toMatchObject({
    managed: false,
    version: '3.1',
    icon: 'data:image/png;base64,' + png.toString('base64')
  })
})

it('does not expose icons through symlinks outside the package', async () => {
  const path = join(root, 'external')
  await mkdir(path)
  await writeFile(
    join(root, 'outside.png'),
    Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB', 'base64')
  )
  await symlink(join(root, 'outside.png'), join(path, 'icon.png'))
  const session = {
    extensions: {
      getExtension: () => ({ version: '1', path, manifest: { icons: { 48: 'icon.png' } } })
    }
  } as unknown as Electron.Session
  const extension = await initializeBrowserExtension(
    EXTENSION_CATALOG[0],
    session,
    {} as ElectronChromeExtensions,
    root,
    vi.fn(),
    { createTabForExtension: vi.fn() }
  )
  expect((await extension.status()).icon).toBeUndefined()
})

async function managedMail() {
  const definition = EXTENSION_CATALOG.find(({ key }) => key === 'superhuman')!
  const extensions = extensionHost(definition.id)
  const startWorkerForScope = vi.fn().mockResolvedValue({})
  const session = {
    extensions,
    serviceWorkers: { startWorkerForScope }
  } as unknown as Electron.Session
  const host = await initializeBrowserExtension(
    definition,
    session,
    {} as ElectronChromeExtensions,
    root,
    vi.fn(),
    { createTabForExtension: vi.fn() }
  )
  const win = { isDestroyed: () => false } as Electron.BrowserWindow
  const tab = { session, isDestroyed: () => false } as Electron.WebContents
  const anchor = { x: 0, y: 0 }
  download('3.1')
  await host.run('install', win, null, anchor)
  return {
    host,
    extensions,
    startWorkerForScope,
    definition,
    open: () => host.run('open', win, tab, anchor)
  }
}

it('repairs a missing Superhuman worker from signed bytes and reloads Mail only after recovery', async () => {
  const { open, extensions, startWorkerForScope, definition } = await managedMail()
  const original = extensions.getExtension()!.path
  startWorkerForScope.mockImplementation(async () => {
    if (extensions.getExtension()?.path === original)
      throw new Error('Failed to start service worker.')
    return {}
  })
  expect(await open()).toEqual({ launchUrl: definition.launchUrl, reload: true })
  expect(startWorkerForScope).toHaveBeenCalledWith(`chrome-extension://${definition.id}/`)
  expect(await open()).toEqual({ launchUrl: definition.launchUrl })
  expect(extensions.removeExtension).toHaveBeenCalledTimes(1)
  expect(verifyWebStoreCrx).toHaveBeenCalledTimes(2)
  expect(request).toHaveBeenCalledTimes(1)
})

it('allows initial worker registration to settle without replacing a healthy install', async () => {
  const { open, extensions, startWorkerForScope, definition } = await managedMail()
  startWorkerForScope.mockRejectedValueOnce(new Error('Worker registration pending'))
  expect(await open()).toEqual({ launchUrl: definition.launchUrl })
  expect(startWorkerForScope).toHaveBeenCalledTimes(2)
  expect(extensions.removeExtension).not.toHaveBeenCalled()
})

it('keeps the installed package when the cached Mail signature is invalid', async () => {
  const { open, extensions, startWorkerForScope, definition } = await managedMail()
  await writeFile(join(root, definition.id, 'verified.crx'), 'invalid')
  startWorkerForScope.mockRejectedValue(new Error('Missing'))
  await expect(open()).rejects.toThrow(/signature/)
  expect(extensions.removeExtension).not.toHaveBeenCalled()
})

it('checks direct Mail navigations once and ignores lookalike domains', async () => {
  const { host, startWorkerForScope } = await managedMail()
  await host.prepareNavigation('https://mail.superhuman.com.example.org/')
  await host.prepareNavigation('http://mail.superhuman.com/')
  expect(startWorkerForScope).not.toHaveBeenCalled()
  await Promise.all([
    host.prepareNavigation('https://mail.superhuman.com/account'),
    host.prepareNavigation('https://mail.superhuman.com/')
  ])
  expect(startWorkerForScope).toHaveBeenCalledOnce()
})

it('stops after one repair if the worker still cannot register', async () => {
  const { open, extensions, startWorkerForScope } = await managedMail()
  startWorkerForScope.mockRejectedValue(new Error('Missing'))
  await expect(open()).rejects.toThrow(/Superhuman Mail.*start/)
  expect(extensions.removeExtension).toHaveBeenCalledTimes(1)
}, 15000)

it('does not replace a slow worker when Electron has yet to answer', async () => {
  const { open, extensions, startWorkerForScope } = await managedMail()
  vi.useFakeTimers()
  try {
    startWorkerForScope.mockReturnValue(new Promise(() => {}))
    const result = expect(open()).rejects.toThrow(/timed out/)
    await vi.advanceTimersByTimeAsync(8000)
    await result
    expect(extensions.removeExtension).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

it('bounds the full worker check even when each attempt takes several seconds', async () => {
  const { open, extensions, startWorkerForScope } = await managedMail()
  vi.useFakeTimers()
  try {
    startWorkerForScope.mockImplementation(
      () =>
        new Promise((_, reject) => {
          setTimeout(() => reject(new Error('Missing')), 3000)
        })
    )
    const result = vi.fn()
    void open().catch(result)
    await vi.advanceTimersByTimeAsync(8100)
    expect(result).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringMatching(/timed out/) })
    )
    expect(extensions.removeExtension).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})
