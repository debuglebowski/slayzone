import type { Page } from '@playwright/test'
import { test, expect, seed, resetApp, openTaskById, TEST_PROJECT_PATH } from '../fixtures/electron'

// Settings › Appearance › View switch animation: the pane coming in gets a
// `view-enter-*` class (slide: from the side you came from, by back/forward or else
// the tab order), a crossfade also fades the pane going out, and every class
// comes off again so the pane rests unanimated.

type Seen = { pane: string; cls: string }[]

/** Record every `view-*` class a task pane gets, from now on. */
function watchClasses(page: Page): Promise<void> {
  return page.evaluate(() => {
    const seen: { pane: string; cls: string }[] = []
    ;(window as unknown as { __viewSwitchSeen: typeof seen }).__viewSwitchSeen = seen
    new MutationObserver((records) => {
      for (const r of records) {
        const el = r.target as HTMLElement
        const pane = el.dataset.taskPaneId
        if (!pane) continue
        for (const cls of el.classList) if (cls.startsWith('view-')) seen.push({ pane, cls })
      }
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] })
  })
}

function takeSeen(page: Page): Promise<Seen> {
  return page.evaluate(() => {
    const w = window as unknown as { __viewSwitchSeen: { pane: string; cls: string }[] }
    return w.__viewSwitchSeen.splice(0)
  })
}

async function setAnimation(page: Page, value: string): Promise<void> {
  await seed(page).setSetting('view_switch_animation', value)
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('sz:settings-changed')))
}

const navigate = (page: Page, direction: 'back' | 'forward') =>
  page.getByTestId(direction === 'back' ? 'nav-back' : 'nav-forward').click()

test.describe('View switch animation', () => {
  const ids: string[] = []

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const p = await s.createProject({
      name: 'View Switch',
      color: '#0ea5e9',
      path: TEST_PROJECT_PATH
    })
    for (const title of ['Switch A', 'Switch B']) {
      ids.push((await s.createTask({ projectId: p.id, title, status: 'in_progress' })).id)
    }
    await s.refreshData()
    await mainWindow.evaluate(() =>
      (
        window as unknown as { __slayzone_tabStore: { setState: (s: object) => void } }
      ).__slayzone_tabStore.setState({ sidebarView: 'tree' })
    )
    await openTaskById(mainWindow, ids[0])
    await openTaskById(mainWindow, ids[1])
    await watchClasses(mainWindow)
  })

  test('slide: comes in from the side you came from, then rests', async ({ mainWindow }) => {
    const [a, b] = ids
    await setAnimation(mainWindow, 'slide')
    await takeSeen(mainWindow)

    await navigate(mainWindow, 'back')
    await expect
      .poll(() => takeSeen(mainWindow))
      .toContainEqual({
        pane: a,
        cls: 'view-enter-slide-back'
      })
    await navigate(mainWindow, 'forward')
    await expect
      .poll(() => takeSeen(mainWindow))
      .toContainEqual({
        pane: b,
        cls: 'view-enter-slide-forward'
      })
    // Any other switch goes by the tab order: A is left of B, so it comes in from the left.
    await openTaskById(mainWindow, a)
    await expect
      .poll(() => takeSeen(mainWindow))
      .toContainEqual({ pane: a, cls: 'view-enter-slide-back' })

    // The class comes off once the animation is over.
    await expect
      .poll(() =>
        mainWindow.evaluate(
          (id) =>
            [...(document.querySelector(`[data-task-pane-id="${id}"]`)?.classList ?? [])].filter(
              (c) => c.startsWith('view-')
            ),
          a
        )
      )
      .toEqual([])
  })

  test('crossfade: the pane going out fades under the one coming in, then hides', async ({
    mainWindow
  }) => {
    const [a, b] = ids
    await setAnimation(mainWindow, 'crossfade')
    await takeSeen(mainWindow)

    await openTaskById(mainWindow, b)
    await expect
      .poll(() => takeSeen(mainWindow))
      .toEqual(
        expect.arrayContaining([
          { pane: b, cls: 'view-enter-crossfade' },
          { pane: a, cls: 'view-leave-crossfade' }
        ])
      )
    // Once faded, the old pane is hidden like any inactive tab.
    await expect
      .poll(() =>
        mainWindow.evaluate(
          (id) =>
            document.querySelector(`[data-task-pane-id="${id}"]`)?.classList.contains('invisible'),
          a
        )
      )
      .toBe(true)
  })

  test('off: nothing animates', async ({ mainWindow }) => {
    const [a] = ids
    await setAnimation(mainWindow, 'off')
    await takeSeen(mainWindow)
    await openTaskById(mainWindow, a)
    await mainWindow.waitForTimeout(300)
    expect(await takeSeen(mainWindow)).toEqual([])
  })
})
