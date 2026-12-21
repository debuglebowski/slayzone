/**
 * A task's browser tabs are saved with the task: its page opened again — as a tab,
 * or in Slay Mode — shows the page the browser was last on, not a blank New Tab.
 */
import type { Page } from '@playwright/test'
import { spawnSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import {
  test,
  expect,
  seed,
  resetApp,
  enableSlayModeLab,
  openTaskById,
  cliRoot,
  cliEnv,
  TEST_PROJECT_PATH
} from '../fixtures/electron'
import {
  ensureBrowserPanelVisible,
  newTabBtn,
  tabEntries,
  getActiveViewId,
  getViewsForTask,
  waitForLoadComplete
} from '../fixtures/browser-view'
import { getMainSessionId, waitForPtySession } from '../fixtures/terminal'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SLAY_JS = path.resolve(__dirname, '..', '..', '..', 'cli', 'dist', 'slay.js')

const slayMode = (page: Page) => page.getByTestId('slay-mode')
const shownTaskId = (page: Page) => page.getByTestId('slay-mode-task').getAttribute('data-task-id')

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

const closeTaskTab = (page: Page, taskId: string) =>
  page.evaluate((id) => {
    ;(
      window as unknown as {
        __slayzone_tabStore: { getState: () => { closeTabByTaskId: (id: string) => void } }
      }
    ).__slayzone_tabStore
      .getState()
      .closeTabByTaskId(id)
  }, taskId)

test.describe('Browser saved page, page opened again', () => {
  let root = ''
  let projectId = ''
  let idleId = ''
  let n = 0

  function slay(taskId: string, ...args: string[]) {
    const r = spawnSync('node', [SLAY_JS, ...args], {
      env: { ...cliEnv(root), SLAYZONE_TASK_ID: taskId },
      encoding: 'utf8'
    })
    return { status: r.status, stdout: r.stdout, stderr: r.stderr }
  }

  /** A task whose browser panel is open on its own page. */
  async function taskOnPage(page: Page, title: string): Promise<[string, string]> {
    const s = seed(page)
    // Opened before the board has it: its tab closes while the task is still missing
    // from the board's hub map (the 2026-12-13 Slay Mode blank New Tab).
    const t = await s.createTask({ projectId, title, status: 'todo', agentId: 'terminal' })
    await openTaskById(page, t.id)
    await waitForPtySession(page, getMainSessionId(t.id))
    await expect.poll(() => mainState(page, t.id)).toBe('idle')
    await ensureBrowserPanelVisible(page)
    // Under the test project (in $HOME): a file outside it is refused.
    const name = `saved-${++n}.html`
    fs.writeFileSync(path.join(TEST_PROJECT_PATH, name), '<!doctype html><h1>saved</h1>')
    const nav = slay(t.id, 'tasks', 'browser', 'navigate', `file://${TEST_PROJECT_PATH}/${name}`)
    expect(nav.status, nav.stderr).toBe(0)
    await waitForLoadComplete(page, await getActiveViewId(page, t.id), name)
    return [t.id, name]
  }

  /** {@link taskOnPage}, then its tab closed. */
  async function taskOnPageThenClosed(page: Page, title: string): Promise<[string, string]> {
    const [id, name] = await taskOnPage(page, title)
    await openTaskById(page, idleId)
    await closeTaskTab(page, id)
    await expect.poll(async () => (await getViewsForTask(page, id)).length).toBe(0)
    return [id, name]
  }

  /** Waiting on you (In progress, its agent stopped), shown in Slay Mode. */
  async function showInSlayMode(page: Page, taskId: string): Promise<void> {
    const s = seed(page)
    await s.updateTask({ id: taskId, needsAttention: true, status: 'in_progress' })
    await s.refreshData()
    await page.keyboard.press('ControlOrMeta+Shift+S')
    await expect(slayMode(page)).toBeVisible()
    await expect.poll(() => shownTaskId(page)).toBe(taskId)
  }

  /** Done waiting (back in Todo), Slay Mode left. */
  async function leaveSlayMode(page: Page, taskId: string): Promise<void> {
    const s = seed(page)
    await s.updateTask({ id: taskId, needsAttention: false, status: 'todo' })
    await s.refreshData()
    await page.getByTestId('slay-mode-exit').click()
    await expect(slayMode(page)).toBeHidden()
  }

  test.beforeAll(async ({ electronApp, mainWindow }) => {
    if (!fs.existsSync(SLAY_JS)) {
      throw new Error(`CLI not built. Run: pnpm --filter @slayzone/cli build\nExpected: ${SLAY_JS}`)
    }
    // Slay Mode is a labs feature; the flag is this device's, so set it before the reset.
    await enableSlayModeLab(mainWindow)
    await resetApp(mainWindow)
    root = await cliRoot(electronApp)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Saved Page',
      color: '#0ea5e9',
      path: TEST_PROJECT_PATH
    })
    projectId = project.id
    const idle = await s.createTask({ projectId, title: 'Not waiting', status: 'todo' })
    idleId = idle.id
    await s.refreshData()
  })

  test.afterAll(async ({ mainWindow }) => {
    await seed(mainWindow).setSetting('slay-mode', '{}')
  })

  test('reopened as a tab, the browser shows its saved page', async ({ mainWindow }) => {
    const [taskId, name] = await taskOnPageThenClosed(mainWindow, 'Reopened')
    await openTaskById(mainWindow, taskId)
    await ensureBrowserPanelVisible(mainWindow)
    await waitForLoadComplete(mainWindow, await getActiveViewId(mainWindow, taskId), name)
  })

  test('shown in Slay Mode, the browser shows its saved page', async ({ mainWindow }) => {
    const [taskId, name] = await taskOnPageThenClosed(mainWindow, 'In Slay Mode')
    await showInSlayMode(mainWindow, taskId)
    await waitForLoadComplete(mainWindow, await getActiveViewId(mainWindow, taskId), name)
    await leaveSlayMode(mainWindow, taskId)
  })

  test('its tab still open, Slay Mode shows the browser tabs it has now', async ({
    mainWindow
  }) => {
    // Its tab stays open: the page's cached detail (from its first open) stays too.
    const [taskId] = await taskOnPage(mainWindow, 'Two tabs')
    await newTabBtn(mainWindow).click()
    await expect(tabEntries(mainWindow)).toHaveCount(2)
    await expect.poll(async () => (await getViewsForTask(mainWindow, taskId)).length).toBe(2)
    await openTaskById(mainWindow, idleId)
    await showInSlayMode(mainWindow, taskId)
    await expect(
      mainWindow.locator(
        `[data-slay-mode-page="${taskId}"] [data-testid="browser-tab-strip"] [role="button"]:not(:has(.lucide-plus))`
      )
    ).toHaveCount(2)
    await leaveSlayMode(mainWindow, taskId)
  })
})
