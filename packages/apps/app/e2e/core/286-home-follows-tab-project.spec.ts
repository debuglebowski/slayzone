import {
  test,
  expect,
  seed,
  goHome,
  openTaskById,
  resetApp,
  TEST_PROJECT_PATH
} from '../fixtures/electron'

// Activating a task in another project re-selects that project; the home board follows
// it. While home is hidden the board's re-render for the new project waits for idle
// (it must not ride in the commit that paints the task), so going home — right away or
// later — must still show the newly selected project's board.
test.describe('home board follows the active tab project', () => {
  test('cross-project switch, then home: the new project board shows', async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const a = await s.createProject({
      name: 'Alpha Home',
      color: '#0ea5e9',
      path: TEST_PROJECT_PATH
    })
    const b = await s.createProject({
      name: 'Beta Home',
      color: '#f97316',
      path: TEST_PROJECT_PATH
    })
    const a1 = await s.createTask({ projectId: a.id, title: 'Alpha tab task', status: 'todo' })
    const b1 = await s.createTask({ projectId: b.id, title: 'Beta tab task', status: 'todo' })
    await s.createTask({ projectId: a.id, title: 'Alpha board card', status: 'todo' })
    await s.createTask({ projectId: b.id, title: 'Beta board card', status: 'todo' })
    await s.refreshData()

    const alphaCard = mainWindow.getByText('Alpha board card', { exact: true })
    const betaCard = mainWindow.getByText('Beta board card', { exact: true })

    await openTaskById(mainWindow, a1.id)
    await goHome(mainWindow)
    await expect(alphaCard).toBeVisible()
    await expect(betaCard).not.toBeVisible()

    // Home right away: the switch's idle catch-up has not necessarily run.
    await openTaskById(mainWindow, b1.id)
    await goHome(mainWindow)
    await expect(betaCard).toBeVisible()
    await expect(alphaCard).not.toBeVisible()

    // Home after the hidden board caught up.
    await openTaskById(mainWindow, a1.id)
    await mainWindow.waitForTimeout(1_000)
    await goHome(mainWindow)
    await expect(alphaCard).toBeVisible()
    await expect(betaCard).not.toBeVisible()
  })
})
