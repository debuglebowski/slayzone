import { execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { test, expect, seed, resetApp, createIsolatedGitRepo } from '../fixtures/electron'
import {
  layoutOf,
  openChoiceSubmenu,
  openNewPanelMenu,
  openTaskWithLayout,
  panel,
  storedLayout
} from '../fixtures/task-layout'

// Each Git panel picks its own tabs (settings.gitTabs): e.g. one panel of just the
// diff beside one of the pull request. A panel of one tab names it in its header
// instead of a tab bar of one; its Tabs menu changes the pick; ⋮ → Add panel → Git ▸
// adds a panel of one tab, Git itself a panel of all tabs.

const GENERAL = 'git:bbbb2222'

const LAYOUT = layoutOf(
  [
    { id: 'diff', slots: [{ id: 'diff', tabs: ['diff'] }] },
    { id: 'g2', slots: [{ id: 's-g2', tabs: [GENERAL] }] }
  ],
  { diff: { gitTabs: ['changes'] }, [GENERAL]: { gitTabs: ['general'] } }
)

const title = (page: Page, panelId: string) => panel(page, panelId).getByTestId('git-panel-title')
const tabButton = (page: Page, panelId: string, name: RegExp) =>
  panel(page, panelId).getByRole('button', { name })
type Instances = Record<string, { kind: string; settings: Record<string, unknown> }>
const instances = async (page: Page, taskId: string) =>
  ((await storedLayout(page, taskId))?.instances ?? {}) as Instances

test.describe('Layout: a Git panel of its own tabs', () => {
  test.describe.configure({ timeout: 90_000 })
  let projectId = ''

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const repo = createIsolatedGitRepo('git-panel-tabs')
    fs.rmSync(repo, { recursive: true, force: true })
    const fresh = createIsolatedGitRepo('git-panel-tabs')
    fs.writeFileSync(path.join(fresh, 'a.txt'), 'a\n')
    execSync('git add a.txt && git -c commit.gpgsign=false commit -m a', { cwd: fresh })
    const p = await seed(mainWindow).createProject({
      name: 'Git tabs',
      color: '#f97316',
      path: fresh
    })
    projectId = p.id
  })

  test('each panel shows its own tabs; the Tabs menu changes the pick', async ({
    mainWindow: page
  }) => {
    const taskId = await openTaskWithLayout(page, projectId, 'Git tabs 1', LAYOUT, [
      'diff',
      GENERAL
    ])
    // One tab each: named in the header, no tab bar.
    await expect(title(page, 'diff')).toHaveText('Diff')
    await expect(title(page, GENERAL)).toHaveText('General')
    await expect(tabButton(page, 'diff', /^General/)).toHaveCount(0)
    await expect(tabButton(page, GENERAL, /^Diff/)).toHaveCount(0)

    // The Diff panel adds General: a tab bar of two, saved with the panel.
    await panel(page, 'diff').getByTestId('git-panel-tabs-menu').click()
    await page.getByRole('menuitemcheckbox', { name: 'General' }).click()
    await expect
      .poll(async () => (await instances(page, taskId)).diff?.settings.gitTabs)
      .toEqual(['general', 'changes'])
    // The menu stays open for more picks (and hides the page from role queries).
    await page.keyboard.press('Escape')
    await expect(title(page, 'diff')).toHaveCount(0)
    await expect(tabButton(page, 'diff', /^General/)).toBeVisible()
    await expect(tabButton(page, 'diff', /^Diff/)).toBeVisible()
    // The other panel is untouched.
    await expect(title(page, GENERAL)).toHaveText('General')

    // All tabs: back to the Git settings' tabs, nothing picked.
    await panel(page, 'diff').getByTestId('git-panel-tabs-menu').click()
    await page.getByRole('menuitemcheckbox', { name: 'All tabs' }).click()
    await expect
      .poll(async () => (await instances(page, taskId)).diff?.settings.gitTabs)
      .toBeUndefined()
    await page.keyboard.press('Escape')
  })

  test('⋮ → Add panel → Git ▸ Pull request adds a panel of that tab', async ({
    mainWindow: page
  }) => {
    const taskId = await openTaskWithLayout(page, projectId, 'Git tabs 2', LAYOUT, [
      'diff',
      GENERAL
    ])
    const menu = await openNewPanelMenu(page)
    const pr = page.getByTestId('new-panel-git:pr')
    await openChoiceSubmenu(page, menu.getByTestId('new-panel-git'), pr)
    await pr.click()
    let added = ''
    await expect
      .poll(async () => {
        const found = Object.entries(await instances(page, taskId)).find(
          ([id, i]) => i.kind === 'git' && id !== 'diff' && id !== GENERAL
        )
        added = found?.[0] ?? ''
        return found?.[1].settings.gitTabs
      })
      .toEqual(['pr'])
    await expect(title(page, added)).toHaveText('Pull request')
    // This repo has no GitHub remote: the panel says so instead of showing nothing.
    await expect(panel(page, added)).toContainText('Pull requests need a GitHub remote')
  })

  test('⋮ → Add panel → Git itself adds a panel of all tabs', async ({ mainWindow: page }) => {
    const taskId = await openTaskWithLayout(page, projectId, 'Git tabs 3', LAYOUT, [
      'diff',
      GENERAL
    ])
    const menu = await openNewPanelMenu(page)
    const git = menu.getByTestId('new-panel-git')
    // Its submenu sets All tabs apart from the single tabs.
    const all = page.getByTestId('new-panel-git:all')
    await openChoiceSubmenu(page, git, all)
    await expect(all.locator('xpath=following-sibling::*[1]')).toHaveAttribute('role', 'separator')
    await git.click()
    const added = async () =>
      Object.entries(await instances(page, taskId))
        .filter(([id, i]) => i.kind === 'git' && id !== 'diff' && id !== GENERAL)
        .map(([, i]) => i.settings.gitTabs ?? 'all')
    await expect.poll(added).toEqual(['all'])
    // The menu closes, as after any choice.
    await expect(page.getByTestId('task-menu-content')).toHaveCount(0)
  })
})
