/**
 * Slay Mode's dialogs show at once: P C U (the task's fields), H (Snooze), B (Blocked)
 * and ? (its keys) open with no fade or zoom running — the dialog and its overlay are
 * fully drawn in the frame of the key. A 200ms open animation read as lag, and cost a
 * style pass per frame of it.
 */
import type { Page } from '@playwright/test'
import {
  test,
  expect,
  seed,
  resetApp,
  enableSlayModeLab,
  openTaskById,
  TEST_PROJECT_PATH
} from '../fixtures/electron'
import { getMainSessionId, waitForPtySession } from '../fixtures/terminal'

const slayMode = (page: Page) => page.getByTestId('slay-mode')
const mainState = (page: Page, taskId: string) =>
  page.evaluate(
    (id) =>
      (
        window as unknown as {
          __slayzone_terminalStateStore: { getState: () => { byId: Record<string, string> } }
        }
      ).__slayzone_terminalStateStore.getState().byId[id],
    getMainSessionId(taskId)
  )

/**
 * Presses `key` on Slay Mode's own control; as soon as `selector` mounts, the animations
 * running on its dialog's content and overlay themselves (not on what they hold).
 */
async function openAndReadAnimations(page: Page, key: string, selector: string): Promise<string[]> {
  if ((await slayMode(page).getAttribute('data-mode')) === 'task') {
    await page.keyboard.press('Shift+Escape')
    await expect(slayMode(page)).toHaveAttribute('data-mode', 'control')
  }
  await page.getByTestId('slay-mode-exit').focus()
  const read = page.evaluate(
    (sel) =>
      new Promise<string[]>((resolve) => {
        const check = (): boolean => {
          const el = document.querySelector(sel)
          if (!el) return false
          const content = el.closest('[data-slot$="dialog-content"]')
          const overlay = content?.closest('[data-slot$="dialog-overlay"]')
          resolve(
            [content, overlay].flatMap((layer) =>
              layer
                ? layer
                    .getAnimations()
                    .map(
                      (a) =>
                        `${layer.getAttribute('data-slot')}: ${(a as CSSAnimation).animationName}`
                    )
                : ['no dialog layer']
            )
          )
          return true
        }
        const mo = new MutationObserver(() => check() && mo.disconnect())
        mo.observe(document.body, { childList: true, subtree: true })
      }),
    selector
  )
  await page.keyboard.press(key)
  return read
}

test.describe('Slay Mode: dialogs show at once', () => {
  test.beforeAll(async ({ mainWindow }) => {
    await enableSlayModeLab(mainWindow)
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Slay Instant',
      color: '#22c55e',
      path: TEST_PROJECT_PATH
    })
    const ids: string[] = []
    for (const title of ['Instant A', 'Instant B']) {
      const t = await s.createTask({
        projectId: project.id,
        title,
        status: 'in_progress',
        agentId: 'terminal'
      })
      await s.updateTask({ id: t.id, acknowledged: false })
      ids.push(t.id)
    }
    await s.refreshData()
    for (const id of ids) {
      await openTaskById(mainWindow, id)
      await waitForPtySession(mainWindow, getMainSessionId(id))
      await expect.poll(() => mainState(mainWindow, id)).toBe('idle')
    }
    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(slayMode(mainWindow)).toBeVisible()
  })

  test.afterAll(async ({ mainWindow }) => {
    await seed(mainWindow).setSetting('slay-mode', '{}')
  })

  for (const [key, name, selector] of [
    ['p', 'Priority', '[data-testid="slay-mode-field-priority"]'],
    ['c', 'Status', '[data-testid="slay-mode-field-status"]'],
    ['u', 'Due', '[data-testid="slay-mode-field-due"]'],
    ['h', 'Snooze', '[data-testid="snooze-input"]'],
    ['b', 'Blocked', '[data-testid="blocked-dialog"]'],
    ['?', 'Keys', '[data-testid="slay-mode-keys"]']
  ] as const) {
    test(`${key.toUpperCase()}: ${name} opens with nothing animating`, async ({ mainWindow }) => {
      expect(await openAndReadAnimations(mainWindow, key, selector)).toEqual([])
      await mainWindow.keyboard.press('Escape')
      await expect(mainWindow.locator(selector)).toHaveCount(0)
    })
  }
})
