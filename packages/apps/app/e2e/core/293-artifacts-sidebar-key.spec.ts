/**
 * ⇧⌘X (Toggle Artifacts Sidebar) toggles the sidebar of the artifacts panel you are
 * looking at, wherever focus is: a sidebar row, the artifact's code editor, the task's
 * terminal, an HTML artifact (its own frame: main relays the key), the second of two
 * artifacts panels in one task (the focused one, not the other), and a task shown in
 * Slay Mode over a tab whose artifacts panel is open (the page shown, not the tab under),
 * and a browser panel's page (main forwards it).
 *
 * Keys are real: `sendInputEvent` runs main's `before-input-event` and Chromium's own
 * key path (Playwright's CDP keys skip the first).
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
import { layoutOf, openTaskWithLayout, panel } from '../fixtures/task-layout'
import { shortcutKey } from '../fixtures/shortcuts'
import { waitForChildFrameFocus } from '../fixtures/frame-focus'
import { testInvoke } from '../fixtures/browser-view'
import { getMainSessionId, waitForPtySession } from '../fixtures/terminal'

const MOD = process.platform === 'darwin' ? 'meta' : 'control'

const WITH_ARTIFACTS = layoutOf([
  { id: 'terminal', slots: [{ id: 'terminal', tabs: ['terminal'] }] },
  { id: 'artifacts', slots: [{ id: 'artifacts', tabs: ['artifacts'] }] }
])

const NO_ARTIFACTS = layoutOf([{ id: 'terminal', slots: [{ id: 'terminal', tabs: ['terminal'] }] }])

const TWO_ARTIFACTS = layoutOf([
  { id: 'terminal', slots: [{ id: 'terminal', tabs: ['terminal'] }] },
  { id: 'artifacts', slots: [{ id: 'artifacts', tabs: ['artifacts'] }] },
  { id: 'artifacts-2', slots: [{ id: 'artifacts-2', tabs: ['artifacts:2'] }] }
])

/** A real ⇧⌘X into the app window (lands on its main frame). */
async function pressNative(app: ElectronApplication): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, { mod }) => {
      // The app window: e2e windows may be hidden, helper windows show blank/data pages.
      const win = BrowserWindow.getAllWindows().find((w) => {
        if (w.isDestroyed()) return false
        const url = w.webContents.getURL()
        return url !== '' && url !== 'about:blank' && !url.startsWith('data:')
      })
      if (!win) throw new Error('no app window')
      const modifiers = [mod, 'shift'] as Electron.KeyboardInputEvent['modifiers']
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'X', modifiers })
      win.webContents.sendInputEvent({ type: 'char', keyCode: 'X', modifiers })
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'X', modifiers })
    },
    { mod: MOD }
  )
}

/**
 * ⇧⌘X as main's `before-input-event` sees it with a child frame focused (an HTML
 * artifact): `sendInputEvent` would land on the main frame instead (see 94).
 */
async function pressInFocusedFrame(app: ElectronApplication): Promise<boolean> {
  await waitForChildFrameFocus(app)
  return app.evaluate(
    ({ BrowserWindow }, { mac }) => {
      // The app window: e2e windows may be hidden, helper windows show blank/data pages.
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
        // macOS Chromium reports ⌘⇧+letter lowercase.
        key: 'x',
        code: 'KeyX',
        meta: mac,
        control: !mac,
        shift: true,
        alt: false
      })
      return prevented
    },
    { mac: process.platform === 'darwin' }
  )
}

const sidebarOf = (p: Locator): Locator => p.locator('[data-testid="artifacts-sidebar"]')
const rowOf = (p: Locator, title: string): Locator =>
  sidebarOf(p)
    .locator('[data-testid^="artifact-row-"]')
    .filter({ hasText: title })
    .locator('button')
    .first()

/** Sidebar showing → ⇧⌘X hides it → ⇧⌘X shows it again (focus where `focus` put it). */
async function expectToggles(
  p: Locator,
  press: () => Promise<unknown>,
  focus: () => Promise<void>
): Promise<void> {
  await expect(sidebarOf(p)).toBeVisible()
  await focus()
  await press()
  await expect(sidebarOf(p), 'first ⇧⌘X hides the sidebar').toBeHidden({ timeout: 3_000 })
  await focus().catch(() => undefined)
  await press()
  await expect(sidebarOf(p), 'second ⇧⌘X shows it again').toBeVisible({ timeout: 3_000 })
}

test.describe('⇧⌘X toggles the artifacts sidebar wherever focus is', () => {
  test.describe.configure({ timeout: 120_000 })
  let projectId = ''

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const p = await seed(mainWindow).createProject({
      name: 'Sidebar key',
      color: '#22c55e',
      path: TEST_PROJECT_PATH
    })
    projectId = p.id
  })

  /** A terminal task with `code.ts` + `page.html` and `layout`, open; its shell up. */
  async function openTask(
    page: Page,
    title: string,
    layout = WITH_ARTIFACTS,
    waitFor = ['artifacts']
  ): Promise<string> {
    const taskId = await openTaskWithLayout(page, projectId, title, layout, waitFor, {
      agentId: 'terminal'
    })
    const s = seed(page)
    await s.createArtifact({ taskId, title: 'code.ts', content: 'export const x = 1\n' })
    await s.createArtifact({
      taskId,
      title: 'page.html',
      content: '<!DOCTYPE html><html><body><input id="field"></body></html>'
    })
    await s.refreshData()
    await waitForPtySession(page, getMainSessionId(taskId))
    return taskId
  }

  test('from a sidebar row, the code editor, the terminal and an HTML artifact', async ({
    electronApp,
    mainWindow
  }) => {
    await openTask(mainWindow, 'Focus places')
    const arts = panel(mainWindow, 'artifacts')
    await expect(rowOf(arts, 'code.ts')).toBeVisible({ timeout: 10_000 })

    // A sidebar row (fixed once: the row's own ⌘X took ⇧⌘X as Cut).
    await expectToggles(
      arts,
      () => pressNative(electronApp),
      () => rowOf(arts, 'code.ts').focus()
    )

    // The artifact's CodeMirror editor.
    await rowOf(arts, 'code.ts').click()
    const editor = arts.locator('.cm-content')
    await expect(editor).toBeVisible({ timeout: 5_000 })
    await expectToggles(
      arts,
      () => pressNative(electronApp),
      () => editor.click()
    )

    // The task's terminal.
    const term = panel(mainWindow, 'terminal').locator('.xterm-helper-textarea')
    await expectToggles(
      arts,
      () => pressNative(electronApp),
      async () => {
        await panel(mainWindow, 'terminal').locator('.xterm').click()
        await expect(term).toBeFocused()
      }
    )

    // An HTML artifact: its frame has the keys, main relays ⇧⌘X to the app.
    await rowOf(arts, 'page.html').click()
    const frame = arts.frameLocator('iframe').first()
    await expect(frame.locator('#field')).toBeVisible({ timeout: 10_000 })
    await expectToggles(
      arts,
      async () => expect(await pressInFocusedFrame(electronApp)).toBe(true),
      async () => {
        await frame.locator('#field').focus()
        await expect
          .poll(() => mainWindow.evaluate(() => document.activeElement?.tagName))
          .toBe('IFRAME')
      }
    )
  })

  test('two artifacts panels in one task: the focused one toggles, the other stays', async ({
    electronApp,
    mainWindow
  }) => {
    await openTask(mainWindow, 'Two panels', TWO_ARTIFACTS)
    const first = panel(mainWindow, 'artifacts')
    const second = panel(mainWindow, 'artifacts:2')
    await expect(rowOf(second, 'code.ts')).toBeVisible({ timeout: 10_000 })
    await expect(sidebarOf(first)).toBeVisible()

    await expectToggles(
      second,
      () => pressNative(electronApp),
      () => rowOf(second, 'code.ts').focus()
    )
    await expect(sidebarOf(first), 'the unfocused panel keeps its sidebar').toBeVisible()
  })

  test('no artifacts panel on screen: ⇧⌘X opens it, its sidebar closed', async ({
    electronApp,
    mainWindow
  }) => {
    await openTask(mainWindow, 'Opens it', NO_ARTIFACTS, ['terminal'])
    const arts = panel(mainWindow, 'artifacts')
    await expect(arts).toBeHidden()
    await panel(mainWindow, 'terminal').locator('.xterm').click()

    await pressNative(electronApp)
    await expect(arts).toBeVisible({ timeout: 5_000 })
    await expect(arts.locator('[data-testid="artifacts-header"]')).toBeVisible({ timeout: 10_000 })
    await expect(sidebarOf(arts), 'opens with the sidebar closed').toBeHidden()

    // On screen now: the next ⇧⌘X is the sidebar's.
    await pressNative(electronApp)
    await expect(sidebarOf(arts)).toBeVisible({ timeout: 3_000 })
  })

  test('a browser panel forwards ⇧⌘X to the app', async ({ mainWindow }) => {
    await openTask(mainWindow, 'From browser')
    const arts = panel(mainWindow, 'artifacts')
    await expect(rowOf(arts, 'code.ts')).toBeVisible({ timeout: 10_000 })
    // As main forwards it (browser-view-keys: ⇧⌘X is the app's, not Cut).
    const forward = () =>
      testInvoke(mainWindow, 'browser:__test-emit-shortcut', {
        viewId: 'test',
        key: 'x',
        shift: true,
        alt: false,
        meta: MOD === 'meta',
        control: MOD === 'control'
      })
    await expectToggles(arts, forward, async () => undefined)
  })

  test('Slay Mode: the task shown toggles, not the tab under it', async ({
    electronApp,
    mainWindow
  }) => {
    await enableSlayModeLab(mainWindow)
    await seed(mainWindow).setSetting('slay-mode', JSON.stringify({ advance: 'manual' }))
    // The tab Slay Mode covers: its artifacts panel open, sidebar shown.
    const underId = await openTask(mainWindow, 'Under Slay Mode')
    await seed(mainWindow).updateTask({ id: underId, status: 'todo' })
    // The one task waiting: shown in Slay Mode with its own artifacts panel.
    const waitingId = await openTask(mainWindow, 'Waiting one')
    const s = seed(mainWindow)
    await s.updateTask({ id: waitingId, status: 'in_progress' })
    await s.updateTask({ id: waitingId, acknowledged: false })
    await s.refreshData()
    await openTaskById(mainWindow, underId)
    const under = panel(mainWindow, 'artifacts')
    await expect(sidebarOf(under)).toBeVisible({ timeout: 10_000 })

    await mainWindow.keyboard.press(shortcutKey('slay-mode'))
    const shown = mainWindow.getByTestId('slay-mode-task')
    await expect(shown).toHaveAttribute('data-task-id', waitingId, { timeout: 15_000 })
    const shownArts = shown.locator('[data-panel-id="artifacts"]')
    await expect(rowOf(shownArts, 'code.ts')).toBeVisible({ timeout: 10_000 })

    await expectToggles(
      shownArts,
      () => pressNative(electronApp),
      () => mainWindow.getByTestId('slay-mode').focus()
    )

    await mainWindow.getByTestId('slay-mode-exit').click()
    await expect(
      sidebarOf(panel(mainWindow, 'artifacts')),
      'the tab under kept its sidebar'
    ).toBeVisible({ timeout: 5_000 })
  })
})
