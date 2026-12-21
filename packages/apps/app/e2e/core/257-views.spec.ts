import fs from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import {
  test,
  expect,
  seed,
  resetApp,
  TEST_PROJECT_PATH,
  cliRoot,
  cliEnv,
  createIsolatedGitRepo,
  openTaskById
} from '../fixtures/electron'
import { getMainSessionId, waitForPtySession } from '../fixtures/terminal'
import { addViewPanel, enableViews } from '../fixtures/views'
import {
  getViewState,
  getViewsForTask,
  testInvoke,
  waitForLoadComplete
} from '../fixtures/browser-view'
import { homeTempDir, removeHomeTempDirs } from '../fixtures/home-temp-dirs'

// Views (docs/plans/spaces-and-views.md, phase 2): the sidebar lists them; a click shows
// one in the Home tab. "Needs me" is a Tasks panel of the tasks in Needs you (by the Needs
// you rules: in a started column, its main agent stopped). A view's panels can be added, and its layout is kept. Tasks is the Home
// board of the view's project, or of every project (260 covers it in depth); a Web page
// shows its URL in a browser view of the view's own (`view:<viewId>`).

interface ViewStore {
  __slayzone_tabStore: {
    getState: () => {
      activeViewId: string | null
      activeTabIndex: number
      tabs: { type: string; taskId?: string }[]
      views: {
        id: string
        layout: {
          instances: Record<string, { kind: string; settings: Record<string, unknown> }>
        } | null
      }[]
      createView: (name?: string) => string
      openView: (id: string | null) => void
      updateView: (id: string, patch: { projectIds: string[] }) => void
    }
    setState: (s: object) => void
  }
}

const viewStore = (page: Page) => ({
  /** A new view, shown in the Home tab: its id. */
  create: (name: string) =>
    page.evaluate(
      (n) => (window as unknown as ViewStore).__slayzone_tabStore.getState().createView(n),
      name
    ),
  open: (id: string | null) =>
    page.evaluate(
      (v) => (window as unknown as ViewStore).__slayzone_tabStore.getState().openView(v),
      id
    ),
  setScope: (id: string, scope: string | null) =>
    page.evaluate(
      ({ v, p }) =>
        (window as unknown as ViewStore).__slayzone_tabStore
          .getState()
          .updateView(v, { projectIds: p ? [p] : [] }),
      { v: id, p: scope }
    ),
  selectProject: (projectId: string) =>
    page.evaluate(
      (p) =>
        (window as unknown as ViewStore).__slayzone_tabStore.setState({ selectedProjectId: p }),
      projectId
    ),
  /** The panels of a view's saved layout. */
  instances: (id: string) =>
    page.evaluate((v) => {
      const s = (window as unknown as ViewStore).__slayzone_tabStore.getState()
      return Object.values(s.views.find((x) => x.id === v)?.layout?.instances ?? {})
    }, id),
  activeTab: () =>
    page.evaluate(() => {
      const s = (window as unknown as ViewStore).__slayzone_tabStore.getState()
      const tab = s.tabs[s.activeTabIndex]
      return { type: tab?.type ?? null, taskId: tab?.taskId ?? null }
    })
})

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

test.describe('Views', () => {
  test.describe.configure({ timeout: 90_000 })
  let hub = ''
  let taskId = ''
  let projectId = ''
  let scopedProjectId = ''
  let scopedTaskId = ''

  test.beforeAll(async ({ electronApp, mainWindow }) => {
    await resetApp(mainWindow)
    await enableViews(mainWindow)
    hub = cliEnv(await cliRoot(electronApp)).SLAYZONE_HUB_ADDRESS!
    expect(hub).toBeTruthy()
    const s = seed(mainWindow)
    const p = await s.createProject({ name: 'Views', color: '#a855f7', path: TEST_PROJECT_PATH })
    projectId = p.id
    // A plain shell agent: its main session settles at `idle` (a stopped agent).
    const t = await s.createTask({
      projectId: p.id,
      title: 'Asking task',
      status: 'todo',
      agentId: 'terminal'
    })
    taskId = t.id
    const scoped = await s.createProject({
      name: 'Scoped',
      color: '#14b8a6',
      path: createIsolatedGitRepo(`views-scoped-${Date.now()}`)
    })
    scopedProjectId = scoped.id
    scopedTaskId = (
      await s.createTask({ projectId: scoped.id, title: 'Scoped task', status: 'todo' })
    ).id
    await s.refreshData()
    // Its agent stopped, the task In progress: it needs you (the Needs you rules).
    await openTaskById(mainWindow, taskId)
    await waitForPtySession(mainWindow, getMainSessionId(taskId))
    await expect.poll(() => mainState(mainWindow, taskId)).toBe('idle')
    await s.updateTask({ id: taskId, status: 'in_progress' })
    await s.refreshData()
    // The Views section lives in the tree sidebar's Today space (spaces are off by default).
    await mainWindow.evaluate(() =>
      (
        window as unknown as {
          __slayzone_tabStore: {
            setState: (s: { sidebarView: string; spacesEnabled: boolean }) => void
          }
        }
      ).__slayzone_tabStore.setState({ sidebarView: 'tree', spacesEnabled: true })
    )
  })

  test.afterAll(() => removeHomeTempDirs())

  async function api(method: 'GET' | 'POST', route: string, body?: object) {
    const res = await fetch(`http://${hub}${route}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-slayzone-caller': 'agent' },
      body: body ? JSON.stringify(body) : undefined
    })
    return { status: res.status }
  }

  test('Needs me shows the tasks that need you, in one Tasks panel', async ({
    mainWindow: page
  }) => {
    const views = page.getByTestId('sidebar-views')
    await expect(views).toBeVisible()
    await views.locator('[data-view-id="view-needs-me"] button').first().click()
    const viewPage = page.locator('[data-testid="view-page"][data-view-id="view-needs-me"]')
    await expect(viewPage).toBeVisible()
    const board = viewPage.getByTestId('view-tasks-panel')
    await expect(board.getByText('Asking task', { exact: true })).toBeVisible({ timeout: 20_000 })
    // The other task has no agent, but sits in Todo: nothing of it needs you.
    await expect(board.getByText('Scoped task', { exact: true })).toHaveCount(0)
  })

  test('a new view: add Activity, and the layout is kept', async ({ mainWindow: page }) => {
    await page.getByTestId('sidebar-new-view').click()
    const viewPage = page.getByTestId('view-page')
    await expect(viewPage).toBeVisible()
    // A new view opens its settings first (e2e 264 covers them).
    await page.getByTestId('view-config-done').click()
    await expect(page.getByTestId('view-config')).toHaveCount(0)
    await addViewPanel(page, viewPage, 'activity')
    const activity = viewPage.getByTestId('view-activity-panel')
    await expect(activity).toBeVisible()
    // The panels fit the page: no strip wider than its box, no sideways scrollbar.
    await expect
      .poll(() =>
        viewPage.evaluate((el) => {
          const strip = el.querySelector('[data-testid="view-strip"]')
          return !!strip && [el, strip].every((n) => n.scrollWidth <= n.clientWidth + 1)
        })
      )
      .toBe(true)
    // An agent's note shows, with its task.
    const posted = await api('POST', `/api/tasks/${taskId}/reports`, {
      type: 'note',
      text: 'Patch is ready',
      author: { type: 'agent', id: 'claude-code' }
    })
    expect(posted.status).toBe(200)
    const note = activity.locator('[data-testid="view-activity-row"][data-type="note"]')
    await expect(note).toContainText('Patch is ready', { timeout: 15_000 })
    await expect
      .poll(() =>
        page.evaluate(() => {
          const store = (
            window as unknown as {
              __slayzone_tabStore: {
                getState: () => {
                  activeViewId: string | null
                  views: {
                    id: string
                    layout: { instances: Record<string, { kind: string }> } | null
                  }[]
                }
              }
            }
          ).__slayzone_tabStore.getState()
          const view = store.views.find((v) => v.id === store.activeViewId)
          return Object.values(view?.layout?.instances ?? {}).map((i) => i.kind)
        })
      )
      .toContain('activity')
  })

  test("Tasks: every project's board, or the view's project's; a click opens the task", async ({
    mainWindow: page
  }) => {
    const views = viewStore(page)
    await views.selectProject(projectId)
    const viewId = await views.create('Board view')
    const viewPage = page.locator(`[data-testid="view-page"][data-view-id="${viewId}"]`)
    await expect(viewPage).toBeVisible()
    await addViewPanel(page, viewPage, 'tasks')
    const board = viewPage.getByTestId('view-tasks-panel')
    // No scope: every project's tasks on one board, whatever is selected.
    await expect(board.getByText('Asking task', { exact: true })).toBeVisible({ timeout: 15_000 })
    await expect(board.getByText('Scoped task', { exact: true })).toBeVisible()

    // Scoped to a project: that project's board, whatever is selected.
    await views.setScope(viewId, scopedProjectId)
    const card = board.getByText('Scoped task', { exact: true })
    await expect(card).toBeVisible({ timeout: 15_000 })
    await expect(board.getByText('Asking task', { exact: true })).toHaveCount(0)
    expect((await views.instances(viewId)).map((i) => i.kind)).toEqual(['tasks'])

    await card.click()
    await expect.poll(() => views.activeTab()).toEqual({ type: 'task', taskId: scopedTaskId })
    await views.open(viewId)
    await expect(viewPage).toBeVisible()
  })

  test("Web page: Add panel asks for its URL, then shows it in the view's browser view", async ({
    mainWindow: page
  }) => {
    // Under $HOME: the file protocol serves nothing outside it.
    const dir = homeTempDir('view-web')
    fs.writeFileSync(
      path.join(dir, 'view-page.html'),
      '<!doctype html><title>View page</title><h1>view page</h1>'
    )
    const url = `file://${path.join(dir, 'view-page.html')}`
    const views = viewStore(page)
    const viewId = await views.create('Web view')
    const viewPage = page.locator(`[data-testid="view-page"][data-view-id="${viewId}"]`)
    await expect(viewPage).toBeVisible()
    await addViewPanel(page, viewPage, 'web')

    const web = viewPage.getByTestId('view-web-panel')
    const prompt = web.getByTestId('web-page-prompt')
    await expect(prompt).toBeVisible()
    await prompt.getByTestId('web-page-url-input').fill(url)
    await prompt.getByTestId('web-page-url-submit').click()
    await expect(prompt).toHaveCount(0)
    expect(await views.instances(viewId)).toEqual([
      expect.objectContaining({ kind: 'web', settings: expect.objectContaining({ url }) })
    ])

    // The page loads in a browser view keyed by the view, and shows.
    const owner = `view:${viewId}`
    const shownViews = async () => {
      const ids = await getViewsForTask(page, owner)
      const shown = await Promise.all(
        ids.map((id) => testInvoke(page, 'browser:is-view-natively-visible', id))
      )
      return ids.filter((_, i) => shown[i] === true)
    }
    const expectShownPage = async () => {
      await expect.poll(shownViews, { timeout: 15_000 }).toHaveLength(1)
      expect(await getViewsForTask(page, owner)).toHaveLength(1)
      const [browserView] = await shownViews()
      await waitForLoadComplete(page, browserView, 'view-page.html')
      expect((await getViewState(page, browserView))?.title).toBe('View page')
    }
    await expectShownPage()

    // Another page in the Home tab: nothing of this view shows over it. Back: the page again.
    await views.open(null)
    await expect.poll(shownViews).toEqual([])
    await views.open(viewId)
    await expectShownPage()
  })
})
