import type { Page } from '@playwright/test'
import {
  test,
  expect,
  seed,
  resetApp,
  openProjectSettings,
  closeSettingsView,
  openTaskById,
  showProjectBoard,
  TEST_PROJECT_PATH
} from '../fixtures/electron'

// Task estimates (projects-contracts estimates.ts): a new project starts on the T-shirt
// scale (this one is seeded with estimates off); a project picks a scale in its Tasks settings, a task's estimate is picked in its sidebar, and the
// board shows it on the card and summed in the column header.

// Project 'Estimate Proj' → sidebar letters 'ES'.
const ABBREV = 'ES'

const visible = (page: Page, testId: string) => page.locator(`[data-testid="${testId}"]:visible`)

test.describe('Task estimates', () => {
  let projectId = ''
  let pickedId = ''

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const p = await s.createProject({
      name: 'Estimate Proj',
      color: '#22c55e',
      path: TEST_PROJECT_PATH
    })
    projectId = p.id
    await mainWindow.evaluate(
      (id) => window.getTrpcVanillaClient().projects.update.mutate({ id, estimateScale: null }),
      projectId
    )
    pickedId = (await s.createTask({ projectId, title: 'Estimate picked task', status: 'todo' })).id
    // Estimated before the project turns estimates on: hidden until then.
    const pre = await s.createTask({ projectId, title: 'Estimate seeded task', status: 'todo' })
    await s.updateTask({ id: pre.id, taskSizeEstimate: 3 })
    await s.refreshData()
  })

  test('estimates off: no chip, no column total, no picker', async ({ mainWindow: page }) => {
    await showProjectBoard(page, ABBREV, 'Estimate seeded task')
    await expect(visible(page, 'task-estimate')).toHaveCount(0)
    await expect(visible(page, 'estimate-total')).toHaveCount(0)

    await openTaskById(page, pickedId)
    await expect(visible(page, 'task-estimate-card')).toHaveCount(0)
  })

  test('the project picks a scale in its Tasks settings', async ({ mainWindow: page }) => {
    const settings = await openProjectSettings(page, ABBREV, 'tasks/general')
    await settings.locator('#estimate-scale').click()
    await page.getByRole('option', { name: 'T-shirt (XS, S, M, L, XL)' }).click()
    await settings.getByRole('button', { name: 'Save' }).click()
    await expect
      .poll(async () => {
        const projects = (await seed(page).getProjects()) as Array<{
          id: string
          estimate_scale?: string | null
        }>
        return projects.find((x) => x.id === projectId)?.estimate_scale
      })
      .toBe('tshirt')
    await closeSettingsView(page)
  })

  test("a task's estimate is picked in its sidebar", async ({ mainWindow: page }) => {
    await seed(page).refreshData()
    await openTaskById(page, pickedId)
    const card = visible(page, 'task-estimate-card')
    await expect(card).toBeVisible()
    await card.getByRole('combobox', { name: 'Estimate' }).click()
    await page.getByRole('option', { name: 'L', exact: true }).click()
    await expect
      .poll(async () => {
        const tasks = (await seed(page).getTasks()) as Array<{
          id: string
          task_size_estimate?: number
        }>
        return tasks.find((t) => t.id === pickedId)?.task_size_estimate
      })
      .toBe(5)
  })

  test('the board shows each estimate and the column total', async ({ mainWindow: page }) => {
    await seed(page).refreshData()
    await showProjectBoard(page, ABBREV, 'Estimate picked task')
    const picked = page
      .locator('[data-task-id]:visible')
      .filter({ hasText: 'Estimate picked task' })
    await expect(picked.getByTestId('task-estimate')).toHaveText('L')
    const seeded = page
      .locator('[data-task-id]:visible')
      .filter({ hasText: 'Estimate seeded task' })
    await expect(seeded.getByTestId('task-estimate')).toHaveText('M')
    // Both sit in Todo: 5 + 3.
    await expect(visible(page, 'estimate-total').filter({ hasText: '8' })).toHaveCount(1)
  })
})
