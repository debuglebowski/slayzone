import { test, expect, seed, resetApp, TEST_PROJECT_PATH } from '../fixtures/electron'
import type { Locator, Page } from '@playwright/test'

// Spaces (docs/plans/spaces-and-views.md, phase 3): the tree sidebar shows the active
// space's blocks between its fixed header and footer; the switcher (top, bottom or a
// footer menu) and ⌃1–9 switch spaces; Settings › Spaces builds them; the lenses of an
// older release come back as spaces.

type Store = {
  setState: (s: unknown) => void
  getState: () => Record<string, unknown> & {
    applySpace: (id: string) => void
    setSpaceSwitcher: (s: string) => void
    _loadState: (s: Record<string, unknown>) => void
  }
}

const store = (page: Page, fn: string, ...args: unknown[]) =>
  page.evaluate(
    ({ f, a }) => {
      const s = (window as unknown as { __slayzone_tabStore: Store }).__slayzone_tabStore
      ;(s.getState()[f] as (...x: unknown[]) => void)(...a)
    },
    { f: fn, a: args }
  )

const shownSpace = (page: Page) => page.getByTestId('tree-projects-scroll')
const segment = (page: Page, id: string) =>
  page.locator(`[data-testid="space-switcher-item"][data-space-id="${id}"]`)
const block = (scope: Page | Locator, type: string) =>
  scope.locator(`[data-testid="space-block"][data-block-type="${type}"]`)
// Linux/Windows: Alt+1–9 (Ctrl+1–9 switches tabs there); macOS: ⌃1–9.
const spaceKey = (n: number) => `${process.platform === 'darwin' ? 'Control' : 'Alt'}+${n}`

async function openStudio(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Spaces…' }).click()
  const studio = page.getByTestId('spaces-studio')
  await expect(studio).toBeVisible()
  return studio
}

test.describe('Sidebar spaces', () => {
  // Settings round trips and drags: more than the 30s default.
  test.describe.configure({ timeout: 90_000 })

  let alphaId: string
  let betaId: string
  let alphaRunning: string
  let alphaTodo: string
  let betaReview: string

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    alphaId = (
      await s.createProject({ name: 'Space Alpha', color: '#3b82f6', path: TEST_PROJECT_PATH })
    ).id
    betaId = (
      await s.createProject({ name: 'Space Beta', color: '#f59e0b', path: TEST_PROJECT_PATH })
    ).id
    alphaRunning = (
      await s.createTask({ projectId: alphaId, title: 'Alpha in progress', status: 'in_progress' })
    ).id
    alphaTodo = (await s.createTask({ projectId: alphaId, title: 'Alpha todo', status: 'todo' })).id
    betaReview = (await s.createTask({ projectId: betaId, title: 'Beta review', status: 'review' }))
      .id
    // Starred: Today (active & starred projects) shows both without open tabs.
    await mainWindow.evaluate(
      async (ids) => {
        const c = window.getTrpcVanillaClient()
        for (const id of ids) await c.projects.update.mutate({ id, starred: true })
      },
      [alphaId, betaId]
    )
    await s.refreshData()
  })

  test.beforeEach(async ({ mainWindow }) => {
    await mainWindow.evaluate(() =>
      (window as unknown as { __slayzone_tabStore: Store }).__slayzone_tabStore.setState({
        sidebarView: 'tree',
        selectedProjectId: '',
        // Spaces are off by default (experimental); this spec is about them on.
        spacesEnabled: true,
        // So are views (Settings › Views): off, a Views block shows nothing.
        viewsEnabled: true
      })
    )
    await store(mainWindow, 'setSpaceSwitcher', 'top')
    await store(mainWindow, 'applySpace', 'today')
    await expect(shownSpace(mainWindow)).toHaveAttribute('data-space-id', 'today')
  })

  test('a new user gets five spaces, switched at the top or with the keyboard', async ({
    mainWindow
  }) => {
    const switcher = mainWindow.locator('[data-testid="space-switcher"][data-position="top"]')
    await expect(switcher.getByTestId('space-switcher-item')).toHaveCount(5)
    await expect(segment(mainWindow, 'today')).toHaveAttribute('aria-selected', 'true')
    // Today: the views, what needs you (In progress with no agent on it) and the project tree.
    await expect(block(mainWindow, 'views')).toBeVisible()
    for (const type of ['tasks', 'projects'])
      await expect(
        block(mainWindow, type).locator(`[data-task-id="${alphaRunning}"]`)
      ).toBeVisible()

    // Agents: every task by agent state, each row with its project's dot.
    await segment(mainWindow, 'agents').click()
    await expect(shownSpace(mainWindow)).toHaveAttribute('data-space-id', 'agents')
    const byAgent = mainWindow.locator('[data-testid="space-task-list"][data-group-by="agent"]')
    await expect(byAgent).toBeVisible()
    // Started work with no agent on it needs you; Todo has no agent.
    const group = (key: string) =>
      byAgent.locator(`[data-testid="space-task-group"][data-group-key="${key}"]`)
    for (const id of [alphaRunning, betaReview])
      await expect(group('needs-you').locator(`[data-task-id="${id}"]`)).toBeVisible()
    await expect(group('none').locator(`[data-task-id="${alphaTodo}"]`)).toBeVisible()
    await expect(
      group('needs-you').locator(
        `[data-task-id="${betaReview}"] [data-testid="task-row-project-dot"]`
      )
    ).toHaveAttribute('aria-label', 'Space Beta')

    // Planning: in flight by project, up next by priority.
    await mainWindow.keyboard.press(spaceKey(5))
    await expect(shownSpace(mainWindow)).toHaveAttribute('data-space-id', 'planning')
    const inFlight = mainWindow.locator('[data-block-id="planning:in-flight"]')
    await expect(
      inFlight.locator(
        `[data-testid="space-task-group"][data-group-key="${betaId}"] [data-task-id="${betaReview}"]`
      )
    ).toBeVisible()
    await expect(inFlight.locator(`[data-task-id="${alphaTodo}"]`)).toHaveCount(0)
    const upNext = mainWindow.locator('[data-block-id="planning:up-next"]')
    await expect(upNext.locator(`[data-task-id="${alphaTodo}"]`)).toBeVisible()

    // A block's title row folds it, and it stays folded.
    await inFlight.getByTestId('space-block-title').click()
    await expect(inFlight.locator(`[data-task-id="${betaReview}"]`)).toHaveCount(0)
    await inFlight.getByTestId('space-block-title').click()
    await expect(inFlight.locator(`[data-task-id="${betaReview}"]`)).toBeVisible()

    await mainWindow.keyboard.press(spaceKey(1))
    await expect(shownSpace(mainWindow)).toHaveAttribute('data-space-id', 'today')
  })

  test('switcher segments reorder by drag', async ({ mainWindow }) => {
    const switcher = mainWindow.locator('[data-testid="space-switcher"][data-position="top"]')
    const order = () =>
      switcher
        .getByTestId('space-switcher-item')
        .evaluateAll((els) => els.map((el) => el.getAttribute('data-space-id')))
    const saved = await mainWindow.evaluate(
      () =>
        (window as unknown as { __slayzone_tabStore: Store }).__slayzone_tabStore.getState().spaces
    )
    try {
      const before = await order()
      expect(before.length).toBeGreaterThan(2)
      const last = before.at(-1)!
      const from = (await segment(mainWindow, last).boundingBox())!
      const to = (await segment(mainWindow, before[0]!).boundingBox())!
      const y = from.y + from.height / 2
      await mainWindow.mouse.move(from.x + from.width / 2, y)
      await mainWindow.mouse.down()
      for (let i = 1; i <= 12; i++) {
        await mainWindow.mouse.move(
          from.x + from.width / 2 + ((to.x + 4 - (from.x + from.width / 2)) * i) / 12,
          y
        )
      }
      await mainWindow.mouse.up()
      // The dragged space leads; the rest keep their order. Persisted in the store.
      await expect.poll(order).toEqual([last, ...before.slice(0, -1)])
      const stored = await mainWindow.evaluate(() =>
        (
          (window as unknown as { __slayzone_tabStore: Store }).__slayzone_tabStore.getState()
            .spaces as Array<{ id: string; hidden?: boolean }>
        )
          .filter((sp) => !sp.hidden)
          .map((sp) => sp.id)
      )
      expect(stored).toEqual([last, ...before.slice(0, -1)])
      // A drag is not a click: the shown space didn't change.
      await expect(shownSpace(mainWindow)).toHaveAttribute('data-space-id', 'today')
    } finally {
      await mainWindow.evaluate(
        (spaces) =>
          (window as unknown as { __slayzone_tabStore: Store }).__slayzone_tabStore.setState({
            spaces
          }),
        saved
      )
    }
  })

  test('the switcher can sit at the bottom or be a menu in the footer', async ({ mainWindow }) => {
    await store(mainWindow, 'setSpaceSwitcher', 'bottom')
    await expect(
      mainWindow.locator('[data-testid="space-switcher"][data-position="bottom"]')
    ).toBeVisible()
    await expect(
      mainWindow.locator('[data-testid="space-switcher"][data-position="top"]')
    ).toHaveCount(0)

    await store(mainWindow, 'setSpaceSwitcher', 'footer')
    await expect(mainWindow.getByTestId('space-switcher')).toHaveCount(0)
    const button = mainWindow.getByTestId('space-button')
    await expect(button).toHaveAttribute('data-space-id', 'today')
    await button.click()
    await expect(mainWindow.getByTestId('space-menu-item')).toHaveText([
      /Today/,
      /Projects/,
      /Views/,
      /Agents/,
      /Planning/
    ])
    await mainWindow.getByTestId('space-menu-item').filter({ hasText: 'Views' }).click()
    await expect(button).toHaveAttribute('data-space-id', 'views')
    await expect(block(mainWindow, 'views')).toBeVisible()
    await expect(block(mainWindow, 'projects')).toHaveCount(0)

    // Manage spaces… opens the builder (once the space menu has closed: still fading
    // out, it would take this click as a dismiss).
    await expect(mainWindow.getByRole('menu')).toHaveCount(0)
    await button.click()
    await mainWindow.getByRole('menuitem', { name: 'Manage spaces…' }).click()
    await expect(mainWindow.getByTestId('spaces-studio')).toBeVisible()
    await mainWindow.getByTestId('spaces-studio-done').click()
    await expect(mainWindow.getByTestId('spaces-studio')).toHaveCount(0)
  })

  test('the bottom switcher: a full-width segmented bar above the footer; the tree above fades out at its bottom while more is below', async ({
    mainWindow
  }) => {
    await store(mainWindow, 'setSpaceSwitcher', 'bottom')
    const bar = mainWindow.locator('[data-testid="space-switcher"][data-position="bottom"]')
    await expect(bar).toBeVisible()
    const geometry = await bar.evaluate((el) => {
      const box = (e: Element) => e.getBoundingClientRect()
      // The colour behind the bar: its nearest ancestor with a background of its own.
      let behind = el.parentElement
      while (behind && getComputedStyle(behind).backgroundColor === 'rgba(0, 0, 0, 0)')
        behind = behind.parentElement
      const items = [...el.querySelectorAll('[data-testid="space-switcher-item"]')]
      const column = el.parentElement as Element
      return {
        bar: box(el).toJSON(),
        column: box(column).toJSON(),
        first: box(items[0]).toJSON(),
        last: box(items[items.length - 1]).toJSON(),
        track: getComputedStyle(el).backgroundColor,
        behind: behind ? getComputedStyle(behind).backgroundColor : null
      }
    })
    // A segmented control: a track of its own colour, its segments spread over the
    // whole width (no space left at the end), and 8px between it and the footer.
    expect(geometry.track).not.toBe(geometry.behind)
    expect(geometry.first.left - geometry.bar.left).toBeLessThanOrEqual(4)
    expect(geometry.bar.right - geometry.last.right).toBeLessThanOrEqual(4)
    expect(geometry.column.bottom - geometry.bar.bottom).toBeGreaterThanOrEqual(8)

    // Enough rows that the tree scrolls: its last rows fade out (no band laid over
    // them) until it is scrolled to the end.
    const s = seed(mainWindow)
    for (let i = 0; i < 40; i++)
      await s.createTask({ projectId: alphaId, title: `Scroll ${i}`, status: 'in_progress' })
    await s.refreshData()
    await store(mainWindow, 'applySpace', 'projects')
    const scroll = shownSpace(mainWindow)
    await expect
      .poll(() => scroll.evaluate((el) => el.scrollHeight > el.clientHeight + 40))
      .toBe(true)
    const fades = () => scroll.evaluate((el) => getComputedStyle(el).maskImage !== 'none')
    await expect.poll(fades).toBe(true)
    await expect(mainWindow.getByTestId('tree-scroll-shade')).toHaveCount(0)
    await scroll.evaluate((el) => el.scrollTo({ top: el.scrollHeight }))
    await expect.poll(fades).toBe(false)
    await scroll.evaluate((el) => el.scrollTo({ top: 0 }))
    await expect.poll(fades).toBe(true)
    await store(mainWindow, 'setSpaceSwitcher', 'top')
  })

  test('the builder: add from the dock, edit next to the block, undo, drag, delete', async ({
    mainWindow
  }) => {
    const studio = await openStudio(mainWindow)
    await expect(studio.getByTestId('space-artboard')).toHaveCount(5)
    const today = studio.locator('[data-testid="space-artboard"][data-space-id="today"]')
    await expect(today).toHaveAttribute('data-active', 'true')

    // Click a dock tile: a Heading at the end of the shown space, its settings open.
    await studio.locator('[data-testid="spaces-dock-tile"][data-block-type="heading"]').click()
    const settings = mainWindow.getByTestId('studio-popover')
    await expect(settings.getByTestId('block-settings')).toHaveAttribute(
      'data-block-type',
      'heading'
    )
    await settings.getByRole('textbox', { name: 'Heading text' }).fill('Morning')
    await expect(
      today.locator('[data-testid="studio-block"][data-block-type="heading"]')
    ).toHaveText(/Morning/)

    // Undo takes it back, redo brings it again.
    await mainWindow.keyboard.press('Escape')
    await expect(settings).toHaveCount(0)
    const headings = today.locator('[data-testid="studio-block"][data-block-type="heading"]')
    await studio.getByRole('button', { name: 'Undo' }).click()
    await expect(headings).toHaveCount(0)
    await studio.getByRole('button', { name: 'Redo' }).click()
    await expect(headings).toHaveText(/Morning/)

    // Drag a Divider from the dock onto the Agents artboard, below its last block.
    const agents = studio.locator('[data-testid="space-artboard"][data-space-id="agents"]')
    // In the middle of the canvas: dragging near its edges scrolls it.
    await agents.evaluate((el) => el.scrollIntoView({ inline: 'center', block: 'nearest' }))
    const tile = await studio
      .locator('[data-testid="spaces-dock-tile"][data-block-type="divider"]')
      .boundingBox()
    // The artboard scrolls like the sidebar: bring its end into view first.
    const endSlot = agents.getByTestId('studio-end-slot')
    await endSlot.scrollIntoViewIfNeeded()
    const end = await endSlot.boundingBox()
    expect(tile && end).toBeTruthy()
    await mainWindow.mouse.move(tile!.x + tile!.width / 2, tile!.y + tile!.height / 2)
    await mainWindow.mouse.down()
    await mainWindow.mouse.move(end!.x + end!.width / 2, end!.y + end!.height / 2, { steps: 12 })
    await mainWindow.mouse.up()
    const divider = agents.locator('[data-testid="studio-block"][data-block-type="divider"]')
    await expect(divider).toHaveCount(1)
    await expect(agents).toHaveAttribute('data-active', 'true')

    // Delete removes the selected block.
    await mainWindow.keyboard.press('Escape')
    await divider.click()
    await expect(settings.getByTestId('block-settings')).toHaveAttribute(
      'data-block-type',
      'divider'
    )
    await settings.getByRole('button', { name: 'Remove' }).click()
    await expect(divider).toHaveCount(0)

    // Done: the sidebar shows the heading in Today.
    await today.getByTestId('space-artboard-label').click()
    await expect(settings.getByTestId('space-settings')).toBeVisible()
    await mainWindow.keyboard.press('Escape')
    await studio.getByTestId('spaces-studio-done').click()
    await expect(shownSpace(mainWindow)).toHaveAttribute('data-space-id', 'today')
    await expect(block(mainWindow, 'heading')).toHaveText('Morning')
  })

  test('the switcher setting lives in the builder; the old Lenses link opens it', async ({
    mainWindow
  }) => {
    await mainWindow.evaluate(() =>
      window.dispatchEvent(new CustomEvent('open-settings', { detail: 'lenses' }))
    )
    const studio = mainWindow.getByTestId('spaces-studio')
    await expect(studio).toBeVisible()
    await studio
      .getByRole('radiogroup', { name: 'Switch spaces' })
      .getByRole('radio', { name: 'Footer menu' })
      .click()
    await studio.getByTestId('spaces-studio-done').click()
    await expect(mainWindow.getByTestId('space-button')).toBeVisible()
    await expect(mainWindow.getByTestId('space-switcher')).toHaveCount(0)
  })

  test("an older release's lenses come back as spaces, the shown one as it was", async ({
    mainWindow
  }) => {
    const display = { treeStatusFilter: ['in_progress', 'todo', 'review'] }
    await mainWindow.evaluate(
      ({ display }) => {
        const s = (window as unknown as { __slayzone_tabStore: Store }).__slayzone_tabStore
        s.getState()._loadState({
          tabs: [],
          activeTabIndex: 0,
          selectedProjectId: '',
          sidebarView: 'tree',
          spacesEnabled: true,
          lenses: [
            {
              id: 'today',
              builtin: 'today',
              name: 'Today',
              icon: 'today',
              hidden: false,
              spec: { group: 'project', look: 'flat', projects: 'all', needsYou: false, display }
            },
            {
              id: 'task-status',
              builtin: 'task-status',
              name: 'Task status',
              icon: 'status',
              hidden: false,
              spec: { group: 'status', look: 'cards', projects: 'all', needsYou: false, display }
            }
          ],
          activeLensId: 'task-status',
          treeLensGroup: 'status',
          treeShowAllProjects: true,
          ...display
        })
      },
      { display }
    )
    // The lens button was in the footer: spaces switch there.
    const button = mainWindow.getByTestId('space-button')
    await expect(button).toHaveAttribute('data-space-id', 'task-status')
    const byStatus = mainWindow.locator('[data-testid="space-task-list"][data-group-by="status"]')
    const group = (key: string) =>
      byStatus.locator(`[data-testid="space-task-group"][data-group-key="${key}"]`)
    await expect(group('in_progress').locator(`[data-task-id="${alphaRunning}"]`)).toBeVisible()
    await expect(group('todo').locator(`[data-task-id="${alphaTodo}"]`)).toBeVisible()
    await expect(group('review').locator(`[data-task-id="${betaReview}"]`)).toBeVisible()

    await mainWindow.keyboard.press(spaceKey(1))
    await expect(button).toHaveAttribute('data-space-id', 'today')
    await expect(mainWindow.locator('[data-project-look]').first()).toHaveAttribute(
      'data-project-look',
      'flat'
    )
    // An older release had no views switch, so views come back off: Today keeps its
    // Views block, which shows once views are turned on.
    await expect(block(mainWindow, 'views')).toHaveCount(0)
    await store(mainWindow, 'setViewsEnabled', true)
    await expect(block(mainWindow, 'views')).toBeVisible()
  })
})
