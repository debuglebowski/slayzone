import type { Page } from '@playwright/test'
import {
  test,
  expect,
  seed,
  goHome,
  resetApp,
  openTaskById,
  TEST_PROJECT_PATH
} from '../fixtures/electron'
import { waitForPtySession } from '../fixtures/terminal'
import { shortcutKey } from '../fixtures/shortcuts'

/** The primary modifier as Playwright names it. */
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const NEXT_TASK_TAB = shortcutKey('next-task-tab')
const PREV_TASK_TAB = shortcutKey('prev-task-tab')

interface TabRow {
  type: string
  title: string | null
  taskId: string | null
}
interface TabView {
  tabs: TabRow[]
  active: number
}
interface ExposedTabStore {
  getState: () => {
    tabs: Array<{ type: string; title?: string; taskId?: string }>
    activeTabIndex: number
    closeTab: (index: number) => void
    reopenClosedTab: () => Promise<void>
  }
  setState: (patch: Record<string, unknown>) => void
}

/** The renderer's tab bar as data: every tab (in strip order) and which one is active. */
function readTabs(page: Page): Promise<TabView> {
  return page.evaluate(() => {
    const store = (window as unknown as { __slayzone_tabStore: ExposedTabStore })
      .__slayzone_tabStore
    const { tabs, activeTabIndex } = store.getState()
    return {
      tabs: tabs.map((t) => ({ type: t.type, title: t.title ?? null, taskId: t.taskId ?? null })),
      active: activeTabIndex
    }
  })
}

async function activeTab(page: Page): Promise<TabRow | null> {
  const view = await readTabs(page)
  return view.tabs[view.active] ?? null
}

/** Task ids of the open task tabs, left to right. */
async function taskStrip(page: Page): Promise<string[]> {
  const { tabs } = await readTabs(page)
  return tabs.flatMap((t) => (t.type === 'task' && t.taskId ? [t.taskId] : []))
}

function expectActiveTask(page: Page, taskId: string): Promise<void> {
  return expect.poll(async () => (await activeTab(page))?.taskId ?? null).toBe(taskId)
}

test.describe('Tab management', () => {
  const titles = ['Tab task A', 'Tab task B', 'Tab task C'] as const
  const ids: Record<(typeof titles)[number], string> = {
    'Tab task A': '',
    'Tab task B': '',
    'Tab task C': ''
  }
  let projectId = ''

  /** Open A, B and C (re-using any tab they already have); returns the task strip. */
  async function openAll(page: Page): Promise<string[]> {
    for (const title of titles) await openTaskById(page, ids[title])
    const strip = await taskStrip(page)
    for (const title of titles) expect(strip).toContain(ids[title])
    return strip
  }

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Tab Strip',
      color: '#0ea5e9',
      path: TEST_PROJECT_PATH
    })
    projectId = project.id
    for (const title of titles) {
      const task = await s.createTask({ projectId, title, status: 'in_progress' })
      ids[title] = task.id
    }
    await s.refreshData()
    // Ctrl+Tab walks the tree sidebar's rows when that sidebar is shown; these
    // specs exercise the tab strip, so show the projects rail.
    await mainWindow.evaluate(() => {
      ;(window as unknown as { __slayzone_tabStore: ExposedTabStore }).__slayzone_tabStore.setState(
        { sidebarView: 'projects' }
      )
    })
    await goHome(mainWindow)
  })

  test('every opened task gets a tab', async ({ mainWindow }) => {
    await openAll(mainWindow)
    await expect
      .poll(async () => (await readTabs(mainWindow)).tabs.map((t) => t.title))
      .toEqual(expect.arrayContaining([...titles]))
  })

  test('Cmd+1 and Cmd+2 pick the tabs right of Home', async ({ mainWindow }) => {
    await openAll(mainWindow)
    const { tabs } = await readTabs(mainWindow)
    expect(tabs[0]?.type).toBe('home')
    await mainWindow.keyboard.press(`${MOD}+1`)
    await expect.poll(async () => (await readTabs(mainWindow)).active).toBe(1)
    expect((await activeTab(mainWindow))?.type).toBe('task')
    await mainWindow.keyboard.press(`${MOD}+2`)
    await expect.poll(async () => (await readTabs(mainWindow)).active).toBe(2)
    expect((await activeTab(mainWindow))?.taskId).toBe(tabs[2]?.taskId)
  })

  test('Ctrl+Tab goes from Home to a task tab', async ({ mainWindow }) => {
    await openAll(mainWindow)
    await goHome(mainWindow)
    await mainWindow.keyboard.press('Control+Tab')
    await expect.poll(async () => (await activeTab(mainWindow))?.type).toBe('task')
  })

  test('Ctrl+Shift+Tab goes back to Home', async ({ mainWindow }) => {
    // From the first task tab, one step back is Home.
    const [first] = await openAll(mainWindow)
    await openTaskById(mainWindow, first)
    await expectActiveTask(mainWindow, first)
    await mainWindow.keyboard.press('Control+Shift+Tab')
    await expect.poll(async () => (await activeTab(mainWindow))?.type).toBe('home')
    await expect(mainWindow.getByTestId('home-tab').first()).toHaveAttribute('data-active', 'true')
  })

  test('a closed task tab comes back with its title', async ({ mainWindow }) => {
    const target = ids['Tab task B']
    await openAll(mainWindow)
    await openTaskById(mainWindow, target)
    await mainWindow.evaluate((taskId) => {
      const state = (
        window as unknown as { __slayzone_tabStore: ExposedTabStore }
      ).__slayzone_tabStore.getState()
      state.closeTab(state.tabs.findIndex((t) => t.taskId === taskId))
    }, target)
    await expect.poll(() => taskStrip(mainWindow)).not.toContain(target)

    await mainWindow.evaluate(() =>
      (window as unknown as { __slayzone_tabStore: ExposedTabStore }).__slayzone_tabStore
        .getState()
        .reopenClosedTab()
    )
    await expect.poll(() => taskStrip(mainWindow)).toContain(target)
    const reopened = (await readTabs(mainWindow)).tabs.find((t) => t.taskId === target)
    expect(reopened?.title).toBe('Tab task B')
  })

  test('opening a task that already has a tab reuses it', async ({ mainWindow }) => {
    const before = (await openAll(mainWindow)).length
    await openTaskById(mainWindow, ids['Tab task A'])
    await expectActiveTask(mainWindow, ids['Tab task A'])
    const strip = await taskStrip(mainWindow)
    expect(strip).toHaveLength(before)
    expect(strip.filter((id) => id === ids['Tab task A'])).toHaveLength(1)
  })

  test('next/previous task tab walk the strip and wrap at both ends', async ({ mainWindow }) => {
    const strip = await openAll(mainWindow)
    expect(strip.length).toBeGreaterThanOrEqual(3)
    const last = strip.length - 1
    await openTaskById(mainWindow, strip[0])

    for (let i = 1; i <= last; i++) {
      await mainWindow.keyboard.press(NEXT_TASK_TAB)
      await expectActiveTask(mainWindow, strip[i])
    }
    // Past the right end: back to the first.
    await mainWindow.keyboard.press(NEXT_TASK_TAB)
    await expectActiveTask(mainWindow, strip[0])
    // Before the left end: round to the last.
    await mainWindow.keyboard.press(PREV_TASK_TAB)
    await expectActiveTask(mainWindow, strip[last])
    await mainWindow.keyboard.press(PREV_TASK_TAB)
    await expectActiveTask(mainWindow, strip[last - 1])
  })

  test('from Home, next is the first task tab and previous the last', async ({ mainWindow }) => {
    const strip = await openAll(mainWindow)
    await goHome(mainWindow)
    await mainWindow.keyboard.press(NEXT_TASK_TAB)
    await expectActiveTask(mainWindow, strip[0])

    await goHome(mainWindow)
    await mainWindow.keyboard.press(PREV_TASK_TAB)
    await expectActiveTask(mainWindow, strip[strip.length - 1])
  })

  test('next task tab fires while a text field has focus', async ({ mainWindow }) => {
    const strip = await openAll(mainWindow)
    await openTaskById(mainWindow, strip[0])
    // A plain text input inside the shown task page, focused.
    await mainWindow.evaluate((taskId) => {
      const pane = document.querySelector(`[data-task-pane-id="${taskId}"]:not([inert])`)
      if (!pane) throw new Error('task pane not shown')
      const field = document.createElement('input')
      field.type = 'text'
      field.dataset.testid = 'tab-nav-probe'
      pane.appendChild(field)
      field.focus()
    }, strip[0])
    await expect(mainWindow.getByTestId('tab-nav-probe')).toBeFocused()

    await mainWindow.keyboard.press(NEXT_TASK_TAB)
    await expectActiveTask(mainWindow, strip[1])
    await mainWindow.evaluate(() =>
      document.querySelector('[data-testid="tab-nav-probe"]')?.remove()
    )
  })

  test('next task tab fires while a terminal has focus', async ({ mainWindow }) => {
    const scratch = await seed(mainWindow).createTask({
      projectId,
      title: 'Tab scratch terminal',
      status: 'in_progress',
      isTemporary: true,
      agentId: 'terminal'
    })
    await seed(mainWindow).refreshData()
    await openTaskById(mainWindow, scratch.id)
    await waitForPtySession(mainWindow, `${scratch.id}:${scratch.id}`)

    const xterm = mainWindow.locator(`[data-task-pane-id="${scratch.id}"]:not([inert]) .xterm`)
    await xterm.first().click()
    await expect
      .poll(() => mainWindow.evaluate(() => !!document.activeElement?.closest('.xterm')))
      .toBe(true)

    const strip = await taskStrip(mainWindow)
    const expected = strip[(strip.indexOf(scratch.id) + 1) % strip.length]
    await mainWindow.keyboard.press(NEXT_TASK_TAB)
    await expectActiveTask(mainWindow, expected)
  })
})
