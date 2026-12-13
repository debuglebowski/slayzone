/**
 * Slay Mode: a press anywhere outside the task leaves it, as ⇧Esc does — the keys back to
 * Slay Mode, focus out of the task (its terminal, an HTML artifact's frame, a browser
 * view). The queue panel, the background, the header's counts, a toggle (which still
 * toggles), the menu (which still opens). A press in the task keeps the keys there.
 *
 * Every case ends on the sentinel: ? opens the shortcuts only while the keys are
 * Slay Mode's (in the task, ? would be the terminal's).
 *
 * The header's empty stretches are the window's drag region, whose presses the OS keeps
 * for moving the window and never hands the page (a Playwright click there reaches it all
 * the same, so proves nothing alone). In the task they are not (`-webkit-app-region:
 * no-drag`, which also cancels the tab bar's drag region under Slay Mode): a click there
 * leaves the task, and the window drags again from them once out. Dragging the window by
 * another drag region leaves the task too: main tells the window as the drag starts (its
 * BrowserWindow's `will-move`, emitted here).
 */
import type { Locator, Page } from '@playwright/test'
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
import { getMainSessionId, waitForPtySession } from '../fixtures/terminal'

const slayMode = (page: Page) => page.getByTestId('slay-mode')
const taskPage = (page: Page) => page.getByTestId('slay-mode-task')
const shownTaskId = (page: Page) => taskPage(page).getAttribute('data-task-id')
const panel = (page: Page, p: string) => page.locator(`[data-panel-id="slay-mode:${p}"]`)
const term = (page: Page) => taskPage(page).locator('.xterm-helper-textarea')
const TOGGLE = shortcutKey('slay-mode')

/** A task's main session state: a plain shell settles at `idle` (waiting on you, queued). */
const mainState = (page: Page, taskId: string) =>
  page.evaluate(
    (id) =>
      (
        window as unknown as {
          __slayzone_terminalStateStore: { getState: () => { byId: Record<string, string> } }
        }
      ).__slayzone_terminalStateStore.getState().byId[id],
    getMainSessionId(taskId)
  )

const PREVIEW_HTML = `<!DOCTYPE html><html><body>
  <div id="board" style="height:160px">click anywhere</div>
</body></html>`

async function openSlayMode(page: Page): Promise<void> {
  if (!(await slayMode(page).isVisible())) {
    await page.keyboard.press(TOGGLE)
    await expect(slayMode(page)).toBeVisible()
  }
  await expect.poll(() => shownTaskId(page)).not.toBeNull()
  await expect(term(page)).toBeAttached({ timeout: 15_000 })
}

/** ⏎ from Slay Mode: the keys are the task's, focus on its terminal. */
async function intoTask(page: Page): Promise<void> {
  if ((await slayMode(page).getAttribute('data-mode')) === 'task') {
    await page.keyboard.press('Shift+Escape')
    await expect(slayMode(page)).toHaveAttribute('data-mode', 'control')
  }
  await slayMode(page).focus()
  await page.keyboard.press('Enter')
  await expect(slayMode(page)).toHaveAttribute('data-mode', 'task')
  await expect(term(page)).toBeFocused({ timeout: 15_000 })
}

/** The keys are Slay Mode's, wherever focus went: ? opens the shortcuts. */
async function keysAreSlayModes(page: Page): Promise<void> {
  await expect(slayMode(page)).toHaveAttribute('data-mode', 'control')
  await expect(term(page)).not.toBeFocused()
  // The pointer off whatever it pressed (a count's tip).
  await page.mouse.move(1, 1)
  await page.keyboard.press('?')
  await expect(page.getByTestId('slay-mode-keys')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('slay-mode-keys')).toBeHidden()
  await expect(slayMode(page)).toHaveAttribute('data-mode', 'control')
}

/** A real mouse press at a point of `el` (`dx`/`dy` from its top-left; negative: from the far edge). */
async function pressAt(page: Page, el: Locator, dx: number, dy: number): Promise<void> {
  const box = (await el.boundingBox())!
  await page.mouse.click(
    dx < 0 ? box.x + box.width + dx : box.x + dx,
    dy < 0 ? box.y + box.height + dy : box.y + dy
  )
}

test.describe('Slay Mode: a press outside the task leaves it', () => {
  let artifactTaskId = ''

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    await enableSlayModeLab(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Slay Press',
      color: '#22c55e',
      path: TEST_PROJECT_PATH
    })
    const ids: string[] = []
    for (const title of ['Press A', 'Press B']) {
      // A plain shell: its main session settles at `idle` (waiting on you).
      const t = await s.createTask({
        projectId: project.id,
        title,
        status: 'in_progress',
        agentId: 'terminal'
      })
      await s.updateTask({ id: t.id, acknowledged: false })
      ids.push(t.id)
    }
    artifactTaskId = ids[1]
    await s.createArtifact({ taskId: artifactTaskId, title: 'board.html', content: PREVIEW_HTML })
    // Manually: nothing here moves Slay Mode on by itself.
    await s.setSetting('slay-mode', JSON.stringify({ advance: 'manual' }))
    await s.refreshData()
    for (const id of ids) {
      await openTaskById(mainWindow, id)
      await waitForPtySession(mainWindow, getMainSessionId(id))
      await expect.poll(() => mainState(mainWindow, id), { timeout: 15_000 }).toBe('idle')
    }
    // The artifact task's page with its artifacts panel open on the preview: Slay Mode
    // shows the same page.
    await openTaskById(mainWindow, artifactTaskId)
    await mainWindow.keyboard.press('ControlOrMeta+Shift+A')
    const artifacts = mainWindow.locator('[data-panel-id="artifacts"]:visible')
    await expect(artifacts).toBeVisible({ timeout: 5_000 })
    await artifacts
      .locator('[data-testid^="artifact-row-"]')
      .filter({ hasText: 'board.html' })
      .first()
      .click()
    await expect(artifacts.locator('iframe[title="HTML preview"]')).toBeVisible({ timeout: 8_000 })
  })

  test.afterAll(async ({ mainWindow }) => {
    await mainWindow.keyboard.press('Escape').catch(() => undefined)
    if (
      await slayMode(mainWindow)
        .isVisible()
        .catch(() => false)
    )
      await mainWindow.getByTestId('slay-mode-exit').click()
    await seed(mainWindow).setSetting('slay-mode', '{}')
  })

  test('the queue panel, the background, the header’s counts', async ({ mainWindow }) => {
    await openSlayMode(mainWindow)
    const shown = await shownTaskId(mainWindow)

    // The queue panel, below its rows.
    await intoTask(mainWindow)
    await pressAt(mainWindow, panel(mainWindow, 'queue'), 20, -12)
    await keysAreSlayModes(mainWindow)

    // The background: Slay Mode's own margin under the panels.
    await intoTask(mainWindow)
    await pressAt(mainWindow, slayMode(mainWindow), 6, -6)
    await keysAreSlayModes(mainWindow)

    // The header's counts (no control: out of the drag region, they show tips).
    await intoTask(mainWindow)
    await pressAt(mainWindow, mainWindow.getByTestId('slay-mode-stats'), 4, 6)
    await keysAreSlayModes(mainWindow)

    // None of it moved Slay Mode on.
    expect(await shownTaskId(mainWindow)).toBe(shown)
  })

  test('a header control does its own thing and leaves the task too', async ({ mainWindow }) => {
    await openSlayMode(mainWindow)

    // The spotlight toggle: on, the keys Slay Mode's; off again.
    const spotlight = mainWindow.getByTestId('slay-mode-spotlight')
    await intoTask(mainWindow)
    await spotlight.click()
    await expect(slayMode(mainWindow)).toHaveAttribute('data-spotlight', '')
    await keysAreSlayModes(mainWindow)
    await spotlight.click()
    await expect(slayMode(mainWindow)).not.toHaveAttribute('data-spotlight', '')

    // The menu: open, the keys Slay Mode's once it closes.
    await intoTask(mainWindow)
    await mainWindow.getByTestId('slay-mode-menu').click()
    await expect(mainWindow.getByRole('menu')).toBeVisible()
    await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'control')
    await mainWindow.keyboard.press('Escape')
    await expect(mainWindow.getByRole('menu')).toBeHidden()
    await keysAreSlayModes(mainWindow)
  })

  test('the header’s empty stretches: no drag region in the task, a click there leaves it', async ({
    mainWindow
  }) => {
    await openSlayMode(mainWindow)
    const header = slayMode(mainWindow).locator('header').first()
    const region = () =>
      header.evaluate((el) => getComputedStyle(el).getPropertyValue('-webkit-app-region'))
    expect(await region()).toBe('drag')
    await intoTask(mainWindow)
    expect(await region()).toBe('no-drag')
    // Its middle: between the counts and the right side's buttons, nothing there.
    const stats = (await mainWindow.getByTestId('slay-mode-stats').boundingBox())!
    const box = (await header.boundingBox())!
    await mainWindow.mouse.click(stats.x + stats.width + 12, box.y + 6)
    await keysAreSlayModes(mainWindow)
    expect(await region()).toBe('drag')
  })

  test('dragging the window (by the header’s drag region) leaves the task', async ({
    electronApp,
    mainWindow
  }) => {
    await openSlayMode(mainWindow)
    await intoTask(mainWindow)
    // The OS starting a drag of this window: `will-move` (Linux: `move`).
    const url = mainWindow.url()
    await electronApp.evaluate(({ BrowserWindow }, pageUrl) => {
      const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL() === pageUrl)
      win?.emit(process.platform === 'linux' ? 'move' : 'will-move', {})
    }, url)
    await keysAreSlayModes(mainWindow)
  })

  test('a press in the task keeps the keys there, in a menu its page opened too', async ({
    mainWindow
  }) => {
    await openSlayMode(mainWindow)
    await intoTask(mainWindow)
    await pressAt(mainWindow, taskPage(mainWindow).locator('.xterm').first(), 40, 40)
    await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'task')
    await expect(term(mainWindow)).toBeFocused()
    await mainWindow.waitForTimeout(200)
    await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'task')

    // The task's own menu: its popup lies outside Slay Mode in the DOM (a portal), yet a
    // press in it is in the task.
    await taskPage(mainWindow).getByTestId('task-menu').click()
    const menu = mainWindow.getByRole('menu')
    await expect(menu).toBeVisible()
    await pressAt(mainWindow, menu, 2, 2)
    await mainWindow.waitForTimeout(200)
    await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'task')
    await mainWindow.keyboard.press('Escape')
    await expect(menu).toBeHidden()
    await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'task')
  })

  test('out of an HTML artifact’s frame in the task', async ({ mainWindow }) => {
    await openSlayMode(mainWindow)
    // To it, whichever way it lies (two queued).
    for (const key of ['j', 'k']) {
      if ((await shownTaskId(mainWindow)) === artifactTaskId) break
      if ((await slayMode(mainWindow).getAttribute('data-mode')) === 'task')
        await mainWindow.keyboard.press('Shift+Escape')
      await slayMode(mainWindow).focus()
      await mainWindow.keyboard.press(key)
      await mainWindow.waitForTimeout(300)
    }
    await expect.poll(() => shownTaskId(mainWindow)).toBe(artifactTaskId)
    // The task panel alone, wide enough for the terminal and the artifact side by side.
    const hidden: string[] = []
    for (const p of ['queue', 'agent']) {
      const toggle = mainWindow.getByTestId(`slay-mode-toggle-${p}`)
      if ((await toggle.getAttribute('aria-pressed')) !== 'true') continue
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-pressed', 'false')
      hidden.push(p)
    }
    const preview = taskPage(mainWindow).locator('iframe[title="HTML preview"]')
    await expect(preview).toBeVisible({ timeout: 8_000 })
    const board = preview.contentFrame().locator('#board')
    await expect(board).toBeVisible({ timeout: 8_000 })
    const hostFocus = () => mainWindow.evaluate(() => document.activeElement?.tagName ?? null)
    const intoFrame = async (): Promise<void> => {
      const boardBox = (await board.boundingBox())!
      await mainWindow.mouse.click(boardBox.x + 20, boardBox.y + 20)
      await expect.poll(hostFocus).toBe('IFRAME')
      await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'task')
    }

    // A press in the frame (Slay Mode sees none): the task's keys, the frame focused.
    // Out: the background, then the header's counts. Focus leaves the frame each time.
    await intoFrame()
    await pressAt(mainWindow, slayMode(mainWindow), 6, -6)
    await expect.poll(hostFocus).not.toBe('IFRAME')
    await keysAreSlayModes(mainWindow)
    await intoFrame()
    await pressAt(mainWindow, mainWindow.getByTestId('slay-mode-stats'), 4, 6)
    await expect.poll(hostFocus).not.toBe('IFRAME')
    await keysAreSlayModes(mainWindow)

    for (const p of hidden) await mainWindow.getByTestId(`slay-mode-toggle-${p}`).click()
  })

  test('out of a browser view in the task; a frame outside the task taking the keys', async ({
    mainWindow
  }) => {
    await openSlayMode(mainWindow)
    await intoTask(mainWindow)
    await mainWindow.keyboard.press('Shift+Escape')
    await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'control')
    // A browser view taking the keyboard is never a DOM press: the app relays it as a
    // made-up focusin on its panel (useAppIpcListeners).
    const relay = (el: Locator) =>
      el.evaluate((n) => n.dispatchEvent(new FocusEvent('focusin', { bubbles: true })))
    await relay(taskPage(mainWindow).locator('[data-panel-id]').first())
    await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'task')
    await pressAt(mainWindow, slayMode(mainWindow), 6, -6)
    await keysAreSlayModes(mainWindow)

    // A page of its own outside the task (here the queue panel's) taking the keyboard —
    // no press Slay Mode sees — leaves the task too.
    await intoTask(mainWindow)
    await relay(panel(mainWindow, 'queue'))
    await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'control')
  })
})
