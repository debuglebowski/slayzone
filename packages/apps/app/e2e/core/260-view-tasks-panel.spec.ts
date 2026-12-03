import type { Page } from '@playwright/test'
import {
  test,
  expect,
  seed,
  resetApp,
  TEST_PROJECT_PATH,
  cliRoot,
  cliEnv,
  createIsolatedGitRepo
} from '../fixtures/electron'
import { addViewPanel, enableViews } from '../fixtures/views'

// A view's Tasks panel (docs/plans/spaces-and-views.md): the Home board across every
// project of a view on one board, as a List, a Board or a Map, with card properties
// from agents' reports (Asks, Latest note, Progress) and orchestration (grouping by
// Orchestrator; the Map links each task to whoever controls it). Its Filter and
// Display are the panel's own settings.

interface TabStore {
  __slayzone_tabStore: {
    getState: () => {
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

const tabStore = (page: Page) => ({
  create: (name: string) =>
    page.evaluate(
      (n) => (window as unknown as TabStore).__slayzone_tabStore.getState().createView(n),
      name
    ),
  setScope: (id: string, scope: string | null) =>
    page.evaluate(
      ({ v, p }) =>
        (window as unknown as TabStore).__slayzone_tabStore
          .getState()
          .updateView(v, { projectIds: p ? [p] : [] }),
      { v: id, p: scope }
    ),
  /** The saved settings of a view's Tasks panel. */
  boardSettings: (id: string) =>
    page.evaluate((v) => {
      const view = (window as unknown as TabStore).__slayzone_tabStore
        .getState()
        .views.find((x) => x.id === v)
      const tasks = Object.values(view?.layout?.instances ?? {}).find((i) => i.kind === 'tasks')
      return (tasks?.settings.board ?? null) as {
        viewMode?: string
        cardProperties?: Record<string, boolean>
      } | null
    }, id)
})

test.describe('View Tasks panel', () => {
  test.describe.configure({ timeout: 120_000 })
  let hub = ''
  const ids = {
    alpha: '',
    beta: '',
    orchestrator: '',
    worker: '',
    betaWorker: '',
    solo: ''
  }

  async function api<T>(method: 'POST' | 'PUT', route: string, body: object) {
    const res = await fetch(`http://${hub}${route}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-slayzone-caller': 'agent' },
      body: JSON.stringify(body)
    })
    expect(res.status).toBe(200)
    return (await res.json()) as { ok: boolean; data: T }
  }
  const report = (taskId: string, body: object) =>
    api('POST', `/api/tasks/${taskId}/reports`, {
      author: { type: 'agent', id: 'claude-code' },
      ...body
    })

  test.beforeAll(async ({ electronApp, mainWindow }) => {
    await resetApp(mainWindow)
    await enableViews(mainWindow)
    hub = cliEnv(await cliRoot(electronApp)).SLAYZONE_HUB_ADDRESS!
    expect(hub).toBeTruthy()
    const s = seed(mainWindow)
    const alpha = await s.createProject({
      name: 'Alpha',
      color: '#a855f7',
      path: TEST_PROJECT_PATH
    })
    const beta = await s.createProject({
      name: 'Beta',
      color: '#14b8a6',
      path: createIsolatedGitRepo(`view-tasks-beta-${Date.now()}`)
    })
    ids.alpha = alpha.id
    ids.beta = beta.id
    const task = async (projectId: string, title: string) =>
      (await s.createTask({ projectId, title, status: 'todo' })).id
    ids.orchestrator = await task(alpha.id, 'Alpha orchestrator')
    ids.worker = await task(alpha.id, 'Alpha worker')
    ids.betaWorker = await task(beta.id, 'Beta worker')
    ids.solo = await task(beta.id, 'Beta solo')
    await s.refreshData()

    // The orchestrator controls a task of each project.
    for (const id of [ids.worker, ids.betaWorker])
      await api('PUT', `/api/tasks/${id}/controller`, { controllerId: ids.orchestrator })
    // The worker reported: a note, a question, two todos of three done.
    await report(ids.worker, { type: 'note', text: 'Old news' })
    await report(ids.worker, { type: 'note', text: 'Root cause found' })
    await report(ids.worker, { type: 'ask', text: 'Pin the SDK?' })
    await report(ids.worker, { type: 'todo', item: 'repro', text: 'Repro', state: 'done' })
    await report(ids.worker, { type: 'todo', item: 'fix', text: 'Fix', state: 'done' })
    await report(ids.worker, { type: 'todo', item: 'e2e', text: 'E2e', state: 'doing' })
    // Beta's solo task asks the user directly (nobody controls it).
    await report(ids.solo, { type: 'ask', text: 'Which region?' })
  })

  test('a view across two projects shows both projects on one board', async ({
    mainWindow: page
  }) => {
    const views = tabStore(page)
    const viewId = await views.create('Everything')
    const viewPage = page.locator(`[data-testid="view-page"][data-view-id="${viewId}"]`)
    await expect(viewPage).toBeVisible()
    await addViewPanel(page, viewPage, 'tasks')
    const board = viewPage.getByTestId('view-tasks-panel')

    // Every project's tasks, on one board: one Todo column holds both projects' tasks.
    const todo = board.getByTestId('kanban-column').filter({ hasText: 'Todo' }).first()
    // (By card: a controlled task's card also names its orchestrator.)
    for (const id of [ids.orchestrator, ids.worker, ids.betaWorker, ids.solo])
      await expect(todo.locator(`[data-task-id="${id}"]`)).toBeVisible({ timeout: 15_000 })
    // Each card says its project.
    const soloCard = board.locator(`[data-task-id="${ids.solo}"]`)
    await expect(soloCard.getByTestId('card-project')).toHaveText('Beta')

    // The Project filter keeps one project's tasks.
    await viewPage.getByTestId('board-filter').click()
    await page.getByTestId(`board-filter-project-${ids.beta}`).click()
    await expect(board.getByText('Alpha worker', { exact: true })).toHaveCount(0)
    await expect(board.getByText('Beta solo', { exact: true })).toBeVisible()
    await page.getByTestId(`board-filter-project-${ids.beta}`).click()
    await page.keyboard.press('Escape')
    await expect(board.getByText('Alpha worker', { exact: true })).toBeVisible()

    // Scoped to one project: that project's board only.
    await views.setScope(viewId, ids.beta)
    await expect(board.getByText('Alpha worker', { exact: true })).toHaveCount(0, {
      timeout: 15_000
    })
    await expect(board.getByText('Beta solo', { exact: true })).toBeVisible()
    await views.setScope(viewId, null)
    await expect(board.getByText('Alpha worker', { exact: true })).toBeVisible({
      timeout: 15_000
    })
  })

  test('card properties show asks, the latest note and progress; Display toggles them', async ({
    mainWindow: page
  }) => {
    const views = tabStore(page)
    const viewId = await views.create('Props')
    const viewPage = page.locator(`[data-testid="view-page"][data-view-id="${viewId}"]`)
    await addViewPanel(page, viewPage, 'tasks')
    const board = viewPage.getByTestId('view-tasks-panel')
    const card = board.locator(`[data-task-id="${ids.worker}"]`)
    await expect(card.getByTestId('card-note')).toHaveText('Root cause found', {
      timeout: 15_000
    })
    await expect(card.getByTestId('card-asks')).toHaveText('1 ask')
    await expect(card.getByTestId('card-progress')).toContainText('2/3')
    // Controlled by the orchestrator, which controls two.
    await expect(card.getByTestId('card-controlled-by')).toHaveText('Alpha orchestrator')
    await expect(
      board.locator(`[data-task-id="${ids.orchestrator}"]`).getByTestId('card-orchestrates')
    ).toHaveText('2')

    // Display › Card properties: Latest note and Asks off.
    await viewPage.getByTestId('board-display').click()
    await page.getByTestId('card-prop-note').click()
    await page.getByTestId('card-prop-asks').click()
    await expect(card.getByTestId('card-note')).toHaveCount(0)
    await expect(card.getByTestId('card-asks')).toHaveCount(0)
    await expect(card.getByTestId('card-progress')).toBeVisible()
    // Saved with the panel, not globally.
    await expect
      .poll(() => views.boardSettings(viewId))
      .toMatchObject({ cardProperties: { note: false, asks: false, progress: true } })

    // The List shows the same properties.
    await page.getByTestId('card-prop-note').click()
    await page.getByTestId('board-mode-list').click()
    await page.keyboard.press('Escape')
    await expect(
      board.getByText('Alpha worker', { exact: true }).locator('..').getByTestId('card-note')
    ).toHaveText('Root cause found')
    await expect.poll(() => views.boardSettings(viewId)).toMatchObject({ viewMode: 'list' })
  })

  test('grouping by Orchestrator, then the Map links each task to whoever controls it', async ({
    mainWindow: page
  }) => {
    const views = tabStore(page)
    const viewId = await views.create('Fleet')
    const viewPage = page.locator(`[data-testid="view-page"][data-view-id="${viewId}"]`)
    await addViewPanel(page, viewPage, 'tasks')
    const board = viewPage.getByTestId('view-tasks-panel')
    await expect(board.getByText('Alpha worker', { exact: true })).toBeVisible({
      timeout: 15_000
    })

    // Board grouped by Orchestrator: the orchestrator's column holds what it controls.
    await viewPage.getByTestId('board-display').click()
    await page.getByTestId('board-grouping').click()
    await page.getByRole('option', { name: 'Orchestrator' }).click()
    await page.keyboard.press('Escape')
    const orchColumn = board
      .getByTestId('kanban-column')
      .filter({ has: page.getByRole('heading', { name: 'Alpha orchestrator' }) })
    await expect(orchColumn.getByText('Alpha worker', { exact: true })).toBeVisible()
    await expect(orchColumn.getByText('Beta worker', { exact: true })).toBeVisible()
    const free = board
      .getByTestId('kanban-column')
      .filter({ has: page.getByRole('heading', { name: 'Not controlled' }) })
    await expect(free.getByText('Beta solo', { exact: true })).toBeVisible()
    await expect(free.getByText('Alpha orchestrator', { exact: true })).toBeVisible()

    // Map, by orchestrator: You in the middle, the workers linked to the orchestrator.
    await viewPage.getByTestId('board-display').click()
    await page.getByTestId('board-mode-map').click()
    await page.keyboard.press('Escape')
    const map = board.getByTestId('task-map')
    await expect(map.getByTestId('map-you')).toBeVisible()
    await expect(
      map.locator(`[data-testid="map-edge"][data-from="${ids.worker}"]`)
    ).toHaveAttribute('data-to', ids.orchestrator, { timeout: 15_000 })
    await expect(
      map.locator(`[data-testid="map-edge"][data-from="${ids.betaWorker}"]`)
    ).toHaveAttribute('data-to', ids.orchestrator)
    await expect(
      map.locator(`[data-testid="map-edge"][data-from="${ids.orchestrator}"]`)
    ).toHaveAttribute('data-to', 'you')
    // The worker waits on a question its orchestrator holds; Beta solo's is for you.
    await expect(
      map.locator(`[data-testid="map-node"][data-task-id="${ids.worker}"]`)
    ).toHaveAttribute('data-state', 'waiting')
    await expect(map.locator('[data-testid="map-question"][data-held]')).toHaveCount(1)
    await expect(map.getByTestId('map-you')).toContainText('1 question for you')

    // Another grouping: one zone per project.
    await viewPage.getByTestId('board-display').click()
    await page.getByTestId('board-grouping').click()
    await page.getByRole('option', { name: 'Project' }).click()
    await page.keyboard.press('Escape')
    await expect(map.getByTestId('map-zone')).toHaveCount(2)
    await expect(map.locator(`[data-testid="map-zone"][data-zone-id="${ids.beta}"]`)).toContainText(
      'Beta'
    )

    // A dot with a question opens it in the Inbox (this view has none: Needs me).
    await map.locator(`[data-testid="map-node"][data-task-id="${ids.solo}"] circle`).last().click()
    const inbox = page.locator('[data-testid="view-page"][data-view-id="view-needs-me"]')
    await expect(inbox.getByTestId('inbox-card')).toContainText('Which region?', {
      timeout: 15_000
    })
  })
})
