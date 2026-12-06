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
import { createFakeGh } from '../fixtures/fake-gh'

// The Reviews space block (review-inbox plan, phase 3), against a scripted gh: added
// from Settings › Spaces, it lists my PRs that need me (review requests, PRs returned
// to me) under a yellow "Reviews · n", each with why in a word; its settings switch it
// to every PR, fewer rows ("N more"), one project, or one row with a count. A click
// opens the Pull requests view — none here yet, so a toast says how to get one.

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

type Store = {
  setState: (s: unknown) => void
  getState: () => Record<string, unknown> & {
    applySpace: (id: string) => void
    updateBlock: (spaceId: string, blockId: string, patch: unknown) => void
  }
}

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
    await settings.getByRole('radio', { name: 'All my PRs' }).click()
    await settings.getByRole('radio', { name: '3', exact: true }).click()
    await closeStudio(page)

    // Every section: 3 to review, returned, approved, 2 waiting, a draft, 2 merging.
    await expect(sidebarBlock(page).getByTestId('space-block-title')).toHaveText('Reviews · 10')
    await expect(rows(page)).toHaveCount(3)
    await expect(sidebarBlock(page).getByTestId('sidebar-reviews-more')).toHaveText('7 more')

    // One project: the acme/widgets PRs (192–196, and #190 merged today).
    await page.evaluate(
      ({ pid }) => {
        const s = (window as unknown as { __slayzone_tabStore: Store }).__slayzone_tabStore
        const today = (
          s.getState().spaces as { id: string; blocks: { id: string; type: string }[] }[]
        ).find((sp) => sp.id === 'today')
        const block = today?.blocks.find((b) => b.type === 'reviews')
        if (block) s.getState().updateBlock('today', block.id, { config: { projectIds: [pid] } })
      },
      { pid: projectId }
    )
    await expect(sidebarBlock(page).getByTestId('space-block-title')).toHaveText('Reviews · 6')
    await expect(rows(page).getByTestId('sidebar-review-reason')).toHaveText([
      'changes',
      'approved',
      'waiting'
    ])
    await expect(sidebarBlock(page).getByTestId('sidebar-reviews-more')).toHaveText('3 more')
  })

  test('one row: the count; a click with no Pull requests view says how to get one', async ({
    mainWindow: page
  }) => {
    const settings = await blockSettings(page)
    await settings.getByRole('radio', { name: 'One row' }).click()
    await closeStudio(page)

    const row = sidebarBlock(page).getByTestId('sidebar-reviews-row')
    await expect(row).toContainText('Reviews')
    await expect(sidebarBlock(page).getByTestId('sidebar-reviews-count')).toHaveText('6')
    await expect(rows(page)).toHaveCount(0)
    await row.click()
    await expect(page.getByText(/No Pull requests view yet|Turn on views/)).toBeVisible()
  })
})
