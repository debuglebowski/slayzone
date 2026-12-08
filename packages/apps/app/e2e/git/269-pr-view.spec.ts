import { execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import {
  test as base,
  expect,
  newRuntimeDir,
  resetApp,
  seed,
  createIsolatedGitRepo
} from '../fixtures/electron'
import { createFakeGh, FAKE_PR_URL } from '../fixtures/fake-gh'
import { layoutOf, openTaskWithLayout, panel } from '../fixtures/task-layout'

// The PR panel against a scripted gh: header + tabs, Conversation (the opening
// card with the description, activity cards with a line thread, details
// sidebar), resolving a thread, the Files tab (minimized lockfile, viewed, one-commit selection), and the
// narrow layout's collapsible Details.

const fakeGh = createFakeGh(newRuntimeDir('fake-gh'))

const test = base.extend<object>({
  appExtraEnv: [
    async ({}, use) => {
      await use({ SLAYZONE_COMPUTER_BIN_OVERRIDE_DIR: fakeGh.binDir })
    },
    { scope: 'worker' }
  ]
})

const PR = 'git:pr000001'
const WIDE = layoutOf([{ id: 'c1', slots: [{ id: 's1', tabs: [PR] }] }], {
  [PR]: { gitTabs: ['pr'] }
})
const NARROW = layoutOf(
  [
    { id: 'c1', slots: [{ id: 's1', tabs: [PR] }] },
    { id: 'c2', slots: [{ id: 's2', tabs: ['git:x0000002'] }] },
    { id: 'c3', slots: [{ id: 's3', tabs: ['git:x0000003'] }] }
  ],
  {
    [PR]: { gitTabs: ['pr'] },
    'git:x0000002': { gitTabs: ['general'] },
    'git:x0000003': { gitTabs: ['general'] }
  }
)

const view = (page: Page) => panel(page, PR).getByTestId('pr-view')
const shotDir = process.env.E2E_SHOT_DIR

async function shot(page: Page, name: string) {
  if (!shotDir) return
  fs.mkdirSync(shotDir, { recursive: true })
  await view(page).screenshot({ path: path.join(shotDir, `${name}.png`), animations: 'disabled' })
}

test.describe('PR view', () => {
  test.describe.configure({ mode: 'serial', timeout: 90_000 })
  let projectId = ''
  let narrowTaskId = ''

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const repo = createIsolatedGitRepo('pr-view')
    fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n')
    execSync(
      'git add a.txt && git -c commit.gpgsign=false commit -m a && git remote add origin https://github.com/acme/widgets.git',
      { cwd: repo }
    )
    const p = await seed(mainWindow).createProject({
      name: 'PR view',
      color: '#22c55e',
      path: repo
    })
    projectId = p.id
  })

  test('overview: header, details, activity; resolve a thread', async ({ mainWindow: page }) => {
    await openTaskWithLayout(page, projectId, 'PR view wide', WIDE, [PR], {
      update: { prUrl: FAKE_PR_URL }
    })
    const v = view(page)
    await expect(v).toBeVisible({ timeout: 20_000 })
    await expect(v.getByRole('heading', { name: /feat: shout widget names/ })).toBeVisible()
    await expect(v.getByTestId('pr-number')).toContainText('#192')
    await expect(v.getByRole('tab', { name: /Conversation/ })).toContainText('1')

    const side = v.getByTestId('pr-sidebar')
    await expect(side).toContainText('Checks failing')
    await expect(side).toContainText('unit') // failing → the list opens itself
    await expect(side).toContainText('2 commits behind main')
    await expect(side.getByRole('button', { name: 'Update' })).toBeVisible()
    await expect(side).toContainText('philip')
    await expect(side).toContainText('requested')

    await expect(v).toContainText('They were hard to read.')
    await expect(v).toContainText('opened this pull request')
    await expect(v).toContainText('added 2 commits')
    await expect(v).toContainText('Looks close. One question inline.')
    const thread = v.getByTestId('pr-thread')
    await expect(thread).toContainText('src/widget.ts:3')
    await expect(thread).toContainText('Should this trim at all?')
    await shot(page, 'overview-wide')

    await thread.getByRole('button', { name: 'Resolve' }).click()
    await expect(v.getByRole('button', { name: /Resolved/ })).toBeVisible({ timeout: 10_000 })
    await expect
      .poll(
        () =>
          (fakeGh.pr().reviewThreads as { nodes: { isResolved: boolean }[] }).nodes[0].isResolved
      )
      .toBe(true)
    await expect(v.getByRole('tab', { name: /Conversation/ })).not.toContainText('1')

    // The opening card holds the description; folded it shows only its header.
    const opened = v.getByTestId('pr-card-opened')
    await opened.getByRole('button', { name: 'Collapse', exact: true }).click()
    await expect(v).not.toContainText('They were hard to read.')
    await opened.getByRole('button', { name: 'Expand', exact: true }).click()
    await expect(v).toContainText('They were hard to read.')

    // Collapse all folds every card to its header; Expand all opens all,
    // the resolved thread too. One card folds on its own chevron.
    await v.getByRole('button', { name: 'Collapse all' }).click()
    await expect(v.getByText('Looks close. One question inline.')).toBeHidden()
    await v.getByRole('button', { name: 'Expand all' }).click()
    await expect(v.getByText('Looks close. One question inline.')).toBeVisible()
    await expect(thread).toContainText('Should this trim at all?')
    await thread.getByRole('button', { name: 'Collapse', exact: true }).click()
    await expect(v.getByText('Should this trim at all?')).toBeHidden()
    await expect(v.getByText('Looks close. One question inline.')).toBeVisible()

    // Re-request a review from someone who already reviewed.
    const reRequest = side.getByRole('button', { name: 'Re-request review from maria' })
    await expect(side).toContainText('approved')
    await reRequest.click()
    await expect
      .poll(() =>
        (
          fakeGh.pr().reviewRequests as { nodes: { requestedReviewer: { login?: string } }[] }
        ).nodes.map((n) => n.requestedReviewer.login)
      )
      .toContain('maria')
    await expect(reRequest).toBeHidden({ timeout: 10_000 })
    await shot(page, 'overview-folds-rerequest')
  })

  test('diff: stacked files, viewed, one commit', async ({ mainWindow: page }) => {
    const v = view(page)
    await v.getByRole('tab', { name: /Files/ }).click()
    const files = v.getByTestId('pr-diff-file')
    await expect(files).toHaveCount(3, { timeout: 15_000 })
    // The lockfile is generated: minimized. The source file is open with its thread.
    const lock = files.filter({ hasText: 'pnpm-lock.yaml' })
    await expect(lock.getByRole('button', { expanded: false })).toBeVisible()
    const widget = files.filter({ hasText: 'src/widget.ts' }).filter({ hasNotText: 'test' })
    await expect(widget).toContainText('trimmed.toUpperCase()')
    await expect(widget).toContainText('Resolved')
    await shot(page, 'diff-wide')

    const testFile = files.filter({ hasText: 'src/widget.test.ts' })
    await testFile.getByRole('button', { name: 'Viewed' }).click()
    await expect(testFile.getByRole('button', { expanded: false })).toBeVisible()
    await expect
      .poll(
        () =>
          (
            fakeGh.pr().files as { nodes: { path: string; viewerViewedState: string }[] }
          ).nodes.find((f) => f.path === 'src/widget.test.ts')?.viewerViewedState
      )
      .toBe('VIEWED')
    await expect(v).toContainText('1/3 viewed')

    await v.getByRole('button', { name: 'All commits' }).click()
    await page.getByRole('button', { name: /feat: trim widget names/ }).click()
    await page.keyboard.press('Escape')
    await expect(files).toHaveCount(1, { timeout: 10_000 })
    await expect(files).toContainText('src/widget.ts')
    await expect(v.getByRole('button', { name: '1 of 2 commits' })).toBeVisible()
  })

  test('commits tab opens a commit in the diff', async ({ mainWindow: page }) => {
    const v = view(page)
    await v.getByRole('tab', { name: /Commits/ }).click()
    await v.getByRole('button', { name: /test: widget cases/ }).click()
    await expect(v.getByRole('tab', { name: /Files/ })).toHaveAttribute('aria-selected', 'true')
    await expect(v.getByTestId('pr-diff-file')).toHaveCount(2, { timeout: 10_000 })
  })

  test('narrow: details above the content, collapsible', async ({ mainWindow: page }) => {
    narrowTaskId = await openTaskWithLayout(page, projectId, 'PR view narrow', NARROW, [PR], {
      update: { prUrl: FAKE_PR_URL }
    })
    const v = view(page)
    await expect(v).toBeVisible({ timeout: 20_000 })
    const side = v.getByTestId('pr-sidebar')
    const details = side.getByRole('button', { name: 'Details' })
    await expect(details).toBeVisible()
    await expect(side).toContainText('Checks failing')
    await shot(page, 'overview-narrow')
    await details.click()
    await expect(details).toHaveAttribute('aria-expanded', 'false')
    // Hidden by CSS: the same nodes are the always-open wide sidebar.
    await expect(side.getByText('Checks failing')).toBeHidden()
    await shot(page, 'overview-narrow-collapsed')
    await details.click()
    await expect(side.getByText('Checks failing')).toBeVisible()
  })

  test('line comments wait in one pending review and go out with it', async ({
    mainWindow: page
  }) => {
    const v = view(page)
    await v.getByRole('tab', { name: /Files/ }).click()
    const files = v.getByTestId('pr-diff-file')
    await expect(files).toHaveCount(3, { timeout: 15_000 })
    const widget = files.filter({ hasText: 'src/widget.ts' }).filter({ hasNotText: 'test' })
    /** Open the line composer on the diff row showing `text`. */
    const commentOn = async (text: string) => {
      const row = widget
        .locator('div', { has: page.getByText(text, { exact: true }) })
        .filter({ has: page.getByRole('button', { name: 'Comment on this line' }) })
        .last()
      await row.hover()
      await row.getByRole('button', { name: 'Comment on this line' }).click()
      return widget.getByPlaceholder('Comment on this line…')
    }

    // The first comment starts a review (REST: POST pulls/N/reviews, no event)…
    await (await commentOn('const trimmed = name.trim()')).fill('Why trim here?')
    await widget.getByTestId('pr-line-comment-draft').click()
    await expect(widget.getByTestId('pr-comment-pending')).toHaveCount(1, { timeout: 10_000 })
    await expect(v.getByTestId('pr-review-pending-count')).toHaveText('1')

    // …later ones join it: no "single comment" while a review is open.
    await commentOn('export const VERSION = 1')
    await expect(widget.getByTestId('pr-line-comment-single')).toHaveCount(0)
    await expect(widget.getByTestId('pr-line-comment-draft')).toHaveText('Add review comment')
    await widget.getByPlaceholder('Comment on this line…').fill('Bump this?')
    await widget.getByTestId('pr-line-comment-draft').click()
    await expect(v.getByTestId('pr-review-pending-count')).toHaveText('2', { timeout: 10_000 })
    expect(
      (fakeGh.pr().pendingReview as { nodes: { comments: { totalCount: number } }[] }).nodes[0]
        .comments.totalCount
    ).toBe(2)
    await shot(page, 'diff-pending-review')

    // Finishing the review sends the drafts with it; a comment review needs no summary then.
    await v.getByTestId('pr-review-finish').click()
    await expect(page.getByTestId('pr-review-pending')).toContainText('2 pending comments')
    await page.getByRole('button', { name: 'Submit', exact: true }).click()
    await expect
      .poll(() => (fakeGh.pr().pendingReview as { nodes: unknown[] }).nodes.length)
      .toBe(0)
    await expect(widget.getByTestId('pr-comment-pending')).toHaveCount(0, { timeout: 10_000 })
    await expect(widget).toContainText('Why trim here?')
    await expect(v.getByTestId('pr-review-pending-count')).toHaveCount(0)
  })

  test('merging with "mark done when its PR merges" on moves the task to done', async ({
    mainWindow: page,
    electronApp
  }) => {
    // The e2e baseline has it off on the hub; this project watches from before the
    // merge (the watcher otherwise records that on its first sweep, a minute in).
    await seed(page).setSetting('pr_merge_marks_done', '1')
    await electronApp.evaluate(async ({}, pid: string) => {
      const db = (globalThis as Record<string, unknown>).__db as {
        run: (sql: string, params?: unknown[]) => Promise<unknown>
      }
      await db.run(
        'INSERT OR REPLACE INTO project_pr_merge_watch (project_id, since) VALUES (?, ?)',
        [pid, '2026-01-01T00:00:00.000Z']
      )
    }, projectId)
    const status = async () =>
      (await seed(page).getTasks()).find((t: { id: string }) => t.id === narrowTaskId)?.status

    expect(await status()).not.toBe('done')
    await view(page).getByRole('button', { name: 'Merge options' }).click()
    await page.getByRole('menuitem', { name: 'Squash and merge' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Merge' }).click()
    await expect.poll(() => fakeGh.pr().state).toBe('MERGED')
    // An in-app merge checks its task at once.
    await expect.poll(status, { timeout: 15_000 }).toBe('done')
  })
})
