/**
 * Slay Mode takes the tasks of the space the sidebar shows: the ones that need you, then
 * (nothing needs you) the space's Triage and its Todo / Backlog to refine. Spaces off:
 * every project's, by Slay Mode's own conditions.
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
    await expect(page.getByTestId('slay-mode-preview-queue')).toContainText('Alpha in_progress')
    await closeSettingsView(mainWindow)
  })
})
