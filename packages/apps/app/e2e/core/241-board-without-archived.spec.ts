import type { Page } from '@playwright/test'
import {
  test,
  expect,
  seed,
  resetApp,
  openTaskById,
  goHome,
  clickProject,
  TEST_PROJECT_PATH
} from '../fixtures/electron'

// The board leaves archived tasks out (`archived: 'exclude'`): about half a long-lived
// workspace's rows. What shows archived tasks holds them beside it — a tab open on one,
// "Show archived" (spec 18) — and an unarchived task comes back onto the board.

const boardIds = (page: Page) =>
  page.evaluate(async () => {
    const board = (await window
      .getTrpcVanillaClient()
      .task.loadBoardData.query({ rows: 'card', archived: 'exclude' })) as {
      tasks: { id: string }[]
      archivedExcluded?: boolean
    }
    return { ids: board.tasks.map((t) => t.id), excluded: board.archivedExcluded === true }
  })

const tabTitles = (page: Page) =>
  page.evaluate(() =>
    (
      window as unknown as {
        __slayzone_tabStore: { getState(): { tabs: { taskId?: string; title?: string }[] } }
      }
    ).__slayzone_tabStore
      .getState()
      .tabs.filter((t) => t.taskId)
      .map((t) => t.title)
  )

test.describe('Board without archived tasks', () => {
  test('archived rows are left out of the board the app loads', async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const p = await s.createProject({
      name: 'No Archive',
      color: '#64748b',
      path: TEST_PROJECT_PATH
    })
    const live = await s.createTask({ projectId: p.id, title: 'Still live', status: 'todo' })
    const old = await s.createTask({ projectId: p.id, title: 'Long gone', status: 'done' })
    await s.archiveTask(old.id)
    const board = await boardIds(mainWindow)
    expect(board.excluded).toBe(true)
    expect(board.ids).toContain(live.id)
    expect(board.ids).not.toContain(old.id)
  })

  test('a tab open on an archived task keeps it across a full board reload', async ({
    mainWindow
  }) => {
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const p = await s.createProject({
      name: 'Tab Archive',
      color: '#0f766e',
      path: TEST_PROJECT_PATH
    })
    const a = await s.createTask({ projectId: p.id, title: 'Archived but open', status: 'todo' })
    await s.refreshData()
    await openTaskById(mainWindow, a.id)
    // Archiving closes the task's tab; the user opens it again (e.g. from the archive).
    await s.archiveTask(a.id)
    await expect.poll(() => tabTitles(mainWindow)).toEqual([])
    await openTaskById(mainWindow, a.id)
    await s.refreshData() // a full reload: the board no longer holds it
    await mainWindow.waitForTimeout(1_500)
    expect(await tabTitles(mainWindow)).toContain('Archived but open')
    // Still in the app's task list (held beside the board), not closed as deleted.
    const held = await mainWindow.evaluate(
      (id) =>
        (
          window as unknown as {
            __slayzone_tabStore: { getState(): { _taskLookup: { tasks: { id: string }[] } } }
          }
        ).__slayzone_tabStore
          .getState()
          ._taskLookup.tasks.some((t) => t.id === id),
      a.id
    )
    expect(held).toBe(true)
  })

  test('an unarchived task comes back onto the board', async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const p = await s.createProject({
      name: 'Back Again',
      color: '#b45309',
      path: TEST_PROJECT_PATH
    })
    const a = await s.createTask({ projectId: p.id, title: 'Back from archive', status: 'todo' })
    await s.archiveTask(a.id)
    await s.refreshData()
    await goHome(mainWindow)
    await clickProject(mainWindow, 'BA')
    await expect(mainWindow.locator('p').filter({ hasText: 'Back from archive' })).not.toBeVisible()
    await mainWindow.evaluate(
      (id) => window.getTrpcVanillaClient().task.unarchive.mutate({ id }),
      a.id
    )
    await expect(mainWindow.locator('p').filter({ hasText: 'Back from archive' })).toBeVisible({
      timeout: 5_000
    })
  })
})
