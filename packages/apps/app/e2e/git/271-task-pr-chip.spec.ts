import { execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { Locator, Page } from '@playwright/test'
import {
  test as base,
  expect,
  newRuntimeDir,
  openSettingsRoute,
  closeSettingsView,
  resetApp,
  seed,
  createIsolatedGitRepo,
  settingsView
} from '../fixtures/electron'
import { createFakeGh, FAKE_PR_URL } from '../fixtures/fake-gh'
import {
  layoutOf,
  openNewPanelMenu,
  openTaskWithLayout,
  panel,
  storedLayout,
  strip
} from '../fixtures/task-layout'

// The task's pull request on the task page, against a scripted gh: the PR chip in the
// title row (state, #number, review state, checks), which shows or hides the task's
// Pull request panel (a Git panel of just the PR tab); Add panel ▸ Pull request; the
// setting that hides the chip; and the Git panel's own PR tab, unchanged.
//
// E2E_SHOT_DIR=<dir>: a screenshot of the title row with the chip and the panel open.

const fakeGh = createFakeGh(newRuntimeDir('fake-gh-chip'))

const test = base.extend<object>({
  appExtraEnv: [
    async ({}, use) => {
      await use({ SLAYZONE_COMPUTER_BIN_OVERRIDE_DIR: fakeGh.binDir })
    },
    { scope: 'worker' }
  ]
})

// Settings only: no agent to start, the PR panel comes from the chip.
const SETTINGS_ONLY = layoutOf([{ id: 'c1', slots: [{ id: 's1', tabs: ['settings'] }] }])
const GIT_ALL = layoutOf([{ id: 'c1', slots: [{ id: 's1', tabs: ['diff'] }] }])

const chip = (page: Page): Locator => page.locator('[data-testid="task-header-pr-chip"]:visible')
const toggles = (page: Page): Locator => page.locator('[data-testid="panel-toggles"]:visible')
const prView = (page: Page): Locator => strip(page).getByTestId('pr-view')

const shotDir = process.env.E2E_SHOT_DIR
async function shot(page: Page, name: string): Promise<void> {
  if (!shotDir) return
  fs.mkdirSync(shotDir, { recursive: true })
  await page.screenshot({ path: path.join(shotDir, `${name}.png`), animations: 'disabled' })
}

type Instances = Record<string, { kind: string; settings: Record<string, unknown> }>
/** The task's Pull request panels (Git panels of just the PR tab), as stored. */
const prPanels = async (page: Page, taskId: string): Promise<string[]> =>
  Object.entries(((await storedLayout(page, taskId))?.instances ?? {}) as Instances)
    .filter(([, i]) => i.kind === 'git' && JSON.stringify(i.settings.gitTabs) === '["pr"]')
    .map(([id]) => id)

test.describe('Task PR chip + Pull request panel', () => {
  test.describe.configure({ mode: 'serial', timeout: 90_000 })
  let projectId = ''

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const repo = createIsolatedGitRepo('task-pr-chip')
    fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n')
    execSync(
      'git add a.txt && git -c commit.gpgsign=false commit -m a && git remote add origin https://github.com/acme/widgets.git',
      { cwd: repo }
    )
    const p = await seed(mainWindow).createProject({
      name: 'PR chip',
      color: '#22c55e',
      path: repo
    })
    projectId = p.id
  })

  test('the chip shows the linked PR: state, number, review state, checks', async ({
    mainWindow: page
  }) => {
    await openTaskWithLayout(page, projectId, 'PR chip linked', SETTINGS_ONLY, ['settings'], {
      update: { prUrl: FAKE_PR_URL }
    })
    const c = chip(page)
    await expect(c).toBeVisible({ timeout: 20_000 })
    await expect(c).toContainText('#192')
    await expect(c).toContainText('Review required')
    await expect(c).toHaveAttribute('data-checks', 'FAILURE')
    await expect(c.getByLabel('Open')).toBeVisible()
    await expect(c.getByLabel('Checks failing')).toBeVisible()
    await expect(c).toHaveAttribute('aria-pressed', 'false')
  })

  test('clicking the chip opens the Pull request panel; again closes it', async ({
    mainWindow: page
  }) => {
    const taskId = await openTaskWithLayout(
      page,
      projectId,
      'PR chip toggle',
      SETTINGS_ONLY,
      ['settings'],
      { update: { prUrl: FAKE_PR_URL } }
    )
    const c = chip(page)
    await expect(c).toBeVisible({ timeout: 20_000 })
    await expect(prView(page)).toHaveCount(0)

    await c.click()
    await expect(prView(page)).toBeVisible({ timeout: 20_000 })
    await expect(prView(page).getByTestId('pr-pill')).toContainText('#192')
    await expect(c).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => prPanels(page, taskId)).toHaveLength(1)
    const [id] = await prPanels(page, taskId)
    // Its own name and toggle in the title row.
    await expect(panel(page, id).getByTestId('git-panel-title')).toContainText('Pull request')
    const toggle = toggles(page).getByRole('button', { name: 'Pull request' })
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await shot(page, 'task-pr-chip-panel-open')

    await c.click()
    await expect(prView(page)).toBeHidden()
    await expect(c).toHaveAttribute('aria-pressed', 'false')
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')

    // Again: the same panel shows, no second one.
    await c.click()
    await expect(prView(page)).toBeVisible({ timeout: 20_000 })
    await expect(c).toHaveAttribute('aria-pressed', 'true')
    expect(await prPanels(page, taskId)).toEqual([id])

    // The title-row toggle hides it too; the chip follows.
    await toggle.click()
    await expect(prView(page)).toBeHidden()
    await expect(c).toHaveAttribute('aria-pressed', 'false')
  })

  test('⋮ → Add panel → Pull request adds the panel once', async ({ mainWindow: page }) => {
    const taskId = await openTaskWithLayout(
      page,
      projectId,
      'PR chip menu',
      SETTINGS_ONLY,
      ['settings'],
      { update: { prUrl: FAKE_PR_URL } }
    )
    const menu = await openNewPanelMenu(page)
    await menu.getByTestId('new-panel-pr').click()
    await expect(prView(page)).toBeVisible({ timeout: 20_000 })
    await expect.poll(() => prPanels(page, taskId)).toHaveLength(1)
    await expect(chip(page)).toHaveAttribute('aria-pressed', 'true')

    // Adding it again shows the one the task has.
    const again = await openNewPanelMenu(page)
    await again.getByTestId('new-panel-pr').click()
    await expect(page.getByTestId('task-menu-content')).toHaveCount(0)
    expect(await prPanels(page, taskId)).toHaveLength(1)
  })

  test("a task with no link shows its branch's PR", async ({ mainWindow: page }) => {
    await openTaskWithLayout(page, projectId, 'PR chip branch', SETTINGS_ONLY, ['settings'])
    const c = chip(page)
    await expect(c).toBeVisible({ timeout: 30_000 })
    await expect(c).toContainText('#192')
  })

  test('the setting off hides the chip; the panel stays available', async ({
    mainWindow: page
  }) => {
    const taskId = await openTaskWithLayout(
      page,
      projectId,
      'PR chip setting',
      SETTINGS_ONLY,
      ['settings'],
      { update: { prUrl: FAKE_PR_URL } }
    )
    await expect(chip(page)).toBeVisible({ timeout: 20_000 })

    await openSettingsRoute(page, { kind: 'prefs', page: 'layout' })
    const sw = settingsView(page).getByRole('switch', {
      name: 'Show pull request chip in task header'
    })
    await expect(sw).toHaveAttribute('aria-checked', 'true')
    await sw.click()
    await expect(sw).toHaveAttribute('aria-checked', 'false')
    await closeSettingsView(page)
    await expect(chip(page)).toHaveCount(0)

    const menu = await openNewPanelMenu(page)
    await menu.getByTestId('new-panel-pr').click()
    await expect(prView(page)).toBeVisible({ timeout: 20_000 })
    await expect.poll(() => prPanels(page, taskId)).toHaveLength(1)

    await openSettingsRoute(page, { kind: 'prefs', page: 'layout' })
    await sw.click()
    await expect(sw).toHaveAttribute('aria-checked', 'true')
    await closeSettingsView(page)
    await expect(chip(page)).toBeVisible({ timeout: 20_000 })
  })

  test("the Git panel's PR tab still shows the PR", async ({ mainWindow: page }) => {
    await openTaskWithLayout(page, projectId, 'PR chip git tab', GIT_ALL, ['diff'], {
      update: { prUrl: FAKE_PR_URL }
    })
    const git = panel(page, 'diff')
    const prTab = git.getByRole('button', { name: /^Pull request/ })
    await expect(prTab).toBeVisible({ timeout: 20_000 })
    await prTab.click()
    await expect(git.getByTestId('pr-view')).toBeVisible({ timeout: 20_000 })
    await expect(git.getByTestId('pr-view').getByTestId('pr-pill')).toContainText('#192')
    // The Git panel showing its PR tab is not the Pull request panel: the chip stays off.
    await expect(chip(page)).toHaveAttribute('aria-pressed', 'false')
  })
})
