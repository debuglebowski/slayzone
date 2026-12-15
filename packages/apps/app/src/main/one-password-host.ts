import { BrowserWindow, dialog } from 'electron'
import type { ElectronChromeExtensions } from 'electron-chrome-extensions'
import { createOnePasswordStore, ONE_PASSWORD_ID } from './one-password-pilot-extension'
import {
  type OnePasswordAction,
  type OnePasswordAnchor,
  type OnePasswordStatus
} from '@slayzone/task-browser/shared'
import type { BrowserHostImpl } from './browser-host-ipc'
import type { BrowserViewManager } from './browser-view-manager'

type OnePasswordHost = Pick<
  BrowserHostImpl,
  Extract<keyof BrowserHostImpl, `onePassword.${string}`>
>

/** Only the app window hosting the local tab can anchor its extension popup. */
export function createOnePasswordHost({
  views,
  onePassword,
  onOnePasswordStatus
}: {
  views: BrowserViewManager
  onOnePasswordStatus: (status: OnePasswordStatus) => void
  onePassword?: {
    status(): OnePasswordStatus
    run(
      action: OnePasswordAction,
      window: Electron.BrowserWindow | null,
      tab: Electron.WebContents | null,
      anchor: OnePasswordAnchor
    ): Promise<OnePasswordStatus>
  }
}): OnePasswordHost {
  return {
    'onePassword.status': () => onePassword?.status() ?? null,
    'onePassword.run': (sender, action, viewId, anchor) => {
      if (!onePassword) return null
      if (action !== 'install' && action !== 'open' && action !== 'manage') {
        throw new Error('Unknown 1Password action.')
      }
      if (
        (viewId !== null && typeof viewId !== 'string') ||
        !Number.isFinite(anchor?.x) ||
        !Number.isFinite(anchor?.y)
      ) {
        throw new Error('Invalid 1Password toolbar request.')
      }
      const target = viewId === null ? null : views.getExtensionTab(viewId)
      if (action === 'open' && target?.window.webContents !== sender) {
        throw new Error('Open a local browser tab to use 1Password.')
      }
      const zoom = sender.getZoomFactor()
      const request = onePassword.run(
        action,
        BrowserWindow.fromWebContents(sender),
        target?.tab ?? null,
        {
          x: anchor.x * zoom,
          y: anchor.y * zoom
        }
      )
      return action === 'open'
        ? request
        : request.then((status) => {
            onOnePasswordStatus(status)
            return status
          })
    }
  }
}

export function activateOnePassword(
  session: Electron.Session,
  extensions: ElectronChromeExtensions,
  win: BrowserWindow,
  tab: Electron.WebContents,
  anchor?: OnePasswordAnchor
): void {
  if (!session.extensions.getExtension(ONE_PASSWORD_ID)) throw new Error('Install 1Password first.')
  if (tab.isDestroyed() || tab.session !== session)
    throw new Error('This tab cannot use 1Password.')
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
      extensionId: ONE_PASSWORD_ID,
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

/** Reuse the local browser's existing extension host, including its tab and window hooks. */
export async function initializeBrowserOnePassword(
  session: Electron.Session,
  extensions: ElectronChromeExtensions,
  verifiedPath: string,
  removeExternal: () => Promise<void>,
  views: Pick<BrowserViewManager, 'createTabForExtension'>
) {
  const store = createOnePasswordStore(session.extensions, verifiedPath, process.versions.chrome)
  const installed = () => session.extensions.getExtension(ONE_PASSWORD_ID)
  const status = () => ({ version: installed()?.version ?? null })
  // A pre-existing Web Store install owns its own update and removal lifecycle.
  if (!installed()) {
    try {
      await store.restore()
    } catch (error) {
      console.warn('[1Password] Failed to restore the verified package', error)
    }
  }

  function openPopup(window: BrowserWindow, tab: Electron.WebContents, anchor: OnePasswordAnchor) {
    // “Add an account” uses window.open. A native child would die with its
    // transient opener on blur. Use a normal tab registered with the extension.
    const bindLinks = (popup: {
      extensionId: string
      parent?: Electron.BaseWindow
      browserWindow?: BrowserWindow
      destroy(): void
    }) => {
      if (popup.extensionId !== ONE_PASSWORD_ID || popup.parent !== window) return
      popup.browserWindow?.webContents.setWindowOpenHandler(({ url, postBody }) => {
        if (!postBody && /^https:\/\//i.test(url) && !tab.isDestroyed() && !window.isDestroyed()) {
          const opening = views.createTabForExtension({ url, openerTabId: tab.id })
          // Let Electron finish handling window.open before closing its sender.
          setImmediate(() => {
            popup.destroy()
            if (!window.isDestroyed()) window.focus()
          })
          void opening.catch(() => console.warn('[1Password] Unable to open the browser tab.'))
        }
        return { action: 'deny' }
      })
    }
    // The shim emits synchronously during activate. Toggling an existing popup
    // emits nothing, so never leave the invoking tab bound to the next click.
    extensions.once('browser-action-popup-created', bindLinks)
    try {
      activateOnePassword(session, extensions, window, tab, anchor)
    } finally {
      extensions.off('browser-action-popup-created', bindLinks)
    }
  }

  let busy = false
  async function remove() {
    const external = installed() && !store.isLoaded()
    await store.remove()
    if (external) await removeExternal()
  }

  return {
    status,
    remove,
    async run(
      action: OnePasswordAction,
      window: BrowserWindow | null,
      tab: Electron.WebContents | null,
      anchor: OnePasswordAnchor
    ) {
      if (busy) throw new Error('1Password is already handling a request.')
      if (!window || window.isDestroyed()) throw new Error('The browser window closed.')
      busy = true
      try {
        if (action === 'open') {
          if (!tab) throw new Error('Open a local browser tab to use 1Password.')
          openPopup(window, tab, anchor)
        } else if (action === 'install') {
          if (!installed()) await store.installOrUpdate()
        } else {
          const buttons = ['Done', 'Remove 1Password']
          if (store.isLoaded()) buttons.push('Check for Update')
          const { response } = await dialog.showMessageBox(window, {
            type: 'none',
            message: '1Password',
            detail: `Version ${status().version ?? 'unavailable'}`,
            buttons,
            defaultId: 0,
            cancelId: 0
          })
          if (response === 1) await remove()
          if (response === 2) await store.installOrUpdate()
        }
        return status()
      } finally {
        busy = false
      }
    }
  }
}
