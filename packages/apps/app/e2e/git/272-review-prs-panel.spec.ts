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
  createIsolatedGitRepo,
  openSettingsRoute,
  closeSettingsView
} from '../fixtures/electron'
import { designShot } from '../fixtures/design-shots'
import { createFakeGh } from '../fixtures/fake-gh'
import { enableViews } from '../fixtures/views'

// The Pull requests view panel (review inbox, phase 2): a "Reviews" view from Settings ›
// Views › New view; its two tabs (To review / Created) with their counts, sections and
// two-line rows; a picked PR in the full PR view (or a summary for a repo of no
// project); New task / Link / Unlink; hide until it changes; J/K/Enter; the board. The
// PRs come from the scripted gh's search fixture (the same one 270 reads).
//
// E2E_SHOT_DIR=<dir>: a screenshot of the board, for the design check.

const fakeGh = createFakeGh(newRuntimeDir('fake-gh-reviews-panel'))

const FIXTURE = path.join(
  import.meta.dirname,
  '../../../../domains/worktrees/src/server/__fixtures__/review-prs-search.json'
)
/** The fixture, "merged today" moved to now: #190 merged this morning, #189 days ago. */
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

const PR_3399 = 'https://github.com/acme/api/pull/3399'
const PR_192 = 'https://github.com/acme/widgets/pull/192'

interface Store {
  __slayzone_tabStore: {
    getState: () => {
      views: { id: string; name: string; preset: string; badge: string }[]
      activeViewId: string | null
      activeTabIndex: number
      tabs: { type: string; taskId?: string }[]
      openView: (id: string | null) => void
    }
  }
}
const store = (page: Page) =>
  page.evaluate(() => {
    const s = (window as unknown as Store).__slayzone_tabStore.getState()
    return {
      views: s.views,
      activeViewId: s.activeViewId,
      active: s.tabs[s.activeTabIndex]
    }
  })

function gitRepo(name: string, origin: string): string {
  const repo = createIsolatedGitRepo(name)
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n')
  execSync(
    `git add a.txt && git -c commit.gpgsign=false commit -m a && git remote add origin ${origin}`,
    { cwd: repo }
  )
  return repo
}

const panel = (page: Page) => page.getByTestId('view-prs-panel')
const rows = (page: Page) => panel(page).getByTestId('prs-row')
const row = (page: Page, n: number) =>
  panel(page).locator(`[data-testid="prs-row"][data-pr="${n}"]`)
const strip = (page: Page) => panel(page).getByTestId('prs-task-strip')
const taskOf = (page: Page, id: string) =>
  page.evaluate((taskId) => window.getTrpcVanillaClient().task.get.query({ id: taskId }), id)
const tasks = (page: Page) => seed(page).getTasks()
const count = (panelLoc: Locator, tab: string) => panelLoc.getByTestId(`prs-count-${tab}`)

test.describe('Pull requests view panel', () => {
  test.describe.configure({ mode: 'serial', timeout: 120_000 })
  let viewId = ''
  let shoutId = ''
  let spareId = ''

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    await enableViews(mainWindow)
    fakeGh.setReviewSearch(searchAnswer())
    const widgets = gitRepo('reviews-widgets', 'https://github.com/acme/widgets.git')
    const api = gitRepo('reviews-api', 'git@github.com:Acme/API.git')
    // #3399's head branch, there already: its task's worktree checks it out.
    execSync('git branch feat/x', { cwd: api })
    const s = seed(mainWindow)
    const w = await s.createProject({ name: 'Widgets', color: '#22c55e', path: widgets })
    const a = await s.createProject({ name: 'API', color: '#3b82f6', path: api })
    shoutId = (await s.createTask({ projectId: w.id, title: 'Shout names', status: 'in_progress' }))
      .id
    await s.updateTask({ id: shoutId, prUrl: PR_192 })
    spareId = (await s.createTask({ projectId: a.id, title: 'Invite tokens', status: 'todo' })).id
    // The sidebar's Views block (with counts) is a space's: spaces are off by default.
    await mainWindow.evaluate(() => {
      const tabStore = (
        window as unknown as {
          __slayzone_tabStore: {
            setState: (s: object) => void
            getState: () => { applySpace: (id: string) => void }
          }
        }
      ).__slayzone_tabStore
      tabStore.setState({ sidebarView: 'tree', spacesEnabled: true })
      tabStore.getState().applySpace('today')
    })
  })

  test('Settings › Views › New view › Reviews: a Pull requests view, its tabs and sections', async ({
    mainWindow: page
  }) => {
    await openSettingsRoute(page, 'views')
    await page.getByTestId('settings-new-view').click()
    await page.getByTestId('settings-new-view-reviews').click()
    await expect.poll(async () => (await store(page)).views.at(-1)?.name).toBe('Reviews')
    const made = (await store(page)).views.at(-1)!
    expect(made).toMatchObject({ preset: 'reviews', badge: 'prs' })
    viewId = made.id
    await closeSettingsView(page)
    await page.evaluate(
      (id) => (window as unknown as Store).__slayzone_tabStore.getState().openView(id),
      viewId
    )

    const p = panel(page)
    await expect(p).toBeVisible({ timeout: 20_000 })
    // To review: the three asked of me, one section, in the attention colour.
    await expect(count(p, 'review')).toHaveAttribute('data-count', '3', { timeout: 30_000 })
    await expect(count(p, 'created')).toHaveAttribute('data-count', '7')
    await expect(rows(page)).toHaveCount(3)
    await expect(p.getByTestId('prs-section-header')).toHaveText(/Needs your review\s*· 3/i)
    await expect(p.getByTestId('prs-section-header')).toHaveClass(/text-warning/)
    // Line 2: project + number (owner/repo for a repo of no project), status word, age.
    await expect(row(page, 3399).getByTestId('prs-row-ref')).toHaveText('API #3399')
    await expect(row(page, 53).getByTestId('prs-row-ref')).toHaveText('acme/deploy#53')
    await expect(row(page, 3398).getByTestId('prs-status-word')).toHaveText('team')
    await expect(row(page, 3399).getByTestId('prs-status-word')).toHaveText('review')
    await expect(p.getByTestId('prs-none')).toHaveText('3 pull requests')
    await expect(p.getByTestId('prs-synced')).toContainText('via')

    // Created: its sections in order; collapsing one hides its rows.
    await p.getByTestId('prs-tab-created').click()
    await expect(p.getByTestId('prs-section')).toHaveCount(5)
    const sections = await p
      .getByTestId('prs-section')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-section')))
    expect(sections).toEqual(['ret', 'ready', 'wait', 'drafts', 'merging'])
    await expect(row(page, 192).getByTestId('prs-status-word')).toHaveText('changes')
    await expect(row(page, 192).getByTestId('prs-task-status')).toBeVisible()
    await expect(row(page, 194).getByTestId('prs-status-word')).toHaveText('queue #2')
    await expect(row(page, 190).getByTestId('prs-status-word')).toHaveText('merged')
    await expect(row(page, 12).getByTestId('prs-row-ref')).toHaveText('me-dev/notes#12')
    const waiting = p.locator('[data-testid="prs-section"][data-section="wait"]')
    await waiting.getByTestId('prs-section-header').click()
    await expect(waiting.getByTestId('prs-row')).toHaveCount(0)
    await waiting.getByTestId('prs-section-header').click()
    await expect(waiting.getByTestId('prs-row')).toHaveCount(2)

    // The sidebar badge: needs + returned + approved.
    const badge = page
      .locator(`[data-testid="sidebar-view-row"][data-view-id="${viewId}"]`)
      .getByTestId('sidebar-view-badge')
    await expect(badge).toHaveAttribute('data-count', '5', { timeout: 20_000 })
  })

  test("a PR picked: its project's PR view; one of no project, a summary", async ({
    electronApp,
    mainWindow: page
  }) => {
    const p = panel(page)
    await p.getByTestId('prs-tab-review').click()
    await row(page, 3399).click()
    await expect(row(page, 3399)).toHaveAttribute('data-selected', 'true')
    await expect(p.getByTestId('prs-detail')).toHaveAttribute('data-pr', '3399')
    await expect(p.getByTestId('pr-view')).toBeVisible({ timeout: 20_000 })
    await expect(strip(page)).toContainText('No task')

    await row(page, 53).click()
    await expect(p.getByTestId('prs-other-detail')).toBeVisible()
    const other = p.getByTestId('prs-other-detail')
    await expect(other.getByTestId('pr-number')).toHaveText('#53')
    await expect(other).toContainText('acme/deploy')
    await expect(p.getByTestId('prs-other-reviewers')).toContainText('philip')
    await designShot(electronApp, page, 'reviews-other-pr')
    await expect(p.getByTestId('pr-view')).toHaveCount(0)
  })

  test('New task from a PR (linked, on its head branch); unlink and link by hand', async ({
    mainWindow: page
  }) => {
    const p = panel(page)
    await row(page, 3399).click()
    await strip(page).getByTestId('prs-new-task').click()
    await expect
      .poll(async () => (await tasks(page)).find((t) => t.pr_url === PR_3399)?.title ?? null, {
        timeout: 30_000
      })
      .toBe('Review #3399: Sign invite links with a per-invite token')
    const made = (await tasks(page)).find((t) => t.pr_url === PR_3399)!
    expect(made.description ?? '').toContain('Review PR acme/api#3399')
    // Its worktree checks out the PR's head branch.
    await expect.poll(async () => (await taskOf(page, made.id))?.has_worktree).toBeTruthy()
    await expect(strip(page).getByTestId('prs-linked-task')).toContainText('Review #3399', {
      timeout: 20_000
    })
    await expect(strip(page).getByTestId('prs-linked-by')).toHaveText('Linked by hand')
    await expect(row(page, 3399).getByTestId('prs-task-status')).toBeVisible()

    // #192 is linked to Shout names by hand: Unlink clears it, Link… sets it again.
    await p.getByTestId('prs-tab-created').click()
    await row(page, 192).click()
    await expect(strip(page).getByTestId('prs-linked-task')).toContainText('Shout names')
    await strip(page).getByTestId('prs-unlink-task').click()
    await expect.poll(async () => (await taskOf(page, shoutId))?.pr_url ?? null).toBeNull()
    await expect(strip(page)).toContainText('No task', { timeout: 20_000 })
    await strip(page).getByTestId('prs-link-task').click()
    const picker = page.getByTestId('prs-link-picker')
    await expect(picker.getByTestId('prs-link-pick')).toHaveCount(1)
    await picker.locator(`[data-task-id="${shoutId}"]`).click()
    await expect.poll(async () => (await taskOf(page, shoutId))?.pr_url).toBe(PR_192)
    await expect(strip(page).getByTestId('prs-linked-task')).toContainText('Shout names', {
      timeout: 20_000
    })
    // The other project's task was never offered.
    expect(spareId).toBeTruthy()
  })

  test('hide until it changes: the PR leaves the list and the counts', async ({
    mainWindow: page
  }) => {
    const p = panel(page)
    await p.getByTestId('prs-tab-review').click()
    await expect(count(p, 'review')).toHaveAttribute('data-count', '3')
    await row(page, 53).hover()
    await row(page, 53).locator('xpath=..').getByTestId('prs-row-hide').click()
    await expect(row(page, 53)).toHaveCount(0)
    await expect(count(p, 'review')).toHaveAttribute('data-count', '2')
    await expect(rows(page)).toHaveCount(2)
  })

  test('keys: J/K move, Enter opens the task, 2/1 switch tabs', async ({ mainWindow: page }) => {
    const p = panel(page)
    await row(page, 3398).click()
    await expect(row(page, 3398)).toHaveAttribute('data-selected', 'true')
    await page.keyboard.press('k')
    await expect(row(page, 3399)).toHaveAttribute('data-selected', 'true')
    await page.keyboard.press('j')
    await expect(row(page, 3398)).toHaveAttribute('data-selected', 'true')
    await page.keyboard.press('ArrowUp')
    await expect(row(page, 3399)).toHaveAttribute('data-selected', 'true')
    await page.keyboard.press('2')
    await expect(p.getByTestId('prs-keys')).toHaveAttribute('data-tab', 'created')
    await page.keyboard.press('1')
    await expect(p.getByTestId('prs-keys')).toHaveAttribute('data-tab', 'review')
    await row(page, 3399).click()
    const made = (await tasks(page)).find((t) => t.pr_url === PR_3399)!
    await page.keyboard.press('Enter')
    await expect
      .poll(async () => (await store(page)).active)
      .toMatchObject({ type: 'task', taskId: made.id })
  })

  test('board: one column per section of the tab, the PR in a drawer', async ({
    mainWindow: page,
    electronApp
  }) => {
    await page.evaluate(
      (id) => (window as unknown as Store).__slayzone_tabStore.getState().openView(id),
      viewId
    )
    const p = panel(page)
    await expect(p).toBeVisible({ timeout: 20_000 })
    await p.getByTestId('prs-display-board').click()
    await expect(p.getByTestId('prs-keys')).toHaveAttribute('data-display', 'board')
    await expect(p.getByTestId('prs-column')).toHaveCount(1)
    await p.getByTestId('prs-tab-created').click()
    await expect(p.getByTestId('prs-column')).toHaveCount(5)
    await designShot(electronApp, page, 'reviews-view-board')
    await p.locator('[data-testid="prs-card"][data-pr="193"]').click()
    const drawer = p.getByTestId('prs-drawer')
    await expect(drawer).toBeVisible()
    await expect(drawer.getByTestId('prs-detail')).toHaveAttribute('data-pr', '193')
    await expect(drawer.getByTestId('pr-view')).toBeVisible({ timeout: 20_000 })
    await designShot(electronApp, page, 'reviews-view-board-drawer')
    await drawer.getByTestId('prs-drawer-close').click()
    await expect(drawer).toHaveCount(0)
    // B back to the list (focus in the panel), the PR still picked.
    await p.locator('[data-testid="prs-card"][data-pr="193"]').click()
    await page.keyboard.press('b')
    await expect(p.getByTestId('prs-keys')).toHaveAttribute('data-display', 'list')
    await expect(row(page, 193)).toHaveAttribute('data-selected', 'true')
  })
})
