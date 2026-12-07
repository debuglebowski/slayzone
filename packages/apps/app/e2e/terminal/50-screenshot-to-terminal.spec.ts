import { test, expect, seed, resetApp } from '../fixtures/electron'
import { TEST_PROJECT_PATH } from '../fixtures/electron'
import {
  openTaskTerminal,
  switchAgent,
  getMainSessionId,
  waitForPtySession,
  waitForBufferContains,
  readFullBuffer
} from '../fixtures/terminal'
import {
  ensureBrowserPanelVisible,
  focusForAppShortcut,
  getActiveViewId,
  pinBrowserToolbarItem,
  testInvoke
} from '../fixtures/browser-view'
import { getTestUrl, TEST_HOST_MATCH } from '../fixtures/test-server'

test.describe('Screenshot browser to terminal', () => {
  const projectName = 'ScreenshotTest'
  let projectAbbrev: string
  let taskId: string
  let sessionId: string

  const cameraButton = (mainWindow: import('@playwright/test').Page) =>
    mainWindow.locator('[data-testid="browser-screenshot"]:visible').first()

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const p = await s.createProject({
      name: projectName,
      color: '#06b6d4',
      path: TEST_PROJECT_PATH
    })
    projectAbbrev = p.name.slice(0, 2).toUpperCase()
    const t = await s.createTask({ projectId: p.id, title: 'Screenshot task', status: 'todo' })
    taskId = t.id
    sessionId = getMainSessionId(taskId)
    await s.refreshData()

    await openTaskTerminal(mainWindow, { projectAbbrev, taskTitle: 'Screenshot task' })
    await switchAgent(mainWindow, 'terminal')
    await waitForPtySession(mainWindow, sessionId)
    await expect(mainWindow.locator('.xterm-screen:visible')).toBeVisible({ timeout: 5_000 })
  })

  test('camera button not visible when browser panel closed', async ({ mainWindow }) => {
    await focusForAppShortcut(mainWindow)
    const btn = cameraButton(mainWindow)
    await expect(btn).not.toBeVisible({ timeout: 3_000 })
  })

  test('screenshot captures browser view and injects path into terminal', async ({
    mainWindow
  }) => {
    // Open browser panel, with the screenshot button on its toolbar
    await ensureBrowserPanelVisible(mainWindow)
    await pinBrowserToolbarItem(mainWindow, 'screenshot')
    const viewId = await getActiveViewId(mainWindow, taskId)
    await testInvoke(mainWindow, 'browser:navigate', viewId, await getTestUrl('/'))
    await expect
      .poll(
        async () => {
          return (await testInvoke(mainWindow, 'browser:get-url', viewId)) as string
        },
        { timeout: 15_000 }
      )
      .toContain(TEST_HOST_MATCH)

    // Wait for the active webview to become ready before expecting screenshot support.
    const btn = cameraButton(mainWindow)
    await expect(btn).toBeEnabled({ timeout: 10_000 })

    // The camera button captures on this device's browser host
    // (`view.captureToTempFile`, renderer → Electron main, no hub). Stub that method
    // with a deterministic path.
    // Short and fixed on purpose: the shell echoes the injected path, and one longer
    // than the terminal row (a path under the checkout — ~125 chars from a worktree)
    // is soft-wrapped by the line editor, so the raw buffer never holds the name
    // contiguously. The stub returns it as an opaque string; nothing reads the file.
    const fakeScreenshotPath = '/tmp/browser-screenshot.png'

    await mainWindow.evaluate(
      (fakePath) =>
        (
          window as unknown as { __testInvoke: (c: string, ...a: unknown[]) => Promise<unknown> }
        ).__testInvoke('e2e:stub-browser-host', 'view.captureToTempFile', {
          success: true,
          path: fakePath
        }),
      fakeScreenshotPath
    )

    await btn.click()

    // The file path should appear in the terminal buffer.
    //
    // 30s, not the 10s default: the injected text now makes a round trip the
    // original budget did not account for — hub → computer (`pty.write`) → the pty on
    // the computer → sequenced `pty.data` back → hub buffer. Every terminal spawn is
    // computer-routed since agents stopped running in the hub process. In isolation
    // that hop is a few ms, but under 12-worker load it is what pushes this past
    // 10s. Widened because the WORK grew, not to paper over an unexplained wait.
    await waitForBufferContains(mainWindow, sessionId, 'browser-screenshot.png', 30_000)

    const buffer = await readFullBuffer(mainWindow, sessionId)
    expect(buffer).toContain('browser-screenshot.png')
  })
})
