/**
 * The command palette (⌘K) shows at once: no fade or zoom on its content or overlay,
 * and the modal's scroll lock leaves <body> styled as it was. The lock's body rules
 * (position, overscroll, an inherited custom property) restyled + relaid the whole
 * app on every open and close; body now carries those values already.
 */
import type { Page } from '@playwright/test'
import { test, expect, resetApp } from '../fixtures/electron'
import { shortcutKey } from '../fixtures/shortcuts'

const INPUT = 'input[placeholder="Search files, folders, commands, projects, and tasks..."]'

const BODY_PROPS = [
  'position',
  'overflow',
  'overscroll-behavior',
  'margin-top',
  'margin-right',
  'margin-left',
  '--removed-body-scroll-bar-size'
]

function readBody(page: Page): Promise<Record<string, string>> {
  return page.evaluate((props) => {
    const cs = getComputedStyle(document.body)
    return Object.fromEntries(props.map((p) => [p, cs.getPropertyValue(p).trim()]))
  }, BODY_PROPS)
}

/** Presses ⌘K; as soon as the palette mounts, the animations on its content and overlay. */
async function openAndReadAnimations(page: Page): Promise<string[]> {
  const read = page.evaluate(
    (sel) =>
      new Promise<string[]>((resolve) => {
        const check = (): boolean => {
          const el = document.querySelector(sel)
          if (!el) return false
          const content = el.closest('[data-slot="dialog-content"]')
          const overlay = content?.closest('[data-slot="dialog-overlay"]')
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
    INPUT
  )
  await page.keyboard.press(shortcutKey('search'))
  return read
}

test.describe('Command palette: opens at once', () => {
  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
  })

  test('no open animation on the palette or its overlay', async ({ mainWindow: page }) => {
    for (let i = 0; i < 2; i++) {
      expect(await openAndReadAnimations(page)).toEqual([])
      await page.keyboard.press('Escape')
      await expect(page.locator(INPUT)).toHaveCount(0)
    }
  })

  test('the scroll lock leaves body styled as before', async ({ mainWindow: page }) => {
    const before = await readBody(page)
    await page.keyboard.press(shortcutKey('search'))
    await expect(page.locator(INPUT)).toBeVisible()
    await expect(page.locator('body[data-scroll-locked]')).toHaveCount(1)
    expect(await readBody(page)).toEqual(before)
    await page.keyboard.press('Escape')
    await expect(page.locator(INPUT)).toHaveCount(0)
  })
})
