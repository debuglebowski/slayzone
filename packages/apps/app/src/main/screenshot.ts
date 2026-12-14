import { app } from 'electron'
import { randomUUID } from 'crypto'
import { join } from 'path'
import { mkdirSync, writeFileSync } from 'fs'
import type { BrowserViewManager } from './browser-view-manager'
import {
  browserAccessibleContentsFromId,
  isBrowserAccessibleContents
} from './human-sign-in-context'

// The browser panel's camera button: capture a view on THIS device (its browser
// host's `view.captureToTempFile`) and write the PNG to this device's temp dir.
export async function captureBrowserViewScreenshot(
  browserViewManager: Pick<BrowserViewManager, 'getWebContentsId'>,
  viewId: string
): Promise<{ success: boolean; path?: string }> {
  const wcId = browserViewManager.getWebContentsId(viewId)
  if (wcId == null) return { success: false }
  const wc = browserAccessibleContentsFromId(wcId)
  if (!wc) return { success: false }

  try {
    const image = await wc.capturePage()
    if (
      !isBrowserAccessibleContents(wc) ||
      browserViewManager.getWebContentsId(viewId) !== wcId ||
      image.isEmpty()
    ) {
      return { success: false }
    }

    const dir = join(app.getPath('temp'), 'slayzone')
    mkdirSync(dir, { recursive: true })
    const filePath = join(dir, `${randomUUID()}.png`)
    writeFileSync(filePath, image.toPNG())
    return { success: true, path: filePath }
  } catch {
    return { success: false }
  }
}
