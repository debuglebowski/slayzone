import { expect, type ElectronApplication } from '@playwright/test'

/**
 * Waits until main sees a child frame of the app window as focused. The page's own
 * `document.activeElement` says IFRAME first: main hears of it by IPC, a little later.
 */
export async function waitForChildFrameFocus(app: ElectronApplication): Promise<void> {
  await expect
    .poll(
      async () => {
        const focused = await app.evaluate(({ BrowserWindow }) => {
          const win = BrowserWindow.getAllWindows().find((w) => {
            if (w.isDestroyed()) return false
            const url = w.webContents.getURL()
            return url !== '' && url !== 'about:blank' && !url.startsWith('data:')
          })
          if (!win) return 'no app window'
          const { focusedFrame, mainFrame } = win.webContents
          if (focusedFrame === null) return 'no frame'
          return focusedFrame === mainFrame ? 'the page itself' : 'a child frame'
        })
        if (focused === 'a child frame') return focused
        // What has the focus instead, for the failure message.
        const elements = await Promise.all(
          app
            .windows()
            .map((page) =>
              page
                .evaluate(() => document.activeElement?.outerHTML.slice(0, 200) ?? 'nothing')
                .catch(() => 'closed')
            )
        )
        return `${focused}; page focus: ${elements.join(' | ')}`
      },
      { message: 'main sees the preview frame focused' }
    )
    .toBe('a child frame')
}
