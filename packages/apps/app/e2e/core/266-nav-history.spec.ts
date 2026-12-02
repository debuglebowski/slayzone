import type { Page } from '@playwright/test'
import { test, expect, seed, resetApp, openTaskById, TEST_PROJECT_PATH } from '../fixtures/electron'

// Back/forward history: the sidebar header's chevrons and ⌘← / ⌘→ step through the
// places the window showed, and going back to a closed task reopens it.

interface Store {
  __slayzone_tabStore: {
    getState: () => {
      tabs: { type: string; taskId?: string }[]
      activeTabIndex: number
      activeView: string
      closeTabByTaskId: (id: string) => void
    }
    setState: (s: object) => void
  }
}

function activeTaskId(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const s = (window as unknown as Store).__slayzone_tabStore.getState()
    if (s.activeView !== 'tabs') return null
    const tab = s.tabs[s.activeTabIndex]
    return tab?.type === 'task' ? (tab.taskId ?? null) : 'home'
  })
}

const expectActive = (page: Page, id: string) =>
  expect.poll(() => activeTaskId(page), { timeout: 5_000 }).toBe(id)

test.describe('Navigation history', () => {
  const ids: string[] = []

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const p = await s.createProject({
      name: 'Nav History',
      color: '#22c55e',
      path: TEST_PROJECT_PATH
    })
    for (const title of ['Nav A', 'Nav B', 'Nav C']) {
      ids.push((await s.createTask({ projectId: p.id, title, status: 'in_progress' })).id)
    }
    await s.refreshData()
    // The chevrons sit in the tree sidebar's header (the rail view has no header).
    await mainWindow.evaluate(() =>
      (window as unknown as Store).__slayzone_tabStore.setState({ sidebarView: 'tree' })
    )
  })

  test('chevrons step back and forward', async ({ mainWindow }) => {
    const [a, b, c] = ids
    await openTaskById(mainWindow, a)
    await openTaskById(mainWindow, b)
    await openTaskById(mainWindow, c)

    const back = mainWindow.getByTestId('nav-back')
    const forward = mainWindow.getByTestId('nav-forward')
    await expect(forward).toHaveAttribute('aria-disabled', 'true')

    await back.click()
    await expectActive(mainWindow, b)
    await back.click()
    await expectActive(mainWindow, a)
    await forward.click()
    await expectActive(mainWindow, b)
  })

  test('⌘← goes back to a closed task and reopens it, ⌘→ returns', async ({ mainWindow }) => {
    const c = ids[2]
    await openTaskById(mainWindow, c)
    await mainWindow.evaluate(
      (id) => (window as unknown as Store).__slayzone_tabStore.getState().closeTabByTaskId(id),
      c
    )
    await expect.poll(() => activeTaskId(mainWindow)).not.toBe(c)
    const afterClose = await activeTaskId(mainWindow)
    expect(afterClose).not.toBeNull()

    // No text field focused, as on a click into the board or sidebar.
    await mainWindow.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await mainWindow.keyboard.press('Meta+ArrowLeft')
    await expectActive(mainWindow, c)
    await mainWindow.keyboard.press('Meta+ArrowRight')
    await expectActive(mainWindow, afterClose as string)
  })

  test('⌘← in a text field moves the caret, not the window', async ({ mainWindow }) => {
    const [a, b] = ids
    await openTaskById(mainWindow, a)
    await openTaskById(mainWindow, b)
    await mainWindow.evaluate(() => {
      const input = document.createElement('input')
      input.dataset.testid = 'nav-probe-input'
      input.value = 'some text'
      document.body.append(input)
      input.focus()
    })
    await mainWindow.keyboard.press('Meta+ArrowLeft')
    // Give a (wrong) navigation the time it would take, then check nothing moved.
    await mainWindow.waitForTimeout(300)
    expect(await activeTaskId(mainWindow)).toBe(b)
    expect(
      await mainWindow.evaluate(
        () =>
          (document.querySelector('[data-testid="nav-probe-input"]') as HTMLInputElement)
            .selectionStart
      )
    ).toBe(0)
    await mainWindow.evaluate(() =>
      document.querySelector('[data-testid="nav-probe-input"]')?.remove()
    )
  })
})
