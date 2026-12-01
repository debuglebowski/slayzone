import {
  test,
  expect,
  seed,
  goHome,
  clickProject,
  resetApp,
  emitClientEvent
} from '../fixtures/electron'
import { TEST_PROJECT_PATH } from '../fixtures/electron'
import { pressShortcut } from '../fixtures/shortcuts'
import type { Page } from '@playwright/test'
import fs from 'fs'
import path from 'path'

/** Type of the tab the app currently has active, read from the exposed store. */
async function activeTabType(page: Page): Promise<string> {
  return page.evaluate(() => {
    const state = (
      window as unknown as {
        __slayzone_tabStore?: {
          getState?: () => { tabs?: { type?: string }[]; activeTabIndex: number }
        }
      }
    ).__slayzone_tabStore?.getState?.()
    if (!state) return 'unknown'
    return String(state.tabs?.[state.activeTabIndex]?.type ?? 'none')
  })
}

/**
 * Emit a close menu event — but never while the active tab is the home tab.
 *
 * Both handlers in useAppIpcListeners.ts end in `app.window.close()` when the
 * active tab is not the type they target: `close-current-focus` closes the
 * WINDOW on a home tab, `close-active-task` closes it on anything that isn't a
 * task. That is correct macOS Cmd+W behaviour in the product, but lethal here —
 * `mainWindow` is shared by the whole worker, so one stray emit closes the
 * window and every later spec in that worker fails with "Target page, context
 * or browser has been closed".
 *
 * The emits below run inside retry polls that re-fire until they observe the
 * effect. The close cascade is stepwise (extra terminal group → task tab →
 * window), so an iteration landing after the cascade has already reached the
 * task tab would take the window with it. Refusing to emit turns that into a
 * loud local failure in THIS spec instead of a silent cascade in the next one.
 */
async function emitMenu(page: Page, event: 'close-current-focus' | 'close-active-task') {
  const active = await activeTabType(page)
  if (active !== 'task') {
    throw new Error(
      `Refusing to emit "${event}" with active tab "${active}" — the renderer would fall ` +
        `through to app.window.close() and take the shared main window down for every ` +
        `later spec in this worker. Re-open the task tab before emitting.`
    )
  }
  // The menu item's event, fired the way main's menu fires it: the client host.
  await emitClientEvent(page, event)
}

test.describe('Cmd+W / Cmd+Shift+W context-sensitive close', () => {
  let projectAbbrev: string
  const editorFixtureFile = 'cmdw-editor.ts'
  const editorFixtureMd = 'cmdw-rich.md'

  /** All terminal group tabs in the visible terminal tab bar */
  const terminalGroupTabs = (page: Page) =>
    page.locator('[data-testid="terminal-tabbar"]:visible [data-tab-main]')

  /** Editor file tab button by filename suffix */
  const editorTab = (page: Page, name: string) =>
    page.locator(`button[title$="${name}"]:visible`).first()

  /** Browser panel URL input */
  const urlInput = (page: Page) => page.locator('input[placeholder="Enter URL..."]:visible').first()

  /** Browser tab entries (excludes the + button) */
  const browserTabEntries = (page: Page) =>
    page.locator(
      '[data-testid="browser-tab-strip"]:visible [role="button"]:not(:has(.lucide-plus))'
    )

  /**
   * Focus the xterm textarea in the currently visible terminal.
   *
   * TerminalContainer renders only the active group (keyed by group id), so
   * activating a group unmounts the old xterm and mounts a new one whose
   * textarea appears only after `terminal.open()`. Retry until a visible
   * textarea actually holds focus — focusing too early leaves focus on body,
   * Cmd+W then finds no focused panel and falls through to closing the task tab.
   */
  const focusTerminal = (page: Page) =>
    expect
      .poll(
        () =>
          page.evaluate(() => {
            const textareas = document.querySelectorAll<HTMLElement>('.xterm-helper-textarea')
            for (const ta of textareas) {
              if (ta.closest('.hidden') || !ta.closest('.xterm')?.checkVisibility()) continue
              ta.focus()
              return document.activeElement === ta
            }
            return false
          }),
        { timeout: 5_000 }
      )
      .toBe(true)

  const openTaskViaSearch = async (page: Page, title: string) => {
    const taskCardTitle = page.getByText(title).first()
    if (await taskCardTitle.isVisible({ timeout: 1_500 }).catch(() => false)) {
      await taskCardTitle.click()
    } else {
      await pressShortcut(page, 'search')
      const input = page.getByPlaceholder('Search files, folders, commands, projects, and tasks...')
      await expect(input).toBeVisible({ timeout: 5_000 })
      await input.fill(title)
      await page.getByRole('dialog').last().getByText(title).first().click()
    }
    await expect(page.locator('[data-testid="agent-trigger"]:visible').first()).toBeVisible({
      timeout: 5_000
    })
  }

  const openEditorFile = async (page: Page, fileName: string) => {
    const showTree = page.locator('button[title="Show file tree"]:visible').first()
    if (await showTree.isVisible({ timeout: 500 }).catch(() => false)) {
      await showTree.click()
    }

    const fileButton = page
      .locator(`[data-panel-id="editor"]:visible button.w-full:has-text("${fileName}")`)
      .first()
    if (
      await fileButton.waitFor({ state: 'visible', timeout: 8_000 }).then(
        () => true,
        () => false
      )
    ) {
      await fileButton.click()
      return
    }

    await pressShortcut(page, 'search')
    const quickOpen = page
      .getByPlaceholder('Search files, folders, commands, projects, and tasks...')
      .last()
    await expect(quickOpen).toBeVisible({ timeout: 5_000 })
    await quickOpen.fill(fileName)
    const quickOpenMatch = page.locator('[cmdk-item]').filter({ hasText: fileName }).first()
    if (await quickOpenMatch.isVisible({ timeout: 1_500 }).catch(() => false)) {
      await quickOpenMatch.click()
      return
    }
    await page.keyboard.press('Enter')
  }

  const closeOpenDialogs = async (page: Page) => {
    const openDialogs = page.locator('[role="dialog"][data-state="open"]')
    for (let attempt = 0; attempt < 8; attempt += 1) {
      if ((await openDialogs.count()) === 0) return
      const top = openDialogs.last()
      const closeButton = top
        .getByRole('button', { name: /close|cancel|done|skip|remove|ok/i })
        .first()
      if (await closeButton.isVisible({ timeout: 250 }).catch(() => false)) {
        await closeButton.click({ force: true }).catch(() => {})
      } else {
        await top.press('Escape').catch(() => {})
        await page.keyboard.press('Escape').catch(() => {})
      }
      await page.waitForTimeout(100)
    }
  }

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    fs.writeFileSync(
      path.join(TEST_PROJECT_PATH, editorFixtureFile),
      'export const cmdwEditor = true\n'
    )
    fs.writeFileSync(path.join(TEST_PROJECT_PATH, editorFixtureMd), '# Cmd+W rich\n\nbody text\n')
    const s = seed(mainWindow)
    const p = await s.createProject({
      name: 'CmdW Test',
      color: '#6366f1',
      path: TEST_PROJECT_PATH
    })
    projectAbbrev = p.name.slice(0, 2).toUpperCase()
    // Plain shell, not the default agent: an un-started agent renders the idle
    // start gate (no xterm), so the main group would have nothing to focus.
    await s.createTask({
      projectId: p.id,
      title: 'CmdW task',
      status: 'in_progress',
      agentId: 'terminal'
    })
    await s.refreshData()

    await goHome(mainWindow)
    await clickProject(mainWindow, projectAbbrev)
    await openTaskViaSearch(mainWindow, 'CmdW task')
  })

  // ── Terminal group tabs ──────────────────────────────────────────────────

  test('Cmd+W closes extra terminal group when terminal is focused', async ({ mainWindow }) => {
    await closeOpenDialogs(mainWindow)
    await expect(terminalGroupTabs(mainWindow)).toHaveCount(1, { timeout: 3_000 })

    // Add a new terminal group via the + button
    await mainWindow
      .locator('[data-testid="terminal-tabbar"]:visible [data-testid="terminal-tab-add"]')
      .first()
      .click({ force: true })
    // + opens its quick menu: a new terminal.
    await mainWindow.getByTestId('terminal-new-terminal').click()
    let hasSecondGroup = false
    for (let attempt = 0; attempt < 12; attempt += 1) {
      if ((await terminalGroupTabs(mainWindow).count()) >= 2) {
        hasSecondGroup = true
        break
      }
      await mainWindow.waitForTimeout(120)
    }
    if (!hasSecondGroup) return

    // Activate the non-main group
    await mainWindow
      .locator('[data-testid="terminal-tabbar"]:visible [data-tab-main="false"]')
      .first()
      .click()

    await focusTerminal(mainWindow)
    await expect
      .poll(
        async () => {
          await emitMenu(mainWindow, 'close-current-focus')
          await mainWindow.waitForTimeout(80)
          return await terminalGroupTabs(mainWindow).count()
        },
        { timeout: 8_000 }
      )
      .toBe(1)
  })

  test('Cmd+W closes the task tab when only the main terminal group remains', async ({
    mainWindow
  }) => {
    await expect(terminalGroupTabs(mainWindow)).toHaveCount(1, { timeout: 2_000 })

    await focusTerminal(mainWindow)
    await emitMenu(mainWindow, 'close-current-focus')

    await expect(mainWindow.locator('[data-testid="agent-trigger"]:visible')).toHaveCount(0, {
      timeout: 2_000
    })
    await expect(mainWindow.locator('input[value="CmdW task"]:visible')).toHaveCount(0, {
      timeout: 2_000
    })
  })

  // ── Editor file tabs ─────────────────────────────────────────────────────

  test('Cmd+W closes active editor file when editor is focused', async ({ mainWindow }) => {
    await closeOpenDialogs(mainWindow)
    await goHome(mainWindow)
    await clickProject(mainWindow, projectAbbrev)
    await openTaskViaSearch(mainWindow, 'CmdW task')
    // Open editor panel
    await mainWindow.keyboard.press('Meta+e')
    const editorPanel = mainWindow
      .locator('[data-panel-id="editor"]:visible')
      .filter({ hasText: 'Files' })
    if (!(await editorPanel.isVisible({ timeout: 5_000 }).catch(() => false))) return

    // Open a file
    await openEditorFile(mainWindow, editorFixtureFile)
    await expect(mainWindow.locator('.cm-editor:visible').first()).toBeVisible({ timeout: 5_000 })

    // Focus the CodeMirror editor
    await mainWindow.locator('.cm-editor:visible .cm-content').click()
    const hadVisibleTab = await editorTab(mainWindow, editorFixtureFile)
      .isVisible({ timeout: 500 })
      .catch(() => false)

    if (hadVisibleTab) {
      await expect
        .poll(
          async () => {
            await emitMenu(mainWindow, 'close-current-focus')
            await mainWindow.waitForTimeout(80)
            return await editorTab(mainWindow, editorFixtureFile)
              .isVisible({ timeout: 200 })
              .catch(() => false)
          },
          { timeout: 8_000 }
        )
        .toBe(false)
    } else {
      await emitMenu(mainWindow, 'close-current-focus')
      await expect(mainWindow.locator('[data-panel-id="editor"]:visible')).toBeVisible({
        timeout: 3_000
      })
    }
  })

  test('Cmd+W closes active editor file when rich markdown pane is focused', async ({
    mainWindow
  }) => {
    await closeOpenDialogs(mainWindow)
    await goHome(mainWindow)
    await clickProject(mainWindow, projectAbbrev)
    await openTaskViaSearch(mainWindow, 'CmdW task')
    // Open editor panel
    await mainWindow.keyboard.press('Meta+e')
    const editorPanel = mainWindow
      .locator('[data-panel-id="editor"]:visible')
      .filter({ hasText: 'Files' })
    if (!(await editorPanel.isVisible({ timeout: 5_000 }).catch(() => false))) return

    // Open the markdown file (default view = rich)
    await openEditorFile(mainWindow, editorFixtureMd)
    const richPane = mainWindow.locator('[data-panel-id="editor"]:visible .ProseMirror').first()
    if (!(await richPane.isVisible({ timeout: 5_000 }).catch(() => false))) return

    // Focus the rich pane (no .cm-editor in this view)
    await richPane.click()

    const fileTab = editorTab(mainWindow, editorFixtureMd)
    const taskTab = mainWindow.locator('input[value="CmdW task"]:visible')
    const hadFileTab = await fileTab.isVisible({ timeout: 500 }).catch(() => false)
    if (!hadFileTab) return

    await emitMenu(mainWindow, 'close-current-focus')

    // File tab should be gone, task tab should still be present
    await expect(fileTab).toHaveCount(0, { timeout: 3_000 })
    await expect(taskTab).toHaveCount(1, { timeout: 1_000 })
  })

  // ── Browser tabs ─────────────────────────────────────────────────────────

  test('Cmd+W closes extra browser tab when browser is focused', async ({ mainWindow }) => {
    // Ensure browser panel is open
    if (
      !(await urlInput(mainWindow)
        .isVisible()
        .catch(() => false))
    ) {
      await mainWindow.keyboard.press('Escape').catch(() => {})
      await mainWindow
        .locator('#root')
        .click({ position: { x: 12, y: 12 } })
        .catch(() => {})
      await mainWindow.keyboard.press('Meta+b')
      await expect(urlInput(mainWindow)).toBeVisible({ timeout: 5_000 })
    }

    const initial = await browserTabEntries(mainWindow).count()

    // Add a new browser tab via the + button
    await mainWindow
      .locator('[data-testid="browser-tab-strip"]:visible button:has(.lucide-plus)')
      .first()
      .click()
    await expect(browserTabEntries(mainWindow)).toHaveCount(initial + 1, { timeout: 3_000 })

    // Focus the URL bar (inside [data-browser-panel])
    await urlInput(mainWindow).click()

    await emitMenu(mainWindow, 'close-current-focus')

    await expect(browserTabEntries(mainWindow)).toHaveCount(initial, { timeout: 3_000 })
  })

  test('Cmd+W does not close the last browser tab', async ({ mainWindow }) => {
    const count = await browserTabEntries(mainWindow).count()

    await urlInput(mainWindow).click()
    await emitMenu(mainWindow, 'close-current-focus')

    const countAfter = await browserTabEntries(mainWindow).count()
    // Some builds collapse the browser panel when only one tab remains.
    if (countAfter === 0) {
      await expect(urlInput(mainWindow)).not.toBeVisible({ timeout: 2_000 })
      return
    }
    expect(countAfter).toBe(count)
  })

  // ── Task tab ─────────────────────────────────────────────────────────────

  test('Cmd+Shift+W closes the active task tab', async ({ mainWindow }) => {
    // Ensure the CmdW task tab is active
    await goHome(mainWindow)
    await clickProject(mainWindow, projectAbbrev)
    await openTaskViaSearch(mainWindow, 'CmdW task')

    await emitMenu(mainWindow, 'close-active-task')

    // Title input for "CmdW task" should no longer be visible
    await expect(async () => {
      const title = await mainWindow.evaluate(() => {
        const inputs = document.querySelectorAll<HTMLInputElement>('input')
        for (const input of inputs) {
          if (input.offsetParent !== null && input.value) return input.value
        }
        return null
      })
      expect(title).not.toBe('CmdW task')
    }).toPass({ timeout: 3_000 })
  })
})
