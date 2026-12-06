import type { Locator, Page } from '@playwright/test'
import { test, expect, seed, resetApp, TEST_PROJECT_PATH } from '../fixtures/electron'
import { openTaskViaSearch } from '../fixtures/browser-view'

// The task title row: status icon, title, then quiet chips for the parent task
// (click = open it) and the project. The project chip only shows when the user has
// more than one project.

const parentChip = (page: Page): Locator =>
  page.locator('[data-testid="task-header-parent"]:visible')
const projectChip = (page: Page): Locator =>
  page.locator('[data-testid="task-header-project"]:visible')
const titleInput = (page: Page): Locator => page.locator('input[aria-label="Task title"]:visible')

test.describe('Task title row chips', () => {
  let projectId = ''

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const p = await s.createProject({
      name: 'Chip Home',
      color: '#0ea5e9',
      path: TEST_PROJECT_PATH
    })
    projectId = p.id
    const parent = await s.createTask({ projectId, title: 'Chip parent task', status: 'todo' })
    await s.createTask({
      projectId,
      parentId: parent.id,
      title: 'Chip child task',
      status: 'in_progress'
    })
    await s.createTask({ projectId, title: 'Chip lone task', status: 'todo' })
    await s.refreshData()
  })

  test('a subtask shows its parent after the title; one project shows no project chip', async ({
    mainWindow: page
  }) => {
    await openTaskViaSearch(page, 'Chip child task')
    await expect(titleInput(page)).toHaveValue('Chip child task')
    await expect(parentChip(page)).toHaveText('Chip parent task')
    await expect(projectChip(page)).toHaveCount(0)

    // The parent chip sits after the title.
    const titleBox = await titleInput(page).boundingBox()
    const chipBox = await parentChip(page).boundingBox()
    expect(chipBox!.x).toBeGreaterThan(titleBox!.x)

    // Clicking it opens the parent (the old tab's header may show briefly while
    // the tab switch lands, so wait for the visible titles to settle).
    await parentChip(page).click()
    await expect
      .poll(() =>
        titleInput(page).evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))
      )
      .toEqual(['Chip parent task'])
    await expect(parentChip(page)).toHaveCount(0)
  })

  test('with two projects the project chip shows the task’s project', async ({
    mainWindow: page
  }) => {
    const s = seed(page)
    await s.createProject({ name: 'Chip Other', color: '#f97316', path: TEST_PROJECT_PATH })
    await s.refreshData()

    await openTaskViaSearch(page, 'Chip lone task')
    await expect(titleInput(page)).toHaveValue('Chip lone task')
    await expect(projectChip(page)).toHaveText('Chip Home')
    await expect(parentChip(page)).toHaveCount(0)

    await openTaskViaSearch(page, 'Chip child task')
    await expect(parentChip(page)).toHaveText('Chip parent task')
    await expect(projectChip(page)).toHaveText('Chip Home')
  })
})
