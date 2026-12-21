/**
 * Slay Mode covers the window, task tabs included. A task's web view is native: it
 * draws above every DOM layer, Slay Mode's too. So a task page in the tab under Slay
 * Mode must never put its browser on the window.
 *
 * The case that did: the task shown in Slay Mode is also the active tab underneath.
 * Slay Mode moves on, its page goes back to that tab — which counted as on screen — and
 * the tab's browser drew over Slay Mode at the tab's layout (the next task, the victory
 * screen) until Slay Mode closed.
 */
import type { Page } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import {
  test,
  expect,
  seed,
  resetApp,
  enableSlayModeLab,
  openTaskById,
  TEST_PROJECT_PATH
} from '../fixtures/electron'
import {
  ensureBrowserPanelVisible,
  getViewsForTask,
  testInvoke,
  waitForLoadComplete
} from '../fixtures/browser-view'
import { getMainSessionId, waitForPtySession } from '../fixtures/terminal'

const slayMode = (page: Page) => page.getByTestId('slay-mode')
const shownTaskId = (page: Page) => page.getByTestId('slay-mode-task').getAttribute('data-task-id')
const slayModePage = (page: Page, taskId: string) =>
  page.locator(`[data-slay-mode-page="${taskId}"]`)
/** The task's browser placeholder in its tab (not Slay Mode's page of it). */
const tabPlaceholder = (page: Page, taskId: string) =>
  page.locator(`[data-task-pane-id="${taskId}"] [data-browser-panel][data-view-id]`)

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

/** Whether the view draws on the window: attached, and its native bounds inside it. */
async function onWindow(page: Page, viewId: string): Promise<boolean> {
  const views = (await testInvoke(page, 'browser:list-views')) as Array<{
    viewId: string
    nativelyAttached: boolean
  }>
  if (!views.find((v) => v.viewId === viewId)?.nativelyAttached) return false
  const b = (await testInvoke(page, 'browser:get-actual-native-bounds', viewId)) as {
    x: number
    y: number
    width: number
    height: number
  } | null
  return !!b && b.x + b.width > 0 && b.y + b.height > 0
}

/** Two frames: the panel's bounds loop has run (its IPC is ahead of the next call). */
const twoFrames = (page: Page) =>
  page.evaluate(
    () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))
  )

/** A key on Slay Mode's own control (⇧Esc takes the keys back from the task first). */
async function press(page: Page, key: string): Promise<void> {
  if ((await slayMode(page).getAttribute('data-mode')) === 'task') {
    await page.keyboard.press('Shift+Escape')
    await expect(slayMode(page)).toHaveAttribute('data-mode', 'control')
  }
  await page.getByTestId('slay-mode-exit').focus()
  await page.keyboard.press(key)
}

test.describe('Browser of the tab under Slay Mode', () => {
  let taskA = ''
  let viewId = ''

  test.beforeAll(async ({ mainWindow }) => {
    await enableSlayModeLab(mainWindow)
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Under Slay Mode',
      color: '#0ea5e9',
      path: TEST_PROJECT_PATH
    })
    const task = (title: string) =>
      s.createTask({ projectId: project.id, title, status: 'todo', agentId: 'terminal' })
    const a = await task('Under A')
    const b = await task('Under B')
    taskA = a.id
    // Stopped shells, so both wait on you in Slay Mode; A has waited longest.
    for (const t of [a, b]) {
      await openTaskById(mainWindow, t.id)
      await waitForPtySession(mainWindow, getMainSessionId(t.id))
      await expect.poll(() => mainState(mainWindow, t.id)).toBe('idle')
    }
    // A: the active tab, its browser panel on.
    await openTaskById(mainWindow, a.id)
    await ensureBrowserPanelVisible(mainWindow)
    await expect(tabPlaceholder(mainWindow, a.id)).toHaveCount(1)
    viewId = (await tabPlaceholder(mainWindow, a.id).getAttribute('data-view-id')) ?? ''
    expect(viewId).not.toBe('')
    // A real page: a blank tab's view stays hidden behind its loading cover.
    const file = path.join(TEST_PROJECT_PATH, 'under-slay-mode.html')
    fs.writeFileSync(file, '<!doctype html><html><body>under</body></html>')
    await testInvoke(mainWindow, 'browser:navigate', viewId, `file://${file}`)
    await waitForLoadComplete(mainWindow, viewId, 'under-slay-mode.html')
    await expect.poll(() => onWindow(mainWindow, viewId)).toBe(true)
    await s.updateTask({ id: a.id, needsAttention: true, acknowledged: false })
    await s.updateTask({ id: b.id, needsAttention: true, acknowledged: false })
    await s.refreshData()
  })

  test.afterAll(async ({ mainWindow }) => {
    await seed(mainWindow).setSetting('slay-mode', '{}')
  })

  test('Slay Mode moving on from the active tab’s task keeps its browser off the window', async ({
    mainWindow
  }) => {
    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(slayMode(mainWindow)).toBeVisible()
    await expect.poll(() => shownTaskId(mainWindow)).toBe(taskA)

    // Acknowledge: A leaves the queue, Slay Mode moves on and lets go of A's page.
    await press(mainWindow, 'a')
    await expect(mainWindow.getByTestId('slay-mode-confirm-ok')).toBeFocused()
    await mainWindow.keyboard.press('Enter')
    await expect.poll(() => shownTaskId(mainWindow), { timeout: 15_000 }).not.toBe(taskA)
    await expect(slayModePage(mainWindow, taskA)).toHaveCount(0, { timeout: 15_000 })

    // The page back in A's tab, under Slay Mode, holding the same (kept) view.
    await expect(tabPlaceholder(mainWindow, taskA)).toHaveAttribute('data-view-id', viewId, {
      timeout: 15_000
    })
    expect(await getViewsForTask(mainWindow, taskA)).toEqual([viewId])
    await twoFrames(mainWindow)
    expect(await onWindow(mainWindow, viewId)).toBe(false)
  })

  test('Slay Mode closed, the active tab shows its browser again', async ({ mainWindow }) => {
    await mainWindow.getByTestId('slay-mode-exit').click()
    await expect(slayMode(mainWindow)).toBeHidden()
    await expect.poll(() => onWindow(mainWindow, viewId)).toBe(true)
  })
})
