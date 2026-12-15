import { BrowserWindow, Menu, clipboard, dialog } from 'electron'
import { ElectronChromeExtensions } from 'electron-chrome-extensions'
import { activateExtensionAction } from './browser-extension-host'
import type { HumanSignInContext } from './human-sign-in-context'
import { createOnePasswordStore, ONE_PASSWORD_ID } from './verified-extension-store'

async function initializeOnePasswordBrowser(context: HumanSignInContext, extensionsPath: string) {
  const { session } = context
  const store = createOnePasswordStore(session.extensions, extensionsPath, process.versions.chrome)
  const windows = new Set<BrowserWindow>()
  let active: BrowserWindow | null = null

  function getActiveWindow(): BrowserWindow | null {
    if (active && !active.isDestroyed() && active.isVisible()) return active
    return [...windows].reverse().find((win) => !win.isDestroyed() && win.isVisible()) ?? null
  }

  async function createWindow(
    url = 'about:blank',
    options: Electron.BrowserWindowConstructorOptions = {},
    focused = true
  ): Promise<BrowserWindow> {
    const target = new URL(url)
    if (
      target.protocol !== 'https:' &&
      url !== 'about:blank' &&
      !(target.protocol === 'chrome-extension:' && target.host === ONE_PASSWORD_ID)
    ) {
      throw new Error('Private sign-in accepts HTTPS and official 1Password pages.')
    }
    const win = context.createWindow({
      title: '1Password',
      width: 1080,
      height: 760,
      ...options,
      show: false
    })
    windows.add(win)
    const contents = win.webContents
    win.on('focus', () => {
      active = win
      extensions.selectTab(contents)
    })
    win.once('closed', () => windows.delete(win))
    contents.on('context-menu', (_event, params) => {
      const menu = extensions.getContextMenuItems(contents, params)
      if (menu.length) Menu.buildFromTemplate(menu).popup({ window: win })
    })
    extensions.addTab(contents, win)
    try {
      if (url !== 'about:blank') await win.loadURL(url)
      if (focused && !win.isDestroyed()) win.show()
      return win
    } catch (error) {
      if (!win.isDestroyed()) win.destroy()
      throw error
    }
  }

  function trackedWindow(win: Electron.BaseWindow | undefined): win is BrowserWindow {
    return win instanceof BrowserWindow && windows.has(win) && !win.isDestroyed()
  }

  const extensions = new ElectronChromeExtensions({
    session,
    createTab: async (details) => {
      const win = await createWindow(details.url, {}, details.active ?? true)
      return [win.webContents, win]
    },
    selectTab: (tab, win) => {
      if (!context.owns(tab)) return
      if (trackedWindow(win) && win.isVisible()) win.focus()
    },
    removeTab: (tab, win) => {
      if (tab.isDestroyed() || !context.owns(tab)) return
      if (trackedWindow(win)) win.close()
    },
    createWindow: async (details) => {
      const urls = Array.isArray(details.url) ? details.url : [details.url]
      const win = await createWindow(
        urls[0],
        {
          width: details.width ?? 420,
          height: details.height ?? 640,
          ...(details.left !== undefined && details.top !== undefined
            ? { x: details.left, y: details.top }
            : {})
        },
        details.focused ?? true
      )
      for (const url of urls.slice(1)) await createWindow(url)
      return win
    },
    removeWindow: (win) => {
      if (trackedWindow(win)) win.close()
    },
    requestPermissions: async (extension, permissions) => {
      if (extension.id !== ONE_PASSWORD_ID) return false
      const { response } = await dialog.showMessageBox({
        type: 'question',
        message: 'Allow additional 1Password permissions?',
        detail: [...(permissions.permissions ?? []), ...(permissions.origins ?? [])].join('\n'),
        buttons: ['Deny', 'Allow'],
        defaultId: 0,
        cancelId: 0
      })
      return response === 1
    }
  })
  ElectronChromeExtensions.handleCRXProtocol(session)
  let restoreError: string | null = null
  try {
    await store.restore()
  } catch (error) {
    restoreError = error instanceof Error ? error.message : String(error)
  }

  async function removeOnePassword(): Promise<void> {
    await store.remove()
    restoreError = null
  }

  async function installOrUpdateOnePassword(): Promise<void> {
    await store.installOrUpdate()
    restoreError = null
  }

  async function open(): Promise<void> {
    const win = getActiveWindow() ?? (await createWindow())
    activateExtensionAction(ONE_PASSWORD_ID, session, extensions, win, win.webContents)
  }

  return {
    createWindow,
    status: () => ({ version: session.extensions.getExtension(ONE_PASSWORD_ID)?.version ?? null }),
    restoreError: () => restoreError,
    installOrUpdate: installOrUpdateOnePassword,
    remove: removeOnePassword,
    open
  }
}

export async function initializeOnePasswordPilot(
  context: HumanSignInContext,
  extensionsPath: string
): Promise<() => Promise<void>> {
  const browser = await initializeOnePasswordBrowser(context, extensionsPath)
  let managing = false

  async function openHttpsUrl(): Promise<void> {
    const url = URL.parse((await clipboard.readText()).trim())
    if (!url || url.protocol !== 'https:' || url.username || url.password) {
      throw new Error('Copy the HTTPS test site URL to the clipboard first.')
    }
    await browser.createWindow(url.href)
  }

  async function installOrUpdate(): Promise<void> {
    try {
      await browser.installOrUpdate()
    } catch (error) {
      await dialog.showMessageBox({
        type: 'error',
        message: 'Could not install or update 1Password.',
        detail: error instanceof Error ? error.message : String(error)
      })
    }
  }

  return async () => {
    if (managing) return
    managing = true
    try {
      const { version } = browser.status()
      const restoreError = browser.restoreError()
      const actions: { label: string; run: () => Promise<unknown> }[] = [
        { label: 'Open HTTPS URL from Clipboard', run: openHttpsUrl }
      ]
      if (version) {
        actions.push(
          { label: 'Open 1Password', run: browser.open },
          { label: 'Check for Update', run: installOrUpdate }
        )
      }
      if (version || restoreError) {
        actions.push({ label: 'Remove 1Password', run: browser.remove })
      }
      if (!version) {
        actions.push({ label: 'Install 1Password', run: installOrUpdate })
      }
      const { response } = await dialog.showMessageBox({
        type: 'none',
        message: 'Private Sign-In',
        detail:
          restoreError ??
          (version ? `1Password ${version}` : 'Install 1Password from the Chrome Web Store.'),
        buttons: ['Cancel', ...actions.map(({ label }) => label)],
        defaultId: 0,
        cancelId: 0
      })
      await actions[response - 1]?.run()
    } finally {
      managing = false
    }
  }
}
