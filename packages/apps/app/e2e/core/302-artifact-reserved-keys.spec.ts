/**
 * ⇧Esc (Unfocus; in Slay Mode, out of the task) reaches the app from inside an artifact:
 * an HTML preview's frame, the markdown editor (ProseMirror), the code editor
 * (CodeMirror). A frame's keys never bubble into the window: main relays the app's ones
 * (`document-link-bridge.ts`). ⇧⌘X from a frame: 293.
 *
 * In a frame the key is main's `before-input-event` as it sees it (Playwright's CDP keys
 * skip it; `sendInputEvent` lands on the main frame), as 293 does.
 */
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import {
  test,
  expect,
  seed,
  resetApp,
  enableSlayModeLab,
  openTaskById,
  TEST_PROJECT_PATH
} from '../fixtures/electron'
import { shortcutKey } from '../fixtures/shortcuts'
import { waitForChildFrameFocus } from '../fixtures/frame-focus'
import { getMainSessionId, waitForPtySession } from '../fixtures/terminal'

const HTML = `<!DOCTYPE html><html><body>
  <div id="board" style="height:160px">click anywhere</div>
</body></html>`

/** ⇧Esc as main's `before-input-event` sees it with a child frame focused. */
async function shiftEscInFocusedFrame(app: ElectronApplication): Promise<boolean> {
  await waitForChildFrameFocus(app)
  return app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) => {
      if (w.isDestroyed()) return false
      const url = w.webContents.getURL()
      return url !== '' && url !== 'about:blank' && !url.startsWith('data:')
    })
    if (!win) throw new Error('no app window')
    const wc = win.webContents
    if (wc.focusedFrame === wc.mainFrame) throw new Error('the preview lost focus')
    let prevented = false
    const event = { preventDefault: () => (prevented = true) }
    wc.emit('before-input-event', event, {
      type: 'keyDown',
      key: 'Escape',
      code: 'Escape',
      meta: false,
      control: false,
      shift: true,
      alt: false
    })
    return prevented
  })
}

/** ⇧Esc with focus in `kind`'s artifact. */
async function pressShiftEsc(app: ElectronApplication, page: Page, kind: Kind): Promise<void> {
  if (kind === 'html') expect(await shiftEscInFocusedFrame(app), 'main relays it').toBe(true)
  else await page.keyboard.press('Shift+Escape')
}

const bar = (page: Page) => page.getByTestId('unfocus-bar')
const slayMode = (page: Page) => page.getByTestId('slay-mode')
const hostFocus = (page: Page) => page.evaluate(() => document.activeElement?.tagName ?? null)

type Kind = 'html' | 'md' | 'ts'
const TITLES: Record<Kind, string> = { html: 'board.html', md: 'notes.md', ts: 'code.ts' }

/** The visible artifacts panel under `root`, on `kind`'s artifact, focus put inside it. */
async function focusInside(page: Page, root: Locator, kind: Kind): Promise<void> {
  const artifacts = root.locator('[data-panel-id="artifacts"]:visible')
  await expect(artifacts).toBeVisible({ timeout: 8_000 })
  await artifacts
    .locator('[data-testid^="artifact-row-"]')
    .filter({ hasText: TITLES[kind] })
    .first()
    .click()
  if (kind === 'html') {
    const frame = artifacts.locator('iframe[title="HTML preview"]')
    await expect(frame).toBeVisible({ timeout: 8_000 })
    const board = frame.contentFrame().locator('#board')
    await expect(board).toBeVisible({ timeout: 8_000 })
    const box = (await board.boundingBox())!
    await page.mouse.click(box.x + 20, box.y + 20)
    await expect.poll(() => hostFocus(page)).toBe('IFRAME')
    return
  }
  const editable = artifacts.locator(kind === 'md' ? '.ProseMirror' : '.cm-content').first()
  await expect(editable).toBeVisible({ timeout: 8_000 })
  await editable.click()
  await expect(editable).toBeFocused()
}

test.describe('App keys from inside an artifact', () => {
  let taskId = ''

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    await enableSlayModeLab(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Artifact keys',
      color: '#22c55e',
      path: TEST_PROJECT_PATH
    })
    const t = await s.createTask({
      projectId: project.id,
      title: 'Artifact keys',
      status: 'in_progress',
      agentId: 'terminal'
    })
    taskId = t.id
    await s.updateTask({ id: taskId, acknowledged: false })
    await s.createArtifact({ taskId, title: TITLES.html, content: HTML })
    await s.createArtifact({ taskId, title: TITLES.md, content: '# Notes\n\nbody\n' })
    await s.createArtifact({ taskId, title: TITLES.ts, content: 'const a = 1\n' })
    await s.setSetting('slay-mode', JSON.stringify({ advance: 'manual' }))
    await s.refreshData()
    await openTaskById(mainWindow, taskId)
    await waitForPtySession(mainWindow, getMainSessionId(taskId))
    await mainWindow.keyboard.press('ControlOrMeta+Shift+A')
  })

  test.afterAll(async ({ mainWindow }) => {
    if (
      await slayMode(mainWindow)
        .isVisible()
        .catch(() => false)
    )
      await mainWindow.getByTestId('slay-mode-exit').click()
    await seed(mainWindow).setSetting('slay-mode', '{}')
  })

  for (const kind of ['html', 'md', 'ts'] as const) {
    test(`task view, ${kind}: ⇧Esc unfocuses`, async ({ electronApp, mainWindow }) => {
      await focusInside(mainWindow, mainWindow.locator('body'), kind)
      await pressShiftEsc(electronApp, mainWindow, kind)
      await expect(bar(mainWindow)).toBeVisible({ timeout: 3_000 })
      // A click ends it (not ⏎: that would put focus back in the artifact).
      await mainWindow.mouse.click(5, 300)
      await expect(bar(mainWindow)).toBeHidden()
    })
  }

  for (const kind of ['html', 'md', 'ts'] as const) {
    test(`Slay Mode, ${kind}: ⇧Esc leaves the task`, async ({ electronApp, mainWindow }) => {
      if (!(await slayMode(mainWindow).isVisible())) {
        await mainWindow.keyboard.press(shortcutKey('slay-mode'))
        await expect(slayMode(mainWindow)).toBeVisible()
        // The task panel alone, wide enough for the terminal and the artifact (295).
        for (const p of ['queue', 'agent']) {
          const toggle = mainWindow.getByTestId(`slay-mode-toggle-${p}`)
          if ((await toggle.getAttribute('aria-pressed')) === 'true') await toggle.click()
          await expect(toggle).toHaveAttribute('aria-pressed', 'false')
        }
      }
      const task = mainWindow.getByTestId('slay-mode-task')
      await expect(task).toHaveAttribute('data-task-id', taskId, { timeout: 8_000 })
      await focusInside(mainWindow, task, kind)
      await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'task')
      await pressShiftEsc(electronApp, mainWindow, kind)
      await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'control', {
        timeout: 3_000
      })
      await expect.poll(() => hostFocus(mainWindow)).not.toBe('IFRAME')
    })
  }
})
