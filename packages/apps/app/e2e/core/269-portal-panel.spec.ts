import type { Page } from '@playwright/test'
import { test, expect, seed, resetApp, TEST_PROJECT_PATH } from '../fixtures/electron'
import { addViewPanel, enableViews, openViewAddPanel } from '../fixtures/views'

// A view's Portal panel shows the whole page of a task you pick: its header and layout,
// the page its tab shows. A task's page lives in one place per window: pointing the Portal
// at a task takes the page from its tab, "Open in its tab" gives it back, and the place
// without it says where it is, with "Show here". The switcher sits after the title.

interface ViewStore {
  __slayzone_tabStore: {
    getState: () => {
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
      openTask: (taskId: string) => void
    }
  }
}

const store = (page: Page) => ({
  createView: (name: string) =>
    page.evaluate(
      (n) => (window as unknown as ViewStore).__slayzone_tabStore.getState().createView(n),
      name
    ),
  openView: (id: string) =>
    page.evaluate(
      (v) => (window as unknown as ViewStore).__slayzone_tabStore.getState().openView(v),
      id
    ),
  openTask: (id: string) =>
    page.evaluate(
      (t) => (window as unknown as ViewStore).__slayzone_tabStore.getState().openTask(t),
      id
    ),
  portalSettings: (id: string) =>
    page.evaluate((v) => {
      const s = (window as unknown as ViewStore).__slayzone_tabStore.getState()
      const inst = Object.values(s.views.find((x) => x.id === v)?.layout?.instances ?? {})
      return inst.find((i) => i.kind === 'portal')?.settings ?? null
    }, id),
  activeTab: () =>
    page.evaluate(() => {
      const s = (window as unknown as ViewStore).__slayzone_tabStore.getState()
      const tab = s.tabs[s.activeTabIndex]
      return { type: tab?.type ?? null, taskId: tab?.taskId ?? null }
    })
})

test.describe('Portal panel', () => {
  test.describe.configure({ timeout: 120_000 })
  let first = ''
  let second = ''

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    await enableViews(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Portal P',
      color: '#8b5cf6',
      path: TEST_PROJECT_PATH
    })
    // Plain shell agents: the page shows a real agent without starting a provider.
    first = (
      await s.createTask({
        projectId: project.id,
        title: 'Portal first',
        status: 'todo',
        agentId: 'terminal'
      })
    ).id
    second = (
      await s.createTask({
        projectId: project.id,
        title: 'Portal second',
        status: 'todo',
        agentId: 'terminal'
      })
    ).id
    await s.refreshData()
  })

  test('⋮ → Add panel lists the Portal under Tasks', async ({ mainWindow: page }) => {
    const id = await store(page).createView('Portal menu view')
    const viewPage = page.locator(`[data-testid="view-page"][data-view-id="${id}"]`)
    const menu = await openViewAddPanel(page, viewPage)
    await expect(
      menu.getByRole('group', { name: 'Tasks' }).getByTestId('view-add-portal')
    ).toHaveText('Portal')
    await page.keyboard.press('Escape')
  })

  test('pick a task: its whole page shows; the page moves between the Portal and its tab', async ({
    mainWindow: page
  }) => {
    // The first task's tab is open before the Portal points at it.
    await store(page).openTask(first)
    const firstPane = page.locator(`[data-task-pane-id="${first}"]`)
    await expect(firstPane.locator('[data-testid="agent-trigger"]').first()).toBeVisible({
      timeout: 20_000
    })

    const id = await store(page).createView('Portal view')
    const viewPage = page.locator(`[data-testid="view-page"][data-view-id="${id}"]`)
    await expect(viewPage).toBeVisible()
    await addViewPanel(page, viewPage, 'portal')
    const portal = viewPage.getByTestId('view-portal-panel')
    await expect(portal).toBeVisible()

    // Nothing picked: the list. Picking takes the page from its tab.
    await portal.getByTestId(`portal-pick-${first}`).click()
    await expect.poll(() => store(page).portalSettings(id)).toEqual({ taskId: first })
    // The whole page: its header (title, switcher) and its agent.
    await expect(portal.locator('input[aria-label="Task title"]')).toHaveValue('Portal first', {
      timeout: 20_000
    })
    await expect(portal.getByTestId('portal-switcher')).toBeVisible()
    await expect(portal.locator('[data-testid="agent-trigger"]').first()).toBeVisible({
      timeout: 20_000
    })
    await expect(portal.getByTestId('task-page-elsewhere')).toHaveCount(0)
    // The tab says where it is.
    await expect(firstPane.getByTestId('task-page-elsewhere')).toContainText(
      'the Portal panel in Portal view'
    )

    // Open in its tab: the tab takes the page back; the Portal says where it is.
    await portal.getByTestId('portal-open-task').click()
    await expect.poll(() => store(page).activeTab()).toEqual({ type: 'task', taskId: first })
    await expect(firstPane.getByTestId('task-page-elsewhere')).toHaveCount(0)
    await expect(firstPane.locator('[data-testid="agent-trigger"]:visible').first()).toBeVisible({
      timeout: 20_000
    })
    await expect(portal.getByTestId('task-page-elsewhere')).toContainText('its task tab')

    // Back to the view: coming on screen takes nothing. Show here does.
    await store(page).openView(id)
    await expect(portal.getByTestId('task-page-elsewhere')).toBeVisible()
    await expect(portal.getByTestId('portal-title')).toHaveText('Portal first')
    await portal.getByTestId('task-page-show-here').click()
    await expect(portal.getByTestId('task-page-elsewhere')).toHaveCount(0)
    await expect(portal.locator('input[aria-label="Task title"]')).toHaveValue('Portal first')
    // (The tab is in the background: there, not visible.)
    await expect(firstPane.getByTestId('task-page-elsewhere')).toHaveCount(1)

    // Switch task from the header: the second task shows; the first's tab gets its page back.
    await portal.getByTestId('portal-switcher').click()
    await page.getByTestId(`portal-pick-${second}`).click()
    await expect.poll(() => store(page).portalSettings(id)).toEqual({ taskId: second })
    await expect(portal.locator('input[aria-label="Task title"]')).toHaveValue('Portal second', {
      timeout: 20_000
    })
    await expect(firstPane.getByTestId('task-page-elsewhere')).toHaveCount(0)
  })
})
