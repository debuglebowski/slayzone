import fs from 'node:fs'
import path from 'node:path'
import type { ElectronApplication, Locator, Page } from '@playwright/test'

/**
 * Design-check screenshots, opt-in: `E2E_SHOT_DIR=<dir>` writes `<dir>/<name>.png`;
 * unset, nothing happens (the window is never touched).
 *
 * Under Playwright the main window stays hidden (`present-window.ts`), and a hidden
 * window paints nothing, so a screenshot of it never resolves. The first shot shows it
 * inactive (no focus taken), and it stays shown for the rest of the worker: hidden
 * again, it stops painting and the next click never sees a stable element.
 */
export async function designShot(
  electronApp: ElectronApplication,
  target: Page | Locator,
  name: string
): Promise<void> {
  const dir = process.env.E2E_SHOT_DIR
  if (!dir) return
  fs.mkdirSync(dir, { recursive: true })
  // The window showing `target`'s page.
  const url = ('page' in target ? target.page() : target).url()
  await electronApp.evaluate(({ BrowserWindow }, url) => {
    const win = BrowserWindow.getAllWindows().find(
      (w) => !w.isDestroyed() && w.webContents.getURL() === url
    )
    if (win && !win.isVisible()) win.showInactive()
  }, url)
  // A panel sliding in is not the design: let running animations finish (at most 3 s).
  await ('page' in target ? target.page() : target)
    .waitForFunction(
      () => document.getAnimations().every((a) => a.playState !== 'running'),
      undefined,
      { timeout: 3_000 }
    )
    .catch(() => undefined)
  await target.screenshot({ path: path.join(dir, `${name}.png`) })
}
