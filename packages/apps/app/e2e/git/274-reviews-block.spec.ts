import { execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { Locator, Page } from '@playwright/test'
import {
  test as base,
  expect,
  newRuntimeDir,
  resetApp,
  seed,
  createIsolatedGitRepo
} from '../fixtures/electron'
import { designShot } from '../fixtures/design-shots'
import { createFakeGh } from '../fixtures/fake-gh'

// The Reviews space block (review-inbox plan, phase 3), against a scripted gh: added
// from Settings › Spaces, it lists my PRs that need me (review requests, PRs returned
// to me) under a yellow "Reviews · n", each with why in a word; its settings switch it
// to every PR, fewer rows ("N more"), one project, or one row with a count. A row click
// opens the Pull requests view at that PR: views off, a toast turns them on; no such
// view yet, one is made from the Reviews template. The panel switches to the PR's tab
// and shows it (its project's PR view, or a summary for a repo of no project); the
// one row opens the view as it is.
//
// E2E_SHOT_DIR=<dir>: screenshots of the block and the view, for the design check.

const fakeGh = createFakeGh(newRuntimeDir('fake-gh-reviews-block'))

// The gh answer the review inbox's own specs use (`270-review-prs`), with "merged
// today" moved to now: #190 merged this morning, #189 two days ago.
const FIXTURE = path.join(
  import.meta.dirname,
  '../../../../domains/worktrees/src/server/__fixtures__/review-prs-search.json'
)
function searchAnswer(): unknown {
  const json = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'))
  const now = new Date()
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const merged = json.data.merged.nodes as { number: number; mergedAt: string }[]
  merged[0].mergedAt = new Date(
    midnight.getTime() + (now.getTime() - midnight.getTime()) / 2
  ).toISOString()
  merged[1].mergedAt = new Date(midnight.getTime() - 2 * 86_400_000).toISOString()
  return json
}

const test = base.extend<object>({
  appExtraEnv: [
    async ({}, use) => {
      await use({ SLAYZONE_COMPUTER_BIN_OVERRIDE_DIR: fakeGh.binDir })
    },
    { scope: 'worker' }
  ]
})

const PR_192 = 'https://github.com/acme/widgets/pull/192'
const PR_53 = 'https://github.com/acme/deploy/pull/53'
type Store = {
  setState: (s: unknown) => void
  getState: () => Record<string, unknown> & {
    applySpace: (id: string) => void
    updateBlock: (spaceId: string, blockId: string, patch: unknown) => void
    openView: (id: string | null) => void
  }
}

/** Change the Today space's Reviews block's config (what its settings popover sets). */
async function setBlockConfig(page: Page, config: Record<string, unknown>): Promise<void> {
  await page.evaluate((patch) => {
    const s = (window as unknown as { __slayzone_tabStore: Store }).__slayzone_tabStore
    const today = (
      s.getState().spaces as { id: string; blocks: { id: string; type: string }[] }[]
    ).find((sp) => sp.id === 'today')
    const block = today?.blocks.find((b) => b.type === 'reviews')
    if (block) s.getState().updateBlock('today', block.id, { config: patch })
  }, config)
}

const tabState = (page: Page) =>
  page.evaluate(() => {
    const s = (window as unknown as { __slayzone_tabStore: Store }).__slayzone_tabStore.getState()
    return {
      viewsEnabled: s.viewsEnabled as boolean,
      activeViewId: s.activeViewId as string | null,
      views: s.views as { id: string; name: string; preset: string }[]
    }
  })

const panel = (page: Page): Locator => page.getByTestId('view-prs-panel')
const panelRow = (page: Page, n: number): Locator =>
  panel(page).locator(`[data-testid="prs-row"][data-pr="${n}"]`)
const blockRow = (page: Page, url: string): Locator =>
  sidebarBlock(page).locator(`[data-testid="sidebar-review-row"][data-pr-url="${url}"]`)

const sidebarBlock = (page: Page): Locator =>
  page
    .getByTestId('tree-projects-scroll')
    .locator('[data-testid="space-block"][data-block-type="reviews"]')
const rows = (page: Page): Locator =>
  sidebarBlock(page).locator('[data-testid="sidebar-review-row"]')

async function openStudio(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Spaces…' }).click()
  const studio = page.getByTestId('spaces-studio')
  await expect(studio).toBeVisible()
  return studio
}

/** Open the Today block's settings in the studio (its popover). */
async function blockSettings(page: Page): Promise<Locator> {
  const studio = await openStudio(page)
  await studio
    .locator('[data-testid="space-artboard"][data-space-id="today"]')
    .locator('[data-testid="studio-block"][data-block-type="reviews"]')
    .click()
  const settings = page.getByTestId('studio-popover')
  await expect(settings.getByTestId('block-settings')).toHaveAttribute('data-block-type', 'reviews')
  return settings
}

/** Pick `option` in the block's dropdown `label`. */
async function choose(page: Page, settings: Locator, label: string, option: string): Promise<void> {
  const select = settings.getByRole('combobox', { name: label, exact: true })
  await select.click()
  await page.getByRole('option', { name: option, exact: true }).click()
  await expect(select).toHaveText(option)
}

async function closeStudio(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('studio-popover')).toHaveCount(0)
  await page.getByTestId('spaces-studio-done').click()
  await expect(page.getByTestId('spaces-studio')).toHaveCount(0)
}

test.describe('Reviews space block', () => {
  test.describe.configure({ mode: 'serial', timeout: 90_000 })
  let projectId = ''

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    fakeGh.setReviewSearch(searchAnswer())
    // A project whose origin is acme/widgets: the PRs of that repo are its.
    const repo = createIsolatedGitRepo('reviews-block')
    fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n')
    execSync(
      'git add a.txt && git -c commit.gpgsign=false commit -m a && git remote add origin git@github.com:Acme/Widgets.git',
      { cwd: repo }
    )
    projectId = (
      await seed(mainWindow).createProject({ name: 'Widgets', color: '#22c55e', path: repo })
    ).id
    await seed(mainWindow).refreshData()
    await mainWindow.evaluate(() => {
      const s = (window as unknown as { __slayzone_tabStore: Store }).__slayzone_tabStore
      s.setState({ sidebarView: 'tree', selectedProjectId: '', spacesEnabled: true })
      s.getState().applySpace('today')
    })
  })

  test('added in Settings › Spaces: the PRs that need me, each with why', async ({
    mainWindow: page
  }) => {
    const studio = await openStudio(page)
    await studio.locator('[data-testid="spaces-dock-tile"][data-block-type="reviews"]').click()
    const settings = page.getByTestId('studio-popover')
    await expect(settings.getByTestId('block-settings')).toHaveAttribute(
      'data-block-type',
      'reviews'
    )
    // The preview draws sample PRs, never asks GitHub.
    await expect(
      studio
        .locator('[data-testid="space-artboard"][data-space-id="today"]')
        .locator('[data-testid="sidebar-review-row"]')
        .first()
    ).toBeVisible()
    await closeStudio(page)

    // Needs me: 3 review requests (one of a team) and 1 PR returned to me.
    await expect(sidebarBlock(page).getByTestId('space-block-title')).toHaveText('Reviews · 4')
    await expect(rows(page)).toHaveCount(4)
    await expect(rows(page).getByTestId('sidebar-review-reason')).toHaveText([
      'review',
      'team',
      'review',
      'changes'
    ])
    await expect(rows(page).nth(0)).toContainText('Sign invite links with a per-invite token')
    await expect(rows(page).nth(3)).toContainText('feat: shout widget names')
    await expect(sidebarBlock(page).getByTestId('sidebar-reviews-more')).toHaveCount(0)
  })

  test('all my PRs, at most 3: "N more"; one project', async ({ mainWindow: page }) => {
    const settings = await blockSettings(page)
    await choose(page, settings, 'Show', 'All my PRs')
    await choose(page, settings, 'Show at most', '3')
    await closeStudio(page)

    // Every section: 3 to review, returned, approved, 2 waiting, a draft, 2 merging.
    await expect(sidebarBlock(page).getByTestId('space-block-title')).toHaveText('Reviews · 10')
    await expect(rows(page)).toHaveCount(3)
    await expect(sidebarBlock(page).getByTestId('sidebar-reviews-more')).toHaveText('7 more')

    // One project: the acme/widgets PRs (192–196, and #190 merged today).
    await setBlockConfig(page, { projectIds: [projectId] })
    await expect(sidebarBlock(page).getByTestId('space-block-title')).toHaveText('Reviews · 6')
    await expect(rows(page).getByTestId('sidebar-review-reason')).toHaveText([
      'changes',
      'approved',
      'waiting'
    ])
    await expect(sidebarBlock(page).getByTestId('sidebar-reviews-more')).toHaveText('3 more')
  })

  test('a row click, views off: a toast turns them on; a Reviews view is made, at that PR', async ({
    mainWindow: page,
    electronApp
  }) => {
    expect((await tabState(page)).viewsEnabled).toBe(false)
    // #192 is returned to me: the Created tab's.
    await blockRow(page, PR_192).click()
    await expect(page.getByText('Pull requests open in a view, and views are off')).toBeVisible()
    expect((await tabState(page)).activeViewId).toBeNull()
    await page.getByRole('button', { name: 'Turn on views' }).click()

    // The same view Settings › Views › New view › Reviews makes, shown at once.
    await expect.poll(async () => (await tabState(page)).viewsEnabled).toBe(true)
    const state = await tabState(page)
    const made = state.views.find((v) => v.preset === 'reviews')
    expect(made?.name).toBe('Reviews')
    expect(state.activeViewId).toBe(made?.id)

    const p = panel(page)
    await expect(p).toBeVisible({ timeout: 20_000 })
    await expect(p.getByTestId('prs-keys')).toHaveAttribute('data-tab', 'created')
    await expect(panelRow(page, 192)).toHaveAttribute('data-selected', 'true', {
      timeout: 30_000
    })
    await expect(p.getByTestId('prs-detail')).toHaveAttribute('data-pr', '192')
    // Its project's PR: the full PR view.
    await expect(p.getByTestId('pr-view')).toBeVisible({ timeout: 20_000 })
    // The block marks the PR on screen.
    await expect(blockRow(page, PR_192)).toHaveAttribute('data-active', 'true')
    await designShot(electronApp, page, 'reviews-view-list-selected')
  })

  test('a row of another tab: the panel switches to it and shows that PR', async ({
    mainWindow: page,
    electronApp
  }) => {
    // Needs me, every project: #53 (acme/deploy, no project) asks for my review.
    await setBlockConfig(page, { show: 'needs', projectIds: null, limit: 5 })
    await expect(sidebarBlock(page).getByTestId('space-block-title')).toHaveText('Reviews · 4')
    await expect(panel(page).getByTestId('prs-keys')).toHaveAttribute('data-tab', 'created')
    await blockRow(page, PR_53).click()

    const p = panel(page)
    await expect(p.getByTestId('prs-keys')).toHaveAttribute('data-tab', 'review')
    await expect(panelRow(page, 53)).toHaveAttribute('data-selected', 'true')
    // A repo of no project: the summary.
    await expect(p.getByTestId('prs-other-detail').getByTestId('pr-number')).toHaveText('#53')
    await expect(p.getByTestId('prs-other-detail')).toContainText('acme/deploy')
    await expect(blockRow(page, PR_53)).toHaveAttribute('data-active', 'true')
    await expect(blockRow(page, PR_192)).toHaveAttribute('data-active', 'false')

    // A pick in the panel moves the block's mark too.
    await panelRow(page, 3399).click()
    await expect(blockRow(page, 'https://github.com/acme/api/pull/3399')).toHaveAttribute(
      'data-active',
      'true'
    )
    await expect(p.getByTestId('prs-other-detail').getByTestId('pr-number')).toHaveText('#3399')
    await expect(p.getByTestId('prs-other-detail')).toContainText('acme/api')
    await designShot(electronApp, page.getByTestId('tree-projects-scroll'), 'reviews-block-list')
  })

  test('one row: the count; a click opens the Pull requests view', async ({ mainWindow: page }) => {
    const settings = await blockSettings(page)
    await choose(page, settings, 'Style', 'One row')
    await closeStudio(page)

    const row = sidebarBlock(page).getByTestId('sidebar-reviews-row')
    await expect(row).toContainText('Reviews')
    await expect(sidebarBlock(page).getByTestId('sidebar-reviews-count')).toHaveText('4')
    await expect(rows(page)).toHaveCount(0)

    // Away to the Home board, then back through the row: the view, not a second one.
    await page.evaluate(() =>
      (window as unknown as { __slayzone_tabStore: Store }).__slayzone_tabStore
        .getState()
        .openView(null)
    )
    await expect(panel(page)).toBeHidden()
    await expect(row).toHaveAttribute('data-active', 'false')
    await row.click()
    const state = await tabState(page)
    const reviews = state.views.filter((v) => v.preset === 'reviews')
    expect(reviews).toHaveLength(1)
    await expect.poll(async () => (await tabState(page)).activeViewId).toBe(reviews[0].id)
    await expect(panel(page)).toBeVisible()
    await expect(row).toHaveAttribute('data-active', 'true')
  })
})
