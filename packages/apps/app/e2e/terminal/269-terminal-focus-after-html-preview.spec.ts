/**
 * Clicking into an HTML artifact preview, then back into the terminal, must hand
 * the keyboard back to the terminal.
 *
 * The preview is a sandboxed (cross-process) iframe. Clicking non-focusable
 * content in it (a div, a canvas) blurs the focused xterm textarea first — with
 * nothing focused yet in the host document, so it reads as a stray blur to
 * <body> — and only afterwards tells the host that a child frame took focus
 * (window `blur`). The terminal's stray-blur self-heal
 * used to refocus the textarea in that gap: the host DOM said "terminal focused"
 * while the keys went to the preview, and clicking the terminal changed nothing
 * (focusing the already-focused textarea is a no-op), so typing kept landing in
 * the preview until the user left the task and came back.
 */
import {
  test,
  expect,
  seed,
  goHome,
  clickProject,
  resetApp,
  TEST_PROJECT_PATH
} from '../fixtures/electron'
import type { Page } from '@playwright/test'
import { getMainSessionId, readFullBuffer, waitForBufferContains } from '../fixtures/terminal'

const artifactsPanel = (page: Page) => page.locator('[data-panel-id="artifacts"]:visible')
const terminal = (page: Page) => page.locator('.xterm:visible').first()

const PREVIEW_HTML = `<!DOCTYPE html><html><body>
  <div id="board" style="height:120px">click anywhere</div>
  <input id="field">
  <input id="answer" value="No" readonly>
  <button id="copy">Copy</button>
  <script>
    // The usual artifact "Copy" button: the Clipboard API, with the
    // select + execCommand fallback when the sandbox denies it.
    document.getElementById('copy').addEventListener('click', async () => {
      const answer = document.getElementById('answer')
      try {
        await navigator.clipboard.writeText(answer.value)
      } catch {
        answer.select()
        document.execCommand('copy')
      }
      document.body.dataset.copied = 'yes'
    })
  </script>
</body></html>`

async function clickTerminal(page: Page) {
  const box = (await terminal(page).boundingBox())!
  await page.mouse.click(box.x + 40, box.y + 40)
}

test.describe('terminal focus after an HTML artifact preview', () => {
  /** The task's shell. Read from its buffer: the xterm draws on a canvas, no DOM text. */
  let sessionId = ''

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const p = await s.createProject({
      name: 'Preview Focus',
      color: '#3b82f6',
      path: TEST_PROJECT_PATH
    })
    // A plain shell: an un-started agent renders the start gate, not an xterm.
    const t = await s.createTask({
      projectId: p.id,
      title: 'Preview focus task',
      status: 'in_progress',
      agentId: 'terminal'
    })
    sessionId = getMainSessionId(t.id)
    await s.createArtifact({
      taskId: t.id,
      title: 'form.html',
      content: PREVIEW_HTML
    })
    await s.refreshData()

    await goHome(mainWindow)
    await clickProject(mainWindow, p.name.slice(0, 2).toUpperCase())
    await mainWindow.getByText('Preview focus task').first().click()
    await expect(terminal(mainWindow)).toBeVisible({ timeout: 15_000 })
    await mainWindow.keyboard.press('ControlOrMeta+Shift+A')
    await expect(artifactsPanel(mainWindow)).toBeVisible({ timeout: 5_000 })
    await artifactsPanel(mainWindow)
      .locator('[data-testid^="artifact-row-"]')
      .filter({ hasText: 'form.html' })
      .first()
      .click()
    // The shell is up: its prompt is drawn (its text is the user's shell's own).
    await expect
      .poll(async () => (await readFullBuffer(mainWindow, sessionId)).trim().length, {
        timeout: 15_000
      })
      .toBeGreaterThan(0)
  })

  test('clicking the preview gives it focus, clicking the terminal takes it back', async ({
    mainWindow
  }) => {
    const frame = artifactsPanel(mainWindow).locator('iframe[title="HTML preview"]').contentFrame()
    const field = frame.locator('#field')
    await expect(field).toBeVisible({ timeout: 8_000 })

    // The terminal has the keyboard first — the state the self-heal guards.
    await clickTerminal(mainWindow)
    await expect
      .poll(() => mainWindow.evaluate(() => document.activeElement?.className ?? ''))
      .toContain('xterm-helper-textarea')

    // Real mouse into the preview, on content that takes no focus itself: the
    // host hands focus to the frame and keeps it there (no self-heal steal-back).
    // Asserted on the host side: keys into a cross-process frame need real OS
    // window focus, which a headless display does not give.
    const boardBox = (await frame.locator('#board').boundingBox())!
    await mainWindow.mouse.click(boardBox.x + 20, boardBox.y + 20)
    const hostFocus = () => mainWindow.evaluate(() => document.activeElement?.tagName ?? null)
    await expect.poll(hostFocus).toBe('IFRAME')
    await mainWindow.waitForTimeout(300)
    expect(await hostFocus()).toBe('IFRAME')

    // Real mouse back into the terminal: the keys follow.
    await clickTerminal(mainWindow)
    await expect
      .poll(() => mainWindow.evaluate(() => document.activeElement?.className ?? ''))
      .toContain('xterm-helper-textarea')
    // Leading space: the first key into a shell that just redrew its prompt for a
    // narrower terminal (the artifacts panel opened) can drop — with or without
    // the preview, so it is not what this test is about.
    await mainWindow.keyboard.type(' back-in-terminal')
    await waitForBufferContains(mainWindow, sessionId, 'back-in-terminal', 5_000)
    await expect(field).toHaveValue('')
  })

  test('clicking a Copy button in the preview, then the terminal: the keys follow', async ({
    mainWindow
  }) => {
    const frame = artifactsPanel(mainWindow).locator('iframe[title="HTML preview"]').contentFrame()
    const copy = frame.locator('#copy')
    await expect(copy).toBeVisible({ timeout: 8_000 })

    await clickTerminal(mainWindow)
    await expect
      .poll(() => mainWindow.evaluate(() => document.activeElement?.className ?? ''))
      .toContain('xterm-helper-textarea')

    // Real mouse on the artifact's own Copy button (a focusable control in the frame).
    const copyBox = (await copy.boundingBox())!
    await mainWindow.mouse.click(copyBox.x + copyBox.width / 2, copyBox.y + copyBox.height / 2)
    await expect(frame.locator('body')).toHaveAttribute('data-copied', 'yes')
    const hostFocus = () => mainWindow.evaluate(() => document.activeElement?.tagName ?? null)
    await expect.poll(hostFocus).toBe('IFRAME')
    await mainWindow.waitForTimeout(300)
    expect(await hostFocus()).toBe('IFRAME')

    await clickTerminal(mainWindow)
    await expect
      .poll(() => mainWindow.evaluate(() => document.activeElement?.className ?? ''))
      .toContain('xterm-helper-textarea')
    await mainWindow.keyboard.type(' after-copy')
    await waitForBufferContains(mainWindow, sessionId, 'after-copy', 5_000)
  })
})
