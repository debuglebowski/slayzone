import { open, realpath } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { BrowserWindow, dialog } from 'electron'
import type { ElectronChromeExtensions } from 'electron-chrome-extensions'
import { createVerifiedExtensionStore, ONE_PASSWORD_ID } from './verified-extension-store'
import type {
  BrowserExtensionKey,
  BrowserExtensionEntry,
  BrowserExtensionAction,
  BrowserExtensionResult,
  BrowserExtensionAnchor
} from '@slayzone/task-browser/shared'
import type { BrowserHostImpl } from './browser-host-ipc'
import type { BrowserViewManager } from './browser-view-manager'

interface ExtensionDefinition {
  key: BrowserExtensionKey
  id: string
  name: string
  launchUrl?: string
}

// Package identity and the toolbar action belong to main. The renderer can only
// request one of these keys, never supply a download URL or an extension path.
export const EXTENSION_CATALOG: readonly ExtensionDefinition[] = [
  { key: '1password', id: ONE_PASSWORD_ID, name: '1Password' },
  {
    key: 'superhuman',
    id: 'dcgcnpooblobhncpnddnhoendgbnglpn',
    name: 'Superhuman Mail',
    launchUrl: 'https://mail.superhuman.com/'
  }
]

interface BrowserExtension {
  status(): Promise<BrowserExtensionEntry>
  run(
    action: BrowserExtensionAction,
    window: BrowserWindow | null,
    tab: Electron.WebContents | null,
    anchor: BrowserExtensionAnchor
  ): Promise<BrowserExtensionResult>
}

export function createBrowserExtensionHost({
  views,
  extensions,
  changed
}: {
  views: BrowserViewManager
  extensions: ReadonlyMap<BrowserExtensionKey, BrowserExtension>
  changed(): void
}): Pick<BrowserHostImpl, 'extensions.catalog' | 'extensions.run'> {
  return {
    'extensions.catalog': () =>
      Promise.all(Array.from(extensions.values(), (extension) => extension.status())),
    'extensions.run': (sender, key, action, viewId, anchor) => {
      const extension = extensions.get(key)
      if (!extension) throw new Error('Browser extension unavailable.')
      if (
        !['install', 'open', 'remove', 'update'].includes(action) ||
        (viewId !== null && typeof viewId !== 'string') ||
        !Number.isFinite(anchor?.x) ||
        !Number.isFinite(anchor?.y)
      ) {
        throw new Error('Invalid extension request.')
      }
      const target = viewId === null ? null : views.getExtensionTab(viewId)
      if (action === 'open' && target?.window.webContents !== sender) {
        throw new Error('Open a local browser tab to use this extension.')
      }
      const zoom = sender.getZoomFactor()
      const request = extension.run(
        action,
        BrowserWindow.fromWebContents(sender),
        target?.tab ?? null,
        { x: anchor.x * zoom, y: anchor.y * zoom }
      )
      return action === 'open' ? request : request.finally(changed)
    }
  }
}

// Send a small packaged PNG to the renderer across the session boundary.
// An imported manifest may point outside the extension, including through a symlink.
async function extensionIcon(ext: Electron.Extension) {
  const icons = ext.manifest?.icons
  const path = icons?.[48] ?? icons?.[32] ?? icons?.[16] ?? icons?.[128]
  if (typeof path !== 'string' || !path.toLowerCase().endsWith('.png')) return
  try {
    const root = await realpath(ext.path)
    const file = await realpath(join(root, path))
    if (!file.startsWith(root + sep)) return
    const handle = await open(file, 'r')
    try {
      const stat = await handle.stat()
      if (!stat.isFile() || stat.size > 256 * 1024) return
      const png = await handle.readFile()
      if (!png.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return
      return 'data:image/png;base64,' + png.toString('base64')
    } finally {
      await handle.close()
    }
  } catch {
    return undefined
  }
}

export function activateExtensionAction(
  extensionId: string,
  session: Electron.Session,
  extensions: ElectronChromeExtensions,
  win: BrowserWindow,
  tab: Electron.WebContents,
  anchor?: BrowserExtensionAnchor
): void {
  if (!session.extensions.getExtension(extensionId)) throw new Error('Install the extension first.')
  if (tab.isDestroyed() || tab.session !== session)
    throw new Error('This tab cannot use browser extensions.')
  // The pinned shim exposes action activation through this internal frame API.
  const browserAction = (
    extensions as unknown as {
      api?: { browserAction?: { activate: (event: object, details: object) => void } }
    }
  ).api?.browserAction
  if (!browserAction) throw new Error('The extension action API is unavailable.')
  const { width, height } = win.getContentBounds()
  extensions.selectTab(tab)
  browserAction.activate(
    { type: 'frame', sender: tab },
    {
      eventType: 'click',
      extensionId,
      tabId: tab.id,
      anchorRect: {
        x: Math.min(width, Math.max(0, anchor?.x ?? width - 16)),
        y: Math.min(height, Math.max(0, anchor?.y ?? 0)),
        width: 0,
        height: 0
      }
    }
  )
}

// Electron resolves loadExtension before Chromium finishes registering its worker.
// Repeated rejection means the worker is unavailable. A slow start, by itself,
// isn't a reason to unload a working extension.
async function startWorker(session: Electron.Session, id: string, attempts: number) {
  const scope = `chrome-extension://${id}/`
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('Extension startup timed out. Try opening Mail again.')),
      8000
    )
  })
  try {
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (attempt) {
        const delay = Math.min(100 * 2 ** (attempt - 1), 800)
        await Promise.race([new Promise((resolve) => setTimeout(resolve, delay)), deadline])
      }
      const started = session.serviceWorkers.startWorkerForScope(scope).then(
        () => true,
        () => false
      )
      if (await Promise.race([started, deadline])) return true
    }
    return false
  } finally {
    clearTimeout(timer)
  }
}

/** Reuse the local browser's existing extension host, including its tab and window hooks. */
export async function initializeBrowserExtension(
  definition: ExtensionDefinition,
  session: Electron.Session,
  extensions: ElectronChromeExtensions,
  verifiedPath: string,
  removeExternal: () => Promise<void>,
  views: Pick<BrowserViewManager, 'createTabForExtension'>
) {
  const { id: extensionId, key, name, launchUrl } = definition
  const store = createVerifiedExtensionStore(
    session.extensions,
    verifiedPath,
    process.versions.chrome,
    extensionId
  )
  const installed = () => session.extensions.getExtension(extensionId)
  let cached: { path: string; version: string; icon: Promise<string | undefined> } | undefined
  const status = async (): Promise<BrowserExtensionEntry> => {
    const ext = installed()
    if (!ext) return { key, name, version: null, managed: false }
    if (!cached || cached.path !== ext.path || cached.version !== ext.version) {
      cached = { path: ext.path, version: ext.version, icon: extensionIcon(ext) }
    }
    return { key, name, version: ext.version, managed: store.isLoaded(), icon: await cached.icon }
  }
  // A pre-existing Web Store install owns its own update and removal lifecycle.
  if (!installed()) {
    try {
      await store.restore()
    } catch (error) {
      console.warn('[browser extensions] Failed to restore the verified package', error)
    }
  }

  function openPopup(
    window: BrowserWindow,
    tab: Electron.WebContents,
    anchor: BrowserExtensionAnchor
  ) {
    // “Add an account” uses window.open. A native child would die with its
    // transient opener on blur. Use a normal tab registered with the extension.
    const bindLinks = (popup: {
      extensionId: string
      parent?: Electron.BaseWindow
      browserWindow?: BrowserWindow
      destroy(): void
    }) => {
      if (popup.extensionId !== extensionId || popup.parent !== window) return
      popup.browserWindow?.webContents.setWindowOpenHandler(({ url, postBody }) => {
        if (!postBody && /^https:\/\//i.test(url) && !tab.isDestroyed() && !window.isDestroyed()) {
          const opening = views.createTabForExtension({ url, openerTabId: tab.id })
          // Let Electron finish handling window.open before closing its sender.
          setImmediate(() => {
            popup.destroy()
            if (!window.isDestroyed()) window.focus()
          })
          void opening.catch(() =>
            console.warn('[browser extensions] Unable to open the browser tab.')
          )
        }
        return { action: 'deny' }
      })
    }
    // The shim emits synchronously during activate. Toggling an existing popup
    // emits nothing, so never leave the invoking tab bound to the next click.
    extensions.once('browser-action-popup-created', bindLinks)
    try {
      activateExtensionAction(extensionId, session, extensions, window, tab, anchor)
    } finally {
      extensions.off('browser-action-popup-created', bindLinks)
    }
  }

  let busy = false
  let preparing: Promise<boolean> | undefined

  async function recoverWorker() {
    if (await startWorker(session, extensionId, 5)) return false
    await store.reload()
    if (!(await startWorker(session, extensionId, 9))) {
      throw new Error(`${name} could not start. Check for updates in Browser settings.`)
    }
    return true
  }

  function ensureWorker() {
    // The Web Store owns externally managed installs. Never unload one here.
    if (preparing) return preparing
    if (!launchUrl || !store.isLoaded()) return Promise.resolve(false)
    preparing = recoverWorker().finally(() => {
      preparing = undefined
    })
    return preparing
  }

  function prepareNavigation(url: string) {
    // The catalog URL includes the trailing slash. Only match the exact HTTPS origin.
    if (!launchUrl || !url.startsWith(launchUrl)) return
    if (busy) return preparing
    return ensureWorker()
  }

  async function remove() {
    if (preparing) await preparing.catch(() => false)
    const external = installed() && !store.isLoaded()
    await store.remove()
    if (external) await removeExternal()
  }

  return {
    status,
    remove,
    prepareNavigation,
    async run(
      action: BrowserExtensionAction,
      window: BrowserWindow | null,
      tab: Electron.WebContents | null,
      anchor: BrowserExtensionAnchor
    ): Promise<BrowserExtensionResult> {
      if (busy || (preparing && action !== 'open'))
        throw new Error(`${name} is already handling a request.`)
      if (!window || window.isDestroyed()) throw new Error('The browser window closed.')
      busy = true
      try {
        if (action === 'open') {
          if (!installed() || !tab || tab.isDestroyed() || tab.session !== session)
            throw new Error(`Open a local browser tab to use ${name}.`)
          // Only the source panel knows its own tabs, including parked inboxes.
          if (launchUrl) {
            const repaired = await ensureWorker()
            return repaired ? { launchUrl, reload: true } : { launchUrl }
          }
          openPopup(window, tab, anchor)
        } else if (action === 'install') {
          if (!installed()) await store.installOrUpdate()
        } else if (action === 'update') {
          if (!store.isLoaded()) throw new Error('This installation is managed elsewhere.')
          await store.installOrUpdate()
        } else if (action === 'remove') {
          const { response } = await dialog.showMessageBox(window, {
            type: 'question',
            message: `Remove ${name} from SlayZone?`,
            buttons: ['Cancel', 'Remove'],
            defaultId: 0,
            cancelId: 0
          })
          if (response === 1) await remove()
        }
      } finally {
        busy = false
      }
    }
  }
}
