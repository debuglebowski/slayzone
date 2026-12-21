import type { Locator, Page } from '@playwright/test'
import {
  test,
  expect,
  seed,
  resetApp,
  TEST_PROJECT_PATH,
  openTaskById,
  goHome
} from '../fixtures/electron'
import { enableViews } from '../fixtures/views'
import { getMainSessionId, waitForPtySession } from '../fixtures/terminal'

// Spaces, what phase 3 left (docs/plans/spaces-and-views.md): the studio canvas zooms
// (bottom right, next to Mock / Real data); the Views block draws its views as a list,
// cards with a summary line, or chips, with or without their counts; the Views space
// ships as cards.

interface Store {
  __slayzone_tabStore: {
    getState: () => {
      applySpace: (id: string) => void
      setSpaceSwitcher: (s: string) => void
      spaces: {
        id: string
        blocks: { id: string; type: string; config: Record<string, unknown> }[]
      }[]
    }
    setState: (s: object) => void
  }
}

const block = (scope: Page | Locator, type: string) =>
  scope.locator(`[data-testid="space-block"][data-block-type="${type}"]`)

async function openStudio(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Spaces…' }).click()
  const studio = page.getByTestId('spaces-studio')
  await expect(studio).toBeVisible()
  return studio
}

/** Pick an option of a select in the Today Views block's settings in the studio. */
async function setViewsBlock(page: Page, studio: Locator, label: string, option: string) {
  const target = studio.locator(
    '[data-testid="space-artboard"][data-space-id="today"] [data-testid="studio-block"][data-block-type="views"]'
  )
  const select = page.getByTestId('studio-popover').getByRole('combobox', { name: label })
  // Its popover opens at once and stays (the More menu that opened the studio hands
  // focus back to its button meanwhile): no second click.
  if (!(await select.isVisible())) await target.click()
  await select.click()
  await page.getByRole('option', { name: option, exact: true }).click()
  await expect(select).toHaveText(option)
}

test.describe('Spaces leftovers', () => {
  test.describe.configure({ timeout: 90_000 })
  let taskId = ''

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    await enableViews(mainWindow)
    const s = seed(mainWindow)
    const p = await s.createProject({
      name: 'Leftovers',
      color: '#3b82f6',
      path: TEST_PROJECT_PATH
    })
    // A plain shell agent: its main session settles at `idle` (a stopped agent).
    taskId = (
      await s.createTask({
        projectId: p.id,
        title: 'Leftover task',
        status: 'todo',
        agentId: 'terminal'
      })
    ).id
    await s.refreshData()
    // Its agent stopped, the task In progress: it needs you (the Needs you rules), so the
    // views that count Needs you show 1.
    await openTaskById(mainWindow, taskId)
    await waitForPtySession(mainWindow, getMainSessionId(taskId))
    await expect
      .poll(() =>
        mainWindow.evaluate(
          (sid) =>
            (
              window as unknown as {
                __slayzone_terminalStateStore: { getState: () => { byId: Record<string, string> } }
              }
            ).__slayzone_terminalStateStore.getState().byId[sid],
          getMainSessionId(taskId)
        )
      )
      .toBe('idle')
    await s.updateTask({ id: taskId, status: 'in_progress' })
    await s.refreshData()
    // Back on Home: the task's terminal would take the focus the studio's popovers need.
    await goHome(mainWindow)
    await mainWindow.evaluate(() => {
      const store = (window as unknown as Store).__slayzone_tabStore
      // Spaces are off by default (experimental); this spec uses them.
      store.setState({ sidebarView: 'tree', spacesEnabled: true })
      store.getState().setSpaceSwitcher('top')
      store.getState().applySpace('today')
    })
  })

  test('the studio canvas zooms: out, in, back to 100 %, within 40–140 %', async ({
    mainWindow: page
  }) => {
    const studio = await openStudio(page)
    const zoom = studio.getByTestId('spaces-zoom')
    const board = studio.getByTestId('spaces-board')
    await expect(zoom).toHaveText('100%')
    const artboard = studio.locator('[data-testid="space-artboard"][data-space-id="today"]')
    const fullWidth = (await artboard.boundingBox())!.width

    await studio.getByRole('button', { name: 'Zoom out' }).click()
    await studio.getByRole('button', { name: 'Zoom out' }).click()
    await expect(zoom).toHaveText('80%')
    await expect(board).toHaveCSS('zoom', '0.8')
    // The artboards are drawn smaller (CSS zoom keeps their layout, scaled).
    await expect
      .poll(async () => Math.round(((await artboard.boundingBox())!.width / fullWidth) * 10))
      .toBe(8)
    // Blocks stay selectable at any zoom: the settings open next to the clicked block.
    await artboard.locator('[data-testid="studio-block"][data-block-type="views"]').click()
    await expect(page.getByTestId('studio-popover')).toBeVisible()

    await zoom.click()
    await expect(zoom).toHaveText('100%')
    for (let i = 0; i < 4; i++) await studio.getByRole('button', { name: 'Zoom in' }).click()
    await expect(zoom).toHaveText('140%')
    await expect(studio.getByRole('button', { name: 'Zoom in' })).toBeDisabled()
    await zoom.click()
    for (let i = 0; i < 6; i++) await studio.getByRole('button', { name: 'Zoom out' }).click()
    await expect(zoom).toHaveText('40%')
    await expect(studio.getByRole('button', { name: 'Zoom out' })).toBeDisabled()
    await zoom.click()
    await expect(zoom).toHaveText('100%')
    await studio.getByTestId('spaces-studio-done').click()
    await expect(studio).toHaveCount(0)
  })

  test('the studio opens as it was left: preview data, zoom and scroll', async ({
    mainWindow: page
  }) => {
    let studio = await openStudio(page)
    await studio.getByRole('radio', { name: 'Real data' }).click()
    await studio.getByRole('button', { name: 'Zoom out' }).click()
    const canvas = studio.getByTestId('spaces-canvas')
    await canvas.evaluate((el) => el.scrollTo(300, 0))
    // Past the scroll's save delay.
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (
              window as unknown as {
                __slayzone_tabStore: { getState: () => { spacesStudio: { scrollLeft: number } } }
              }
            ).__slayzone_tabStore.getState().spacesStudio.scrollLeft
        )
      )
      .toBe(300)
    await studio.getByTestId('spaces-studio-done').click()
    await expect(studio).toHaveCount(0)

    studio = await openStudio(page)
    await expect(studio.getByRole('radio', { name: 'Real data' })).toHaveAttribute(
      'aria-checked',
      'true'
    )
    await expect(studio.getByTestId('spaces-zoom')).toHaveText('90%')
    await expect
      .poll(() => studio.getByTestId('spaces-canvas').evaluate((el) => el.scrollLeft))
      .toBe(300)
    // Back as the other tests expect it.
    await studio.getByRole('radio', { name: 'Mock data' }).click()
    await studio.getByTestId('spaces-zoom').click()
    await studio.getByTestId('spaces-studio-done').click()
  })

  test('the Views block: list, cards with a summary, chips; counts on or off', async ({
    mainWindow: page
  }) => {
    const views = block(page, 'views').getByTestId('sidebar-views')
    // Today: a list with counts — Needs me and Overview count the tasks in Needs you.
    await expect(views).toHaveAttribute('data-style', 'list')
    const needsMe = views.locator('[data-view-id="view-needs-me"]')
    await expect(needsMe.getByTestId('sidebar-view-badge')).toHaveText('1', { timeout: 20_000 })

    // In the studio: Style › Cards, then Chips; Counts › Hide.
    const studio = await openStudio(page)
    await setViewsBlock(page, studio, 'Style', 'Cards')
    await studio.getByTestId('spaces-studio-done').click()
    await expect(studio).toHaveCount(0)

    await expect(views).toHaveAttribute('data-style', 'cards')
    await expect(needsMe).toHaveAttribute('data-style', 'cards')
    await expect(needsMe.getByTestId('sidebar-view-summary')).toHaveText('1 need you · Needs me')
    await expect(
      views.locator('[data-view-id="view-overview"]').getByTestId('sidebar-view-summary')
    ).toHaveText('1 need you')
    // A card opens its view.
    await needsMe.getByRole('button', { name: 'Needs me', exact: true }).click()
    await expect(
      page.locator('[data-testid="view-page"][data-view-id="view-needs-me"]')
    ).toBeVisible()
    await expect(needsMe).toHaveAttribute('data-active', 'true')

    const studio2 = await openStudio(page)
    await setViewsBlock(page, studio2, 'Style', 'Chips')
    const counts = page.getByTestId('studio-popover').getByRole('switch', { name: 'Show counts' })
    await counts.click()
    await expect(counts).toHaveAttribute('aria-checked', 'false')
    await studio2.getByTestId('spaces-studio-done').click()
    await expect(studio2).toHaveCount(0)

    await expect(views).toHaveAttribute('data-style', 'chips')
    await expect(needsMe).toHaveAttribute('data-style', 'chips')
    await expect(views.getByTestId('sidebar-view-badge')).toHaveCount(0)
    // A chip opens its view; right-click configures it.
    await views.locator('[data-view-id="view-overview"]').click()
    await expect(
      page.locator('[data-testid="view-page"][data-view-id="view-overview"]')
    ).toBeVisible()
    await needsMe.click({ button: 'right' })
    await expect(page.getByTestId('view-config')).toBeVisible()
    await page.getByTestId('view-config-done').click()

    const saved = await page.evaluate(
      () =>
        (window as unknown as Store).__slayzone_tabStore
          .getState()
          .spaces.find((s) => s.id === 'today')!
          .blocks.find((b) => b.type === 'views')!.config
    )
    expect(saved).toMatchObject({ style: 'chips', counts: false })

    // The Views space ships as cards.
    await page.evaluate(() =>
      (window as unknown as Store).__slayzone_tabStore.getState().applySpace('views')
    )
    await expect(block(page, 'views').getByTestId('sidebar-views')).toHaveAttribute(
      'data-style',
      'cards'
    )
  })
})
