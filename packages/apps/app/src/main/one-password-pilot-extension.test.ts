import AdmZip from 'adm-zip'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createOnePasswordStore, ONE_PASSWORD_ID } from './one-password-pilot-extension'
import { initializeBrowserOnePassword } from './one-password-host'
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

function extensionHost() {
  let loaded: Electron.Extension | null = null
  return {
    getExtension: vi.fn(() => loaded),
    loadExtension: vi.fn(async (path: string): Promise<Electron.Extension> => {
      const manifest = JSON.parse(await readFile(join(path, 'manifest.json'), 'utf8'))
      expect(manifest.key).toBe('verified-key')
      loaded = {
        id: ONE_PASSWORD_ID,
        dynamicId: ONE_PASSWORD_ID,
        name: manifest.name,
        manifest,
        version: manifest.version,
        path,
        url: `chrome-extension://${ONE_PASSWORD_ID}/`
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
  const browser = await initializeBrowserOnePassword(session, shim, root, vi.fn(), {
    createTabForExtension: vi.fn()
  })
  const win = {
    isDestroyed: () => false,
    getContentBounds: () => ({ width: 900, height: 600 })
  } as Electron.BrowserWindow
  const tab = { id: 12, session, isDestroyed: () => false } as Electron.WebContents
  expect(browser.status().version).toBe('8.12.48.25')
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
  expect(browser.status().version).toBe('8.12.48.25')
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
    const browser = await initializeBrowserOnePassword(session, shim, root, vi.fn(), {
      createTabForExtension
    })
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
