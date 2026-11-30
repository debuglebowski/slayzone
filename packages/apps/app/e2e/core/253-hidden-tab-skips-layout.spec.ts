import type { Page } from '@playwright/test'
import { test, expect, seed, openTaskById, resetApp, TEST_PROJECT_PATH } from '../fixtures/electron'

// A hidden task tab must be skipped by layout. Every open tab stays mounted;
// hidden by `visibility: hidden` alone, all of them stayed laid out, so a
// window-wide change (app zoom, window resize) re-laid-out every open tab and
// fired every hidden tab's ResizeObservers — ~1.1s per zoom step with 58 tabs
// open. `content-visibility: hidden` skips the subtree; `checkVisibility()`
// (no options) reports skipped content as not visible, `visibility` does not.
test.describe('Hidden task tab: skipped by layout', () => {
  const paneContentVisible = (page: Page, taskId: string) =>
    page.evaluate((id) => {
      const pane = document.querySelector(`[data-task-pane-id="${id}"]`)
      const inner = pane?.querySelector('*')
      if (!inner) throw new Error(`pane ${id} has no content`)
      return inner.checkVisibility()
    }, taskId)

  test('an inactive tab pane skips its content; reactivating shows it again', async ({
    mainWindow
  }) => {
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const p = await s.createProject({
      name: 'Hidden Layout',
      color: '#22c55e',
      path: TEST_PROJECT_PATH
    })
    const a = await s.createTask({ projectId: p.id, title: 'HL background task', status: 'todo' })
    const b = await s.createTask({ projectId: p.id, title: 'HL foreground task', status: 'todo' })
    await s.refreshData()

    await openTaskById(mainWindow, a.id)
    await expect.poll(() => paneContentVisible(mainWindow, a.id)).toBe(true)

    await openTaskById(mainWindow, b.id)
    await expect.poll(() => paneContentVisible(mainWindow, a.id)).toBe(false)
    expect(await paneContentVisible(mainWindow, b.id)).toBe(true)

    await openTaskById(mainWindow, a.id)
    await expect.poll(() => paneContentVisible(mainWindow, a.id)).toBe(true)
  })
})
