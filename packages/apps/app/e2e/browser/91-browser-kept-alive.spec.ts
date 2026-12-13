/**
 * A task's browser tabs outlive the panel that shows them (`browser-view-keeper.ts`):
 * when no page renders the task — SuperSlay moved on, the page moved places — its web
 * views are parked live, not destroyed. They come back as they were (same view: page,
 * typed text, no reload) and the task's agent drives them meanwhile (`slay tasks
 * browser`). Closing the browser panel or the task's tab ends them.
 */
import type { Page } from '@playwright/test'
import { spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'
import {
  test,
  expect,
  seed,
  resetApp,
  enableSuperSlayLab,
  openTaskById,
  cliRoot,
  cliEnv,
  TEST_PROJECT_PATH
} from '../fixtures/electron'
import {
  ensureBrowserPanelHidden,
  ensureBrowserPanelVisible,
  urlInput,
  getActiveViewId,
  getViewsForTask,
  testInvoke,
  waitForLoadComplete
} from '../fixtures/browser-view'
import { getMainSessionId, waitForPtySession } from '../fixtures/terminal'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SLAY_JS = path.resolve(__dirname, '..', '..', '..', 'cli', 'dist', 'slay.js')

const superslay = (page: Page) => page.getByTestId('superslay')
const shownTaskId = (page: Page) => page.getByTestId('superslay-task').getAttribute('data-task-id')
const superslayPage = (page: Page, taskId: string) =>
  page.locator(`[data-superslay-page="${taskId}"]`)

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

/** A key on SuperSlay's own control (⇧Esc takes the keys back from the task first). */
async function press(page: Page, key: string): Promise<void> {
  if ((await superslay(page).getAttribute('data-mode')) === 'task') {
    await page.keyboard.press('Shift+Escape')
    await expect(superslay(page)).toHaveAttribute('data-mode', 'control')
  }
  await page.getByTestId('superslay-exit').focus()
  await page.keyboard.press(key)
}

const js = (page: Page, viewId: string, code: string) =>
  testInvoke(page, 'browser:execute-js', viewId, code)

test.describe('Browser tabs kept alive off screen', () => {
  let root = ''
  let fixtureUrl = ''
  let taskA = ''
  let viewId = ''

  function slay(taskId: string, ...args: string[]) {
    const r = spawnSync('node', [SLAY_JS, ...args], {
      env: { ...cliEnv(root), SLAYZONE_TASK_ID: taskId },
      encoding: 'utf8'
    })
    return { status: r.status, stdout: r.stdout, stderr: r.stderr }
  }

  test.beforeAll(async ({ electronApp, mainWindow }) => {
    if (!fs.existsSync(SLAY_JS)) {
      throw new Error(`CLI not built. Run: pnpm --filter @slayzone/cli build\nExpected: ${SLAY_JS}`)
    }
    // SuperSlay is a labs feature; the flag is this device's, so set it before the reset.
    await enableSuperSlayLab(mainWindow)
    await resetApp(mainWindow)
    root = await cliRoot(electronApp)
    // Under the test project (in $HOME): a file outside it is refused.
    const file = path.join(TEST_PROJECT_PATH, 'kept.html')
    fs.writeFileSync(file, '<!doctype html><html><body><input id="q"></body></html>')
    fixtureUrl = `file://${file}`

    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Kept Browser',
      color: '#0ea5e9',
      path: TEST_PROJECT_PATH
    })
    const task = (title: string) =>
      s.createTask({ projectId: project.id, title, status: 'todo', agentId: 'terminal' })
    const a = await task('Kept A')
    const b = await task('Kept B')
    const idle = await task('Not waiting')
    taskA = a.id
    // Stopped shells, so both wait on you in SuperSlay; A has waited longest.
    for (const t of [a, b]) {
      await openTaskById(mainWindow, t.id)
      await waitForPtySession(mainWindow, getMainSessionId(t.id))
      await expect.poll(() => mainState(mainWindow, t.id)).toBe('idle')
    }
    // A's browser panel on: SuperSlay shows it with the task.
    await openTaskById(mainWindow, a.id)
    await ensureBrowserPanelVisible(mainWindow)

    // Neither open as a tab: SuperSlay alone renders them. Closing the tab ends A's views.
    await openTaskById(mainWindow, idle.id)
    await closeTaskTab(mainWindow, a.id)
    await closeTaskTab(mainWindow, b.id)
    await expect.poll(async () => (await getViewsForTask(mainWindow, a.id)).length).toBe(0)
    await s.updateTask({ id: a.id, needsAttention: true, acknowledged: false })
    await s.updateTask({ id: b.id, needsAttention: true, acknowledged: false })
    await s.refreshData()
  })

  test.afterAll(async ({ mainWindow }) => {
    await seed(mainWindow).setSetting('superslay', '{}')
  })

  test('SuperSlay moving past a task parks its browser, live', async ({ mainWindow }) => {
    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(superslay(mainWindow)).toBeVisible()
    await expect.poll(() => shownTaskId(mainWindow)).toBe(taskA)
    // Its browser panel as the task saved it: on.
    await expect(superslayPage(mainWindow, taskA).getByTestId('browser-tab-strip')).toBeVisible()
    viewId = await getActiveViewId(mainWindow, taskA)
    // A's agent opens the page.
    const nav = slay(taskA, 'tasks', 'browser', 'navigate', fixtureUrl)
    expect(nav.status, nav.stderr).toBe(0)
    await waitForLoadComplete(mainWindow, viewId, 'kept.html')
    // Typed text, and a mark a reload would wipe.
    await js(mainWindow, viewId, "document.getElementById('q').value = 'typed'; window.__kept = 1")

    // Acknowledge: A leaves the queue, SuperSlay moves on and unmounts A's page.
    await press(mainWindow, 'a')
    // It asks first (294-superslay-confirm): ⏎ runs it.
    await expect(mainWindow.getByTestId('superslay-confirm-ok')).toBeFocused()
    await mainWindow.keyboard.press('Enter')
    await expect.poll(() => shownTaskId(mainWindow), { timeout: 15_000 }).not.toBe(taskA)
    await expect(superslayPage(mainWindow, taskA)).toHaveCount(0, { timeout: 15_000 })

    expect(await getViewsForTask(mainWindow, taskA)).toEqual([viewId])
    expect(await js(mainWindow, viewId, 'window.__kept')).toBe(1)
  })

  test("the task's agent drives the parked browser", async () => {
    const url = slay(taskA, 'tasks', 'browser', 'url')
    expect(url.status, url.stderr).toBe(0)
    expect(url.stdout).toContain('kept.html')

    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'slay-kept-shot-')), 'a.png')
    const shot = slay(taskA, 'tasks', 'browser', 'screenshot', '--output', out)
    expect(shot.status, shot.stderr).toBe(0)
    expect([...fs.readFileSync(out).subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47])
  })

  test('the task shown again takes the same view back: no reload, text kept', async ({
    mainWindow
  }) => {
    await mainWindow.getByTestId('superslay-exit').click()
    await expect(superslay(mainWindow)).toBeHidden()
    await openTaskById(mainWindow, taskA)
    // Its browser panel as the task saved it: on. (⌘B while the page still loads
    // would close it once mounted, and a closed panel ends its browser.)
    await expect(urlInput(mainWindow)).toBeVisible()
    expect(await getViewsForTask(mainWindow, taskA)).toEqual([viewId])
    expect(await js(mainWindow, viewId, 'window.__kept')).toBe(1)
    expect(await js(mainWindow, viewId, "document.getElementById('q').value")).toBe('typed')
  })

  test('closing the browser panel ends its browser', async ({ mainWindow }) => {
    await ensureBrowserPanelHidden(mainWindow)
    await expect.poll(async () => (await getViewsForTask(mainWindow, taskA)).length).toBe(0)
    const url = slay(taskA, 'tasks', 'browser', 'url')
    expect(url.status).not.toBe(0)

    // Opened again: a new view (the page reloads), not the closed one.
    await ensureBrowserPanelVisible(mainWindow)
    await expect.poll(() => getViewsForTask(mainWindow, taskA)).toHaveLength(1)
    expect(await getViewsForTask(mainWindow, taskA)).not.toEqual([viewId])
  })

  test("closing the task's tab ends its browser", async ({ mainWindow }) => {
    await closeTaskTab(mainWindow, taskA)
    await expect.poll(async () => (await getViewsForTask(mainWindow, taskA)).length).toBe(0)
  })
})
