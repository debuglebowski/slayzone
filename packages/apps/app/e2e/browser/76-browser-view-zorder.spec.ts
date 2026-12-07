import {
  test,
  expect,
  seed,
  resetApp,
  openTaskByTitle,
  TEST_PROJECT_PATH
} from '../fixtures/electron'
import {
  testInvoke,
  ensureBrowserPanelVisible,
  getAllViewIds,
  getActiveViewId,
  getViewsForTask,
  pinBrowserToolbarItem
} from '../fixtures/browser-view'
import { getTestUrl, TEST_HOST_MATCH } from '../fixtures/test-server'

test.describe('Browser view z-ordering (NativeViewLayer)', () => {
  let taskId: string

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    // Dismiss any startup dialogs (onboarding) that call hideAll
    await mainWindow.keyboard.press('Escape').catch(() => {})
    // Fixed wait: there may be no dialog at all, so nothing to wait on.
    await mainWindow.waitForTimeout(300)
    await testInvoke(mainWindow, 'browser:show-all')

    const s = seed(mainWindow)
    const p = await s.createProject({ name: 'ZOrder T', color: '#0ea5e9', path: TEST_PROJECT_PATH })
    const t = await s.createTask({ projectId: p.id, title: 'ZOrder task', status: 'todo' })
    taskId = t.id
    await s.refreshData()
    await openTaskByTitle(mainWindow, 'ZOrder task')
  })

  test('REAL dialog hides browser views, closing restores them', async ({ mainWindow }) => {
    // Ensure clean state
    await testInvoke(mainWindow, 'browser:show-all')
    await ensureBrowserPanelVisible(mainWindow)
    const viewId = await getActiveViewId(mainWindow, taskId)

    await testInvoke(mainWindow, 'browser:navigate', viewId, await getTestUrl('/'))
    await expect
      .poll(
        async () => {
          return (await testInvoke(mainWindow, 'browser:get-url', viewId)) as string
        },
        { timeout: 15000 }
      )
      .toContain(TEST_HOST_MATCH)

    // View should be visible before dialog
    await expect
      .poll(
        async () => {
          return (await testInvoke(
            mainWindow,
            'browser:is-view-natively-visible',
            viewId
          )) as boolean
        },
        { timeout: 5000 }
      )
      .toBe(true)

    // Open a dialog by clicking sidebar plus button
    const createBtn = mainWindow.locator('[data-slot="sidebar"] button:has(.lucide-plus)').first()
    if (await createBtn.isVisible().catch(() => false)) {
      await createBtn.click()
    } else {
      await mainWindow.keyboard.press('Meta+n')
    }

    const overlay = mainWindow.locator('[data-slot="dialog-overlay"]')
    await overlay.waitFor({ state: 'visible', timeout: 5000 })

    // The browser view should hide while the dialog overlay is open.
    await expect
      .poll(
        async () => {
          return (await testInvoke(
            mainWindow,
            'browser:is-view-natively-visible',
            viewId
          )) as boolean
        },
        { timeout: 3000 }
      )
      .toBe(false)

    // Close dialog
    await mainWindow.keyboard.press('Escape')
    await overlay.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {})

    // The browser view should restore after the dialog closes.
    await expect
      .poll(
        async () => {
          return (await testInvoke(
            mainWindow,
            'browser:is-view-natively-visible',
            viewId
          )) as boolean
        },
        { timeout: 3000 }
      )
      .toBe(true)
  })

  test('views survive hideAll/showAll cycle', async ({ mainWindow }) => {
    await ensureBrowserPanelVisible(mainWindow)
    const viewId = await getActiveViewId(mainWindow, taskId)

    // hideAll simulates what NativeViewLayer does when dialog opens. Fixed waits
    // below: give a wrongful async view teardown time to happen before asserting.
    await testInvoke(mainWindow, 'browser:hide-all')
    await mainWindow.waitForTimeout(200)

    // showAll simulates what NativeViewLayer does when dialog closes
    await testInvoke(mainWindow, 'browser:show-all')
    await mainWindow.waitForTimeout(200)

    const viewsAfter = await getAllViewIds(mainWindow)
    expect(viewsAfter).toContain(viewId)
  })

  test('views survive multiple hideAll/showAll cycles', async ({ mainWindow }) => {
    await ensureBrowserPanelVisible(mainWindow)
    const viewId = await getActiveViewId(mainWindow, taskId)

    for (let i = 0; i < 5; i++) {
      await testInvoke(mainWindow, 'browser:hide-all')
      await testInvoke(mainWindow, 'browser:show-all')
    }

    const viewsAfter = await getAllViewIds(mainWindow)
    expect(viewsAfter).toContain(viewId)
  })

  test('views do NOT hide for dropdown menus', async ({ mainWindow }) => {
    await ensureBrowserPanelVisible(mainWindow)
    const viewsBefore = await getAllViewIds(mainWindow)

    // Open a dropdown in the browser toolbar
    await pinBrowserToolbarItem(mainWindow, 'import-url')
    const importBtn = mainWindow
      .locator('[data-browser-panel]')
      .first()
      .locator('button[aria-label="Import URL from another task"]')
      .first()

    if (await importBtn.isVisible().catch(() => false)) {
      await importBtn.click()
      // Fixed wait: give a wrongful hide/teardown time to happen.
      await mainWindow.waitForTimeout(100)

      // Views should still exist
      const viewsAfter = await getAllViewIds(mainWindow)
      expect(viewsAfter.length).toBeGreaterThanOrEqual(viewsBefore.length)

      await mainWindow.keyboard.press('Escape')
    }
  })

  test('hideAll/showAll IPC works directly', async ({ mainWindow }) => {
    await ensureBrowserPanelVisible(mainWindow)
    await getActiveViewId(mainWindow, taskId)

    // hideAll (fixed waits: give a wrongful async teardown time to happen)
    await testInvoke(mainWindow, 'browser:hide-all')
    await mainWindow.waitForTimeout(100)

    // showAll
    await testInvoke(mainWindow, 'browser:show-all')
    await mainWindow.waitForTimeout(100)

    // Views should still exist
    const views = await getAllViewIds(mainWindow)
    expect(views.length).toBeGreaterThan(0)
  })

  test('hideAll is idempotent', async ({ mainWindow }) => {
    await ensureBrowserPanelVisible(mainWindow)
    await getActiveViewId(mainWindow, taskId)

    // Call hideAll twice — should not throw
    await testInvoke(mainWindow, 'browser:hide-all')
    await testInvoke(mainWindow, 'browser:hide-all')

    // Restore
    await testInvoke(mainWindow, 'browser:show-all')
  })

  test('showAll is idempotent', async ({ mainWindow }) => {
    await ensureBrowserPanelVisible(mainWindow)
    await getActiveViewId(mainWindow, taskId)

    // Call showAll twice — should not throw
    await testInvoke(mainWindow, 'browser:show-all')
    await testInvoke(mainWindow, 'browser:show-all')
  })

  test('a view parked before ever being on screen gets its size and stays live', async ({
    mainWindow
  }) => {
    // Seen live 2026-11-04: a background task's browser created at the 1x1
    // placeholder and parked off-window kept a 1x1 page forever (a fully
    // off-window view's native host ignores setBounds) and the page was
    // `hidden` (rAF stopped) — agents got empty dashboards.
    // Isolated from the real task's panel: own task id, and a web-panel view in
    // the web-panel partition (browser-tab kind would be registered with the
    // extension system). Main refuses any partition that is not a browser-panel
    // one (isBrowserPanelPartition). Same manager bounds path as a browser tab.
    const viewId = (await testInvoke(mainWindow, 'browser:create-view', {
      taskId: 'park-size-probe-task',
      tabId: 'park-size-probe',
      partition: 'persist:web-panels',
      url: await getTestUrl('/'),
      bounds: { x: 0, y: 0, width: 1, height: 1 },
      kind: 'web-panel'
    })) as string
    expect(viewId).toBeTruthy()
    const viewport = () =>
      testInvoke(
        mainWindow,
        'browser:execute-js',
        viewId,
        '`${innerWidth}x${innerHeight} ${document.visibilityState}`'
      )
    try {
      await expect
        .poll(async () => (await testInvoke(mainWindow, 'browser:get-url', viewId)) as string, {
          timeout: 15_000
        })
        .toContain(TEST_HOST_MATCH)
      await expect.poll(viewport, { timeout: 10_000 }).toMatch(/^1x1 /)

      await testInvoke(mainWindow, 'browser:set-bounds', viewId, {
        x: -20000,
        y: -20000,
        width: 800,
        height: 600
      })
      await expect.poll(viewport, { timeout: 5_000 }).toBe('800x600 visible')

      // Resizing while still parked reaches the page too.
      await testInvoke(mainWindow, 'browser:set-bounds', viewId, {
        x: -20000,
        y: -20000,
        width: 900,
        height: 700
      })
      await expect.poll(viewport, { timeout: 5_000 }).toBe('900x700 visible')

      // Live, not just sized: animation frames keep running while parked
      // (rAF-driven charts draw).
      const frames = (await testInvoke(
        mainWindow,
        'browser:execute-js',
        viewId,
        'new Promise((r) => { let n = 0; const t = () => { n++; requestAnimationFrame(t) }; requestAnimationFrame(t); setTimeout(() => r(n), 500) })'
      )) as number
      expect(frames).toBeGreaterThan(5)
    } finally {
      await testInvoke(mainWindow, 'browser:destroy-view', viewId)
    }
  })

  test('inactive task views are offscreen (Bug 2)', async ({ mainWindow }) => {
    await ensureBrowserPanelVisible(mainWindow)
    const viewIdA = await getActiveViewId(mainWindow, taskId)

    // Create a second task
    const s = seed(mainWindow)
    const t2 = await s.createTask({
      projectId: (
        await mainWindow.evaluate(() => window.getTrpcVanillaClient().projects.list.query())
      ).find((p) => p.name === 'ZOrder T')!.id,
      title: 'ZOrder task B',
      status: 'todo'
    })
    await s.refreshData()

    // Open second task
    // `openTaskByTitle`, not `openTaskViaSearch`: the search flow can select the
    // wrong result under load, or spawn a temporary scratch task that steals the
    // active tab — the fixtures document it as the deterministic replacement.
    await openTaskByTitle(mainWindow, 'ZOrder task B')
    await ensureBrowserPanelVisible(mainWindow)

    // Contract (useBrowserViewBounds offScreen): when the parent task tab hides,
    // the active browser sub-tab KEEPS PAINTING (video keeps playing) and is
    // parked off-screen at (-20000,-20000) — it does NOT flip visible=false.
    // Poll bounds rather than reading once: the park is applied by a renderer
    // effect after the tab switch.
    await expect
      .poll(
        async () => {
          const bounds = (await testInvoke(
            mainWindow,
            'browser:get-actual-native-bounds',
            viewIdA
          )) as { x: number; y: number } | null
          return bounds ? bounds.x <= -10_000 && bounds.y <= -10_000 : false
        },
        { timeout: 10_000 }
      )
      .toBe(true)
    expect(
      (await testInvoke(mainWindow, 'browser:is-view-natively-visible', viewIdA)) as boolean
    ).toBe(true)

    // Task B's views should be on screen
    const viewsB = await getViewsForTask(mainWindow, t2.id)
    if (viewsB.length > 0) {
      const boundsB = (await testInvoke(
        mainWindow,
        'browser:get-actual-native-bounds',
        viewsB[0]
      )) as { x: number }
      expect(boundsB.x).toBeGreaterThanOrEqual(0)
    }

    // Switch back to task A — its views should restore on-screen
    await openTaskByTitle(mainWindow, 'ZOrder task')
    await expect
      .poll(
        async () => {
          const bounds = (await testInvoke(
            mainWindow,
            'browser:get-actual-native-bounds',
            viewIdA
          )) as { x: number } | null
          return bounds ? bounds.x >= 0 : false
        },
        { timeout: 10_000 }
      )
      .toBe(true)
  })
})
