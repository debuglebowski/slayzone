import type { Locator, Page } from '@playwright/test'
import { test, expect, seed, resetApp, TEST_PROJECT_PATH } from '../fixtures/electron'
import { addViewPanel, enableViews } from '../fixtures/views'
import { dragTo, settled } from '../fixtures/task-layout'

// A view's panels move by drag and drop like a task's: by their header (a lone panel), or
// by their tab. A Portal panel drags by its task's header; a panel of the task inside it
// moves within the task, never the Portal.

interface ViewStore {
  __slayzone_tabStore: {
    getState: () => {
      views: {
        id: string
        layout: {
          columns: { slots: { tabs: { instanceId: string }[] }[] }[]
          instances: Record<string, { kind: string }>
        } | null
      }[]
      createView: (name?: string) => string
    }
  }
}

/** `[[kinds]]` per slot, per column, of a view's layout. */
const shapeOf = (page: Page, id: string) =>
  page.evaluate((v) => {
    const l = (window as unknown as ViewStore).__slayzone_tabStore
      .getState()
      .views.find((x) => x.id === v)?.layout
    return (l?.columns ?? []).map((c) =>
      c.slots.map((s) => s.tabs.map((t) => l?.instances[t.instanceId]?.kind ?? '?'))
    )
  }, id)

test.describe('View panels: drag and drop', () => {
  test.describe.configure({ timeout: 120_000 })
  let taskId = ''

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    await enableViews(mainWindow)
    const s = seed(mainWindow)
    const p = await s.createProject({ name: 'View dnd', color: '#0ea5e9', path: TEST_PROJECT_PATH })
    taskId = (
      await s.createTask({
        projectId: p.id,
        title: 'View dnd task',
        status: 'todo',
        agentId: 'terminal'
      })
    ).id
    await s.refreshData()
  })

  async function viewWith(page: Page, name: string, kinds: string[]) {
    const id = await page.evaluate(
      (n) => (window as unknown as ViewStore).__slayzone_tabStore.getState().createView(n),
      name
    )
    const viewPage = page.locator(`[data-testid="view-page"][data-view-id="${id}"]`)
    await expect(viewPage).toBeVisible()
    for (const k of kinds) await addViewPanel(page, viewPage, k)
    const frame = (kind: string): Locator => viewPage.locator(`[data-panel-id^="${kind}:"]`).first()
    const header = (kind: string): Locator => frame(kind).locator('[data-panel-header]').first()
    return { id, viewPage, frame, header }
  }

  test('a lone panel dragged by its header merges into another, and splits back out', async ({
    mainWindow: page
  }) => {
    const { id, viewPage, frame, header } = await viewWith(page, 'Dnd view', [
      'activity',
      'timeline'
    ])
    await expect.poll(() => shapeOf(page, id)).toEqual([[['activity']], [['timeline']]])

    await dragTo(page, header('timeline'), frame('activity'), 0.5, 0.6)
    await expect.poll(() => shapeOf(page, id)).toEqual([[['activity', 'timeline']]])
    await settled(page)

    // Its tab dragged to the group's right edge (the Timeline is the shown tab now): a group
    // of its own again.
    const tab = viewPage.locator('[data-panel-tab^="timeline:"]:visible').first()
    await dragTo(page, tab, frame('timeline'), 0.95, 0.6)
    await expect.poll(() => shapeOf(page, id)).toEqual([[['activity']], [['timeline']]])
    await settled(page)
  })

  test('a Portal drags by its task header; a panel inside it moves within the task', async ({
    mainWindow: page
  }) => {
    const { id, viewPage, frame } = await viewWith(page, 'Dnd portal view', ['activity', 'portal'])
    await viewPage.getByTestId(`portal-pick-${taskId}`).click()
    const portal = frame('portal')
    await expect(portal.locator('input[aria-label="Task title"]')).toHaveValue('View dnd task', {
      timeout: 20_000
    })
    await expect.poll(() => shapeOf(page, id)).toEqual([[['activity']], [['portal']]])

    // A panel of the task (its agent) dropped on the Activity panel: the view keeps its
    // layout — the drag is the task's own.
    const inner = portal.locator('[data-panel-id] [data-panel-header]').first()
    await dragTo(page, inner, frame('activity'), 0.5, 0.6)
    await settled(page)
    expect(await shapeOf(page, id)).toEqual([[['activity']], [['portal']]])

    // The task's header (not its title field) moves the Portal: onto Activity, a tab of it.
    const grip = portal.locator('header[data-panel-header]')
    await expect(grip).toHaveCount(1)
    const g = await grip.boundingBox()
    if (!g) throw new Error('no task header')
    // The header's right half holds the controls; grab its empty middle.
    await page.mouse.move(g.x + g.width * 0.45, g.y + g.height / 2)
    await page.mouse.down()
    const a = await frame('activity').boundingBox()
    if (!a) throw new Error('no activity panel')
    await page.mouse.move(g.x + g.width * 0.45 + 12, g.y + 4, { steps: 4 })
    await page.mouse.move(a.x + a.width / 2, a.y + a.height * 0.6, { steps: 12 })
    await page.mouse.move(a.x + a.width / 2 + 1, a.y + a.height * 0.6, { steps: 2 })
    await page.mouse.up()
    await expect.poll(() => shapeOf(page, id)).toEqual([[['activity', 'portal']]])
    await settled(page)
  })
})
