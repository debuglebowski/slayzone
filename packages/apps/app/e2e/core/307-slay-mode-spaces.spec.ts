/**
 * Slay Mode takes the tasks of the space the sidebar shows: the ones that need you, then
 * (nothing needs you) the space's Triage and its Todo / Backlog to refine. Spaces off:
 * every project's, by Slay Mode's own conditions. The Queue panel's header switches space
 * (as ⌃1–9 does), and the queue is in the space's order. A space may have Slay Mode rules of
 * its own instead: its sidebar then lists what Slay Mode leaves out.
 */
import type { Page } from '@playwright/test'
import {
  test,
  expect,
  seed,
  resetApp,
  enableSlayModeLab,
  closeSettingsView,
  TEST_PROJECT_PATH
} from '../fixtures/electron'

const slayMode = (page: Page) => page.getByTestId('slay-mode')
const waiting = (page: Page) => page.getByTestId('slay-mode-waiting-value')

interface Block {
  id: string
  config: Record<string, unknown>
}
interface TabState {
  spaces: Array<{ id: string; blocks: Block[] }>
}

/** A space of one Projects block, showing only `projectId`; the sidebar shows it. */
async function showProjectSpace(page: Page, projectId: string): Promise<void> {
  await page.evaluate((pid) => {
    const store = (
      window as unknown as {
        __slayzone_tabStore: {
          getState: () => TabState
          setState: (s: Record<string, unknown>) => void
        }
      }
    ).__slayzone_tabStore
    const projects = store.getState().spaces.find((s) => s.id === 'projects')
    if (!projects) throw new Error('no Projects space')
    const [block] = projects.blocks
    const only = {
      ...projects,
      id: 'only-one',
      name: 'Only one',
      builtin: null,
      blocks: [{ ...block, id: 'only-one:projects', config: { ...block.config, projects: [pid] } }]
    }
    store.setState({
      sidebarView: 'tree',
      spacesEnabled: true,
      spaces: [...store.getState().spaces, only],
      activeSpaceId: 'only-one'
    })
  }, projectId)
}

async function toggle(page: Page, open: boolean): Promise<void> {
  await page.keyboard.press(open ? 'ControlOrMeta+Shift+S' : 'Escape')
  if (open) await expect(slayMode(page)).toBeVisible()
  else await expect(slayMode(page)).toBeHidden()
}

/** A key on Slay Mode's own control. */
async function press(page: Page, key: string): Promise<void> {
  await page.getByTestId('slay-mode-exit').focus()
  await page.keyboard.press(key)
}

test.describe('Slay Mode in a space', () => {
  let alpha = ''
  const ids: Record<string, string> = {}

  test.beforeAll(async ({ mainWindow }) => {
    await enableSlayModeLab(mainWindow)
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const project = async (name: string, color: string) =>
      (await s.createProject({ name, color, path: TEST_PROJECT_PATH })).id
    alpha = await project('Slay Alpha', '#3b82f6')
    const beta = await project('Slay Beta', '#f59e0b')
    for (const [name, projectId] of [
      ['Alpha', alpha],
      ['Beta', beta]
    ])
      for (const status of ['in_progress', 'inbox', 'todo'])
        ids[`${name} ${status}`] = (
          await s.createNewTask({ projectId, title: `${name} ${status}`, status })
        ).id
    await s.refreshData()
  })

  test("only the space's tasks: the queue, then Triage and Refine", async ({ mainWindow }) => {
    // Spaces off: both projects.
    await toggle(mainWindow, true)
    await expect(waiting(mainWindow)).toHaveText('2')
    await toggle(mainWindow, false)

    await showProjectSpace(mainWindow, alpha)
    await toggle(mainWindow, true)
    await expect(waiting(mainWindow)).toHaveText('1')
    await expect(mainWindow.getByTestId('slay-mode-task')).toHaveAttribute(
      'data-task-id',
      ids['Alpha in_progress']
    )

    // Triage: the space's one new task, not Beta's.
    await press(mainWindow, 'i')
    await expect(mainWindow.getByTestId('slay-mode-triage-title')).toHaveText('Alpha inbox')
    await mainWindow.keyboard.press('j')
    await expect(mainWindow.getByTestId('slay-mode-triage-title')).toHaveText('Alpha inbox')
    await mainWindow.keyboard.press('i')
    await expect(mainWindow.getByTestId('slay-mode-triage')).toBeHidden()

    // Refine: the space's one Todo task.
    await press(mainWindow, 'f')
    await expect(mainWindow.getByTestId('slay-mode-refine-title')).toHaveText('Alpha todo')
    await expect(mainWindow.getByTestId('slay-mode-refine-count')).toContainText('1')
    await mainWindow.getByTestId('slay-mode-refine-exit').click()
    await expect(mainWindow.getByTestId('slay-mode-refine')).toBeHidden()

    // Settings names the space in place of Slay Mode's own conditions.
    await mainWindow.getByTestId('slay-mode-menu').click()
    await mainWindow.getByTestId('slay-mode-settings').click()
    const page = mainWindow.getByTestId('slay-mode-settings-page')
    await expect(page.getByTestId('slay-mode-settings-space')).toContainText('Only one')
    await expect(page.getByTestId('conditions-empty')).toHaveCount(0)
    await expect(page.getByTestId('slay-mode-settings-space-order')).toContainText('Only one')
    await expect(page.getByTestId('sort-rule')).toHaveCount(0)
    await expect(page.getByTestId('slay-mode-preview-queue')).toContainText('Alpha in_progress')
    await closeSettingsView(mainWindow)
    await mainWindow.getByTestId('slay-mode-exit').click()
    await expect(slayMode(mainWindow)).toBeHidden()
  })

  test('the Queue header switches space, with what waits in each; the queue is in its order', async ({
    mainWindow
  }) => {
    // "All": one Tasks block, titles Z to A. The sidebar shows "Only one" (the test before).
    const digit = await mainWindow.evaluate(() => {
      const store = (
        window as unknown as {
          __slayzone_tabStore: {
            getState: () => {
              spaces: Array<{ id: string; hidden: boolean; blocks: Block[] }>
            }
            setState: (s: Record<string, unknown>) => void
          }
        }
      ).__slayzone_tabStore
      const { spaces } = store.getState()
      const today = spaces.find((s) => s.id === 'today')
      const template = spaces.flatMap((s) => s.blocks).find((b) => 'sort' in b.config)
      if (!today || !template) throw new Error('no Tasks block to copy')
      const all = {
        ...today,
        id: 'all',
        name: 'All',
        builtin: null,
        blocks: [
          {
            ...template,
            id: 'all:tasks',
            config: {
              ...template.config,
              conditions: { op: 'and', items: [] },
              groupBy: 'none',
              sort: 'title',
              sortDir: 'desc',
              limit: 0
            }
          }
        ]
      }
      const next = [...spaces.filter((s) => s.id !== 'all'), all]
      store.setState({ spaces: next })
      return next.filter((s) => !s.hidden).findIndex((s) => s.id === 'only-one') + 1
    })

    await toggle(mainWindow, true)
    const queue = mainWindow.getByTestId('slay-mode-queue-needs-you')
    const space = mainWindow.getByTestId('slay-mode-space')
    await expect(space).toHaveText('Only one')
    await expect(mainWindow.getByTestId('slay-mode-queue-order')).toHaveCount(0)

    await space.click()
    const row = (id: string) =>
      mainWindow.locator(`[data-testid="space-menu-item"][data-space-id="${id}"]`)
    await expect(row('only-one').getByTestId('space-menu-waiting')).toHaveText('1')
    await expect(row('all').getByTestId('space-menu-waiting')).toHaveText('2')
    await row('all').click()
    await expect(space).toHaveText('All')
    await expect(waiting(mainWindow)).toHaveText('2')
    // Alpha still waits here: it stays shown. The queue goes as the space does, Z to A.
    await expect(mainWindow.getByTestId('slay-mode-task')).toHaveAttribute(
      'data-task-id',
      ids['Alpha in_progress']
    )
    await expect(queue.locator('[data-testid^="slay-mode-queue-row-"]')).toHaveText([
      /Beta in_progress/,
      /Alpha in_progress/
    ])

    // From a task the other space doesn't hold: its first one shows, at once.
    await queue.getByTestId(`slay-mode-queue-row-${ids['Beta in_progress']}`).click()
    await expect(mainWindow.getByTestId('slay-mode-task')).toHaveAttribute(
      'data-task-id',
      ids['Beta in_progress']
    )
    await mainWindow.keyboard.press(`${process.platform === 'darwin' ? 'Control' : 'Alt'}+${digit}`)
    await expect(space).toHaveText('Only one')
    await expect(waiting(mainWindow)).toHaveText('1')
    await expect(mainWindow.getByTestId('slay-mode-task')).toHaveAttribute(
      'data-task-id',
      ids['Alpha in_progress']
    )

    // Manage spaces: Settings, over Slay Mode.
    await space.click()
    await mainWindow.getByRole('menuitem', { name: 'Manage spaces…' }).click()
    await expect(mainWindow.getByTestId('spaces-studio')).toBeVisible()
    await closeSettingsView(mainWindow)
    await expect(slayMode(mainWindow)).toBeVisible()
  })

  test('a customized space: the sidebar lists every open task by status, Slay Mode only In progress', async ({
    mainWindow
  }) => {
    if (await slayMode(mainWindow).isVisible()) {
      await mainWindow.getByTestId('slay-mode-exit').click()
      await expect(slayMode(mainWindow)).toBeHidden()
    }
    const s = seed(mainWindow)
    const review = (
      await s.createNewTask({ projectId: alpha, title: 'Alpha review', status: 'review' })
    ).id
    await s.refreshData()
    await mainWindow.evaluate(() => {
      const store = (
        window as unknown as {
          __slayzone_tabStore: {
            getState: () => TabState
            setState: (s: Record<string, unknown>) => void
          }
        }
      ).__slayzone_tabStore
      const { spaces } = store.getState()
      const today = spaces.find((x) => x.id === 'today')
      const template = spaces.flatMap((x) => x.blocks).find((b) => 'sort' in b.config)
      if (!today || !template) throw new Error('no Tasks block to copy')
      const open = {
        ...today,
        id: 'open',
        name: 'Open',
        builtin: null,
        blocks: [
          {
            ...template,
            id: 'open:tasks',
            config: {
              ...template.config,
              conditions: { op: 'and', items: [{ field: 'done', op: 'not', values: [] }] },
              groupBy: 'status',
              limit: 0
            }
          }
        ]
      }
      store.setState({
        sidebarView: 'tree',
        spacesEnabled: true,
        spaces: [...spaces.filter((x) => x.id !== 'open'), open],
        activeSpaceId: 'open'
      })
    })

    // Same as the sidebar: the Review task waits in Slay Mode too.
    await toggle(mainWindow, true)
    await expect(waiting(mainWindow)).toHaveText('3')

    // Customize, in Settings: only In progress.
    await mainWindow.getByTestId('slay-mode-menu').click()
    await mainWindow.getByTestId('slay-mode-settings').click()
    const page = mainWindow.getByTestId('slay-mode-settings-page')
    const choice = page.getByTestId('slay-mode-settings-space-choice')
    await expect(choice).toHaveText('Same as sidebar')
    await choice.click()
    await mainWindow.getByRole('option', { name: 'Customize' }).click()
    await expect(page.getByTestId('slay-mode-settings-space')).toHaveCount(0)
    await page
      .getByTestId('conditions-empty')
      .getByRole('button', { name: 'Add condition' })
      .click()
    await mainWindow.getByTestId('add-condition-menu').getByText('Task status').click()
    await mainWindow.getByTestId('condition-values').getByText('In Progress').click()
    await mainWindow.keyboard.press('Escape')
    await expect(page.getByTestId('slay-mode-settings-count')).toHaveText('2 of 3 waiting tasks')
    await expect(page.getByTestId('slay-mode-preview-left')).toContainText('Alpha review')
    await closeSettingsView(mainWindow)

    // Slay Mode: no Review task; the space's menu counts the same.
    await expect(waiting(mainWindow)).toHaveText('2')
    const queue = mainWindow.getByTestId('slay-mode-queue-needs-you')
    await expect(queue.locator('[data-testid^="slay-mode-queue-row-"]')).toHaveCount(2)
    await expect(queue.getByTestId(`slay-mode-queue-row-${review}`)).toHaveCount(0)
    await mainWindow.getByTestId('slay-mode-space').click()
    await expect(
      mainWindow
        .locator('[data-testid="space-menu-item"][data-space-id="open"]')
        .getByTestId('space-menu-waiting')
    ).toHaveText('2')
    await mainWindow.keyboard.press('Escape')

    // Refine still follows the space: its two Todo tasks.
    await press(mainWindow, 'f')
    await expect(mainWindow.getByTestId('slay-mode-refine-count')).toContainText('2')
    await mainWindow.getByTestId('slay-mode-refine-exit').click()
    await mainWindow.getByTestId('slay-mode-exit').click()
    await expect(slayMode(mainWindow)).toBeHidden()

    // The sidebar: every open task, by status.
    const block = mainWindow.locator('[data-testid="space-block"][data-block-id="open:tasks"]')
    for (const [status, id] of [
      ['in_progress', ids['Alpha in_progress']],
      ['review', review],
      ['todo', ids['Beta todo']]
    ])
      await expect(
        block.locator(
          `[data-testid="space-task-group"][data-group-key="${status}"] [data-task-id="${id}"]`
        )
      ).toBeVisible()

    // The space's own settings hold the same choice; back to the sidebar, and the rules are kept.
    await mainWindow.evaluate(() => {
      window.dispatchEvent(new CustomEvent('open-settings', { detail: 'lenses' }))
    })
    const artboard = mainWindow.locator('[data-testid="space-artboard"][data-space-id="open"]')
    await artboard.getByTestId('space-artboard-label').click()
    const own = mainWindow.getByTestId('space-settings').getByTestId('space-slay-mode')
    await expect(own.getByTestId('space-slay-mode-take')).toContainText('In Progress')
    await own.getByTestId('space-slay-mode-choice').click()
    await mainWindow.getByRole('option', { name: 'Same as sidebar' }).click()
    await expect(own.getByTestId('space-slay-mode-take')).toHaveCount(0)
    await own.getByTestId('space-slay-mode-choice').click()
    await mainWindow.getByRole('option', { name: 'Customize' }).click()
    await expect(own.getByTestId('space-slay-mode-take')).toContainText('In Progress')
    await mainWindow.keyboard.press('Escape')
  })
})
