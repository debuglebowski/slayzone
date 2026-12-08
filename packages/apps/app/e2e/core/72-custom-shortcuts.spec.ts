import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { formatKeysForDisplay } from '@slayzone/shortcuts'
import {
  test,
  expect,
  seed,
  goHome,
  resetApp,
  openTaskById,
  settingsView,
  TEST_PROJECT_PATH
} from '../fixtures/electron'
import { waitForPtySession } from '../fixtures/terminal'
import { shortcutKey } from '../fixtures/shortcuts'

const IS_MAC = process.platform === 'darwin'
const MOD = IS_MAC ? 'Meta' : 'Control'
const SEARCH_PLACEHOLDER = 'Search files, folders, commands, projects, and tasks...'
/** How long a key gets to (wrongly) do something before we call it inert. */
const SETTLE_MS = 600

// ── The Keyboard Shortcuts dialog ────────────────────────────────────────────────

const shortcutsDialog = (page: Page): Locator =>
  page.getByRole('dialog').filter({ hasText: 'Keyboard Shortcuts' })

async function openShortcuts(page: Page): Promise<Locator> {
  const dialog = shortcutsDialog(page)
  if (!(await dialog.isVisible())) {
    await page.locator('button[aria-label="Keyboard Shortcuts"]').first().click()
  }
  await expect(dialog).toBeVisible({ timeout: 5_000 })
  return dialog
}

async function closeShortcuts(page: Page): Promise<void> {
  const dialog = shortcutsDialog(page)
  if (!(await dialog.isVisible())) return
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden({ timeout: 5_000 })
}

/** The row of shortcut `label` (its label's parent), its group expanded first. */
async function shortcutRow(page: Page, group: string, label: string): Promise<Locator> {
  const dialog = await openShortcuts(page)
  const header = dialog.locator('button[data-state]').filter({ hasText: new RegExp(`^${group}$`) })
  if ((await header.getAttribute('data-state')) !== 'open') await header.click()
  await expect(header).toHaveAttribute('data-state', 'open')
  const labelSpan = dialog.locator(`span.text-sm:text-is("${label}")`).first()
  await expect(labelSpan).toBeVisible()
  return labelSpan.locator('..')
}

/** Click a row's binding and press `keys` while it records. Leaves the dialog open. */
async function recordCombo(page: Page, group: string, label: string, keys: string) {
  const row = await shortcutRow(page, group, label)
  await row.locator('span.cursor-pointer').first().click()
  await expect(page.getByText('Press keys...')).toBeVisible({ timeout: 2_000 })
  await page.keyboard.press(keys)
}

async function rebind(page: Page, group: string, label: string, keys: string): Promise<void> {
  await recordCombo(page, group, label, keys)
  await expect(page.getByText('Press keys...')).toBeHidden()
  await closeShortcuts(page)
}

async function restoreDefaults(page: Page): Promise<void> {
  const dialog = await openShortcuts(page)
  await dialog.getByRole('button', { name: 'Reset to Defaults' }).click()
  await closeShortcuts(page)
}

// ── What a key did ───────────────────────────────────────────────────────────────

const searchInput = (page: Page): Locator => page.getByPlaceholder(SEARCH_PLACEHOLDER)
const createTaskTitle = (page: Page): Locator =>
  page.getByRole('dialog').getByText('Create Task', { exact: true })

/** Press `keys` and require that `opened` appears; dismiss it again with Escape. */
async function expectOpens(page: Page, keys: string, opened: Locator): Promise<void> {
  await page.keyboard.press(keys)
  await expect(opened.first()).toBeVisible({ timeout: 5_000 })
  await page.keyboard.press('Escape')
  await expect(opened.first()).toBeHidden({ timeout: 5_000 })
}

/** Press `keys` and require that `opened` stays away. */
async function expectInert(page: Page, keys: string, opened: Locator): Promise<void> {
  await page.keyboard.press(keys)
  await page.waitForTimeout(SETTLE_MS)
  await expect(opened.first()).toBeHidden()
}

/** A real key into the window, through main's `before-input-event` (CDP keys skip it). */
async function nativeKey(app: ElectronApplication, keyCode: string, modifiers: string[]) {
  await app.evaluate(
    ({ BrowserWindow }, input: { keyCode: string; modifiers: string[] }) => {
      // The app window: e2e windows may be hidden, and helper windows show blank/data pages.
      const win = BrowserWindow.getAllWindows().find((w) => {
        if (w.isDestroyed()) return false
        const url = w.webContents.getURL()
        return url !== '' && url !== 'about:blank' && !url.startsWith('data:')
      })
      if (!win) throw new Error('no app window')
      for (const type of ['keyDown', 'keyUp'] as const) {
        win.webContents.sendInputEvent({
          type,
          keyCode: input.keyCode,
          modifiers: input.modifiers as Electron.KeyboardInputEvent['modifiers']
        })
      }
    },
    { keyCode, modifiers }
  )
}

function activeTaskId(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const store = (
      window as unknown as {
        __slayzone_tabStore: {
          getState: () => { tabs: Array<{ type: string; taskId?: string }>; activeTabIndex: number }
        }
      }
    ).__slayzone_tabStore
    const { tabs, activeTabIndex } = store.getState()
    return tabs[activeTabIndex]?.taskId ?? null
  })
}

test.describe('Custom keyboard shortcuts', () => {
  test.describe.configure({ mode: 'serial' })

  let projectId = ''
  let taskId = ''

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    projectId = (
      await s.createProject({ name: 'Rebind Lab', color: '#a855f7', path: TEST_PROJECT_PATH })
    ).id
    taskId = (await s.createTask({ projectId, title: 'Rebind task', status: 'in_progress' })).id
    await s.refreshData()
    await goHome(mainWindow)
  })

  // Every test starts from, and leaves, the default bindings.
  test.afterEach(async ({ mainWindow }) => {
    await closeShortcuts(mainWindow).catch(() => undefined)
    await restoreDefaults(mainWindow).catch(() => undefined)
    await goHome(mainWindow).catch(() => undefined)
  })

  test('the sidebar button opens the dialog', async ({ mainWindow }) => {
    const dialog = await openShortcuts(mainWindow)
    await expect(dialog.getByRole('heading', { name: 'Keyboard Shortcuts' })).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Reset to Defaults' })).toBeVisible()
  })

  test('a fixed shortcut offers nothing to click', async ({ mainWindow }) => {
    const undo = await shortcutRow(mainWindow, 'General', 'Undo')
    await expect(undo.getByText(formatKeysForDisplay('mod+z') ?? '')).toBeVisible()
    await expect(undo.locator('span.cursor-pointer')).toHaveCount(0)
    // A customisable neighbour, by contrast, is clickable.
    const search = await shortcutRow(mainWindow, 'General', 'Search')
    await expect(search.locator('span.cursor-pointer')).toHaveCount(1)
  })

  test('a rebound Search answers its new combo, not its old one', async ({ mainWindow }) => {
    await rebind(mainWindow, 'General', 'Search', `${MOD}+Shift+O`)
    const row = await shortcutRow(mainWindow, 'General', 'Search')
    await expect(row.getByText(formatKeysForDisplay('mod+shift+o') ?? '')).toBeVisible()
    await closeShortcuts(mainWindow)

    await goHome(mainWindow)
    await expectInert(mainWindow, shortcutKey('search'), searchInput(mainWindow))
    await expectOpens(mainWindow, `${MOD}+Shift+O`, searchInput(mainWindow))

    await openTaskById(mainWindow, taskId)
    await expectInert(mainWindow, shortcutKey('search'), searchInput(mainWindow))
    await expectOpens(mainWindow, `${MOD}+Shift+O`, searchInput(mainWindow))
  })

  test('Reset to Defaults brings the original binding back', async ({ mainWindow }) => {
    await rebind(mainWindow, 'General', 'Search', `${MOD}+Shift+O`)
    await restoreDefaults(mainWindow)

    const row = await shortcutRow(mainWindow, 'General', 'Search')
    await expect(row.getByText(formatKeysForDisplay('mod+k') ?? '')).toBeVisible()
    await closeShortcuts(mainWindow)
    await expectOpens(mainWindow, shortcutKey('search'), searchInput(mainWindow))
  })

  test('a cleared shortcut is Unbound and its old key does nothing', async ({ mainWindow }) => {
    await shortcutRow(mainWindow, 'General', 'New Task')
    await shortcutsDialog(mainWindow)
      .getByRole('button', { name: 'Clear shortcut for New Task' })
      .click()
    const row = await shortcutRow(mainWindow, 'General', 'New Task')
    await expect(row.getByText('Unbound', { exact: true })).toBeVisible()
    await closeShortcuts(mainWindow)

    await expectInert(mainWindow, shortcutKey('new-task'), createTaskTitle(mainWindow))
  })

  test('a custom binding survives a reload', async ({ mainWindow }) => {
    await rebind(mainWindow, 'General', 'Search', `${MOD}+Shift+O`)
    await mainWindow.reload({ waitUntil: 'domcontentloaded' })
    await mainWindow.waitForSelector('#root', { timeout: 10_000 })
    await goHome(mainWindow)

    const row = await shortcutRow(mainWindow, 'General', 'Search')
    await expect(row.getByText(formatKeysForDisplay('mod+shift+o') ?? '')).toBeVisible()
    await closeShortcuts(mainWindow)
    await expectOpens(mainWindow, `${MOD}+Shift+O`, searchInput(mainWindow))
  })

  test("taking another shortcut's combo offers a swap", async ({ mainWindow }) => {
    await recordCombo(mainWindow, 'General', 'New Task', shortcutKey('search'))
    const dialog = shortcutsDialog(mainWindow)
    await expect(dialog.getByText('Already bound to')).toBeVisible()
    await expect(dialog.locator('strong', { hasText: 'Search' })).toBeVisible()
    await dialog.getByRole('button', { name: 'Reassign', exact: true }).click()
    await expect(dialog.getByText('Already bound to')).toBeHidden()
    await closeShortcuts(mainWindow)

    // The two traded places.
    await expectOpens(mainWindow, shortcutKey('search'), createTaskTitle(mainWindow))
    await expectOpens(mainWindow, shortcutKey('new-task'), searchInput(mainWindow))
  })

  test('recording swallows app shortcuts and Escape abandons it', async ({ mainWindow }) => {
    // The combo goes to the recorder (a pending clash), not to the app.
    await recordCombo(mainWindow, 'General', 'New Task', shortcutKey('search'))
    await mainWindow.waitForTimeout(SETTLE_MS)
    await expect(searchInput(mainWindow)).toBeHidden()
    const dialog = shortcutsDialog(mainWindow)
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()

    const row = await shortcutRow(mainWindow, 'General', 'New Task')
    await row.locator('span.cursor-pointer').first().click()
    await expect(mainWindow.getByText('Press keys...')).toBeVisible()
    await mainWindow.keyboard.press('Escape')
    await expect(mainWindow.getByText('Press keys...')).toBeHidden()
    // Escape ended the recording only: the dialog stays, the binding is unchanged.
    await expect(dialog).toBeVisible()
    await expect(row.getByText(formatKeysForDisplay('mod+n') ?? '')).toBeVisible()
  })

  test('a rebound Global Settings reaches the main process key handler', async ({
    mainWindow,
    electronApp
  }) => {
    await rebind(mainWindow, 'General', 'Global Settings', `${MOD}+Shift+B`)
    await openTaskById(mainWindow, taskId)
    const primary = IS_MAC ? 'meta' : 'control'

    await nativeKey(electronApp, ',', [primary])
    await mainWindow.waitForTimeout(SETTLE_MS)
    await expect(settingsView(mainWindow)).toBeHidden()

    await nativeKey(electronApp, 'B', [primary, 'shift'])
    await expect(settingsView(mainWindow)).toBeVisible({ timeout: 5_000 })
    await mainWindow.keyboard.press('Escape')
    await expect(settingsView(mainWindow)).toBeHidden({ timeout: 5_000 })
  })

  test('a rebound panel key toggles the editor on a task page', async ({ mainWindow }) => {
    const errors: string[] = []
    const onError = (err: Error): void => {
      errors.push(err.message)
    }
    mainWindow.on('pageerror', onError)
    try {
      // A key no shortcut has (⇧⌘X toggles the Artifacts sidebar since 607d34616).
      await rebind(mainWindow, 'Task Panels', 'Editor', `${MOD}+Shift+P`)
      await openTaskById(mainWindow, taskId)
      const editorPanel = mainWindow.locator(
        `[data-task-pane-id="${taskId}"]:not([inert]) [data-panel-id="editor"]:visible`
      )
      const shownBefore = (await editorPanel.count()) > 0

      await mainWindow.keyboard.press(`${MOD}+Shift+P`)
      await expect.poll(async () => (await editorPanel.count()) > 0).toBe(!shownBefore)
      await mainWindow.keyboard.press(`${MOD}+Shift+P`)
      await expect.poll(async () => (await editorPanel.count()) > 0).toBe(shownBefore)
      expect(errors).toEqual([])
    } finally {
      mainWindow.off('pageerror', onError)
    }
  })

  test('the rebound search opens from inside a task tab', async ({ mainWindow }) => {
    await rebind(mainWindow, 'General', 'Search', `${MOD}+Shift+O`)
    await openTaskById(mainWindow, taskId)
    await expect.poll(() => activeTaskId(mainWindow)).toBe(taskId)
    await expectOpens(mainWindow, `${MOD}+Shift+O`, searchInput(mainWindow))
  })

  test('a rebound Next Task Tab works from a focused terminal', async ({ mainWindow }) => {
    const s = seed(mainWindow)
    const scratch = await s.createTask({
      projectId,
      title: 'Rebind scratch',
      status: 'in_progress',
      isTemporary: true,
      agentId: 'terminal'
    })
    await s.refreshData()
    await openTaskById(mainWindow, taskId)
    await rebind(mainWindow, 'Tabs', 'Next Task Tab', 'Control+PageDown')

    await openTaskById(mainWindow, scratch.id)
    await waitForPtySession(mainWindow, `${scratch.id}:${scratch.id}`)
    await mainWindow
      .locator(`[data-task-pane-id="${scratch.id}"]:not([inert]) .xterm`)
      .first()
      .click()
    await expect
      .poll(() => mainWindow.evaluate(() => !!document.activeElement?.closest('.xterm')))
      .toBe(true)

    const strip = await mainWindow.evaluate(() => {
      const store = (
        window as unknown as {
          __slayzone_tabStore: {
            getState: () => { tabs: Array<{ type: string; taskId?: string }> }
          }
        }
      ).__slayzone_tabStore
      return store.getState().tabs.flatMap((t) => (t.type === 'task' && t.taskId ? [t.taskId] : []))
    })
    const expected = strip[(strip.indexOf(scratch.id) + 1) % strip.length]
    await mainWindow.keyboard.press('Control+PageDown')
    await expect.poll(() => activeTaskId(mainWindow)).toBe(expected)
  })
})
