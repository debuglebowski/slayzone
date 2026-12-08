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
import { createFakeGh, FAKE_PR_COMMITS, FAKE_PR_URL } from '../fixtures/fake-gh'
import { layoutOf, openTaskWithLayout, panel } from '../fixtures/task-layout'

// "Since my last review" in the PR panel's Files tab: the viewer (maria) approved the
// PR at its first commit, then a second landed. The Files tab opens on just what
// changed since (base = the reviewed head, head = the current one), one click goes
// back to the whole PR, and the sidebar offers Re-approve with "1 new commit".

const fakeGh = createFakeGh(newRuntimeDir('fake-gh-since-review'))
fakeGh.update((st) => {
  st.viewer = 'maria'
  st.pr.latestReviews = {
    nodes: [
      {
        author: { login: 'maria' },
        state: 'APPROVED',
        commit: { oid: FAKE_PR_COMMITS.first },
        submittedAt: '2026-12-01T05:00:00Z'
      }
    ]
  }
})

const test = base.extend<object>({
  appExtraEnv: [
    async ({}, use) => {
      await use({ SLAYZONE_COMPUTER_BIN_OVERRIDE_DIR: fakeGh.binDir })
    },
    { scope: 'worker' }
  ]
})

const PR = 'git:pr000001'
const LAYOUT = layoutOf([{ id: 'c1', slots: [{ id: 's1', tabs: [PR] }] }], {
  [PR]: { gitTabs: ['pr'] }
})
const view = (page: Page) => panel(page, PR).getByTestId('pr-view')

test.describe('PR since my last review', () => {
  test.describe.configure({ mode: 'serial', timeout: 90_000 })
  let projectId = ''

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const repo = createIsolatedGitRepo('pr-since-review')
    fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n')
    execSync(
      'git add a.txt && git -c commit.gpgsign=false commit -m a && git remote add origin https://github.com/acme/widgets.git',
      { cwd: repo }
    )
    projectId = (
      await seed(mainWindow).createProject({ name: 'Since review', color: '#22c55e', path: repo })
    ).id
  })

  test('the Files tab opens on what changed since my last review', async ({ mainWindow: page }) => {
    await openTaskWithLayout(page, projectId, 'Since review task', LAYOUT, [PR], {
      update: { prUrl: FAKE_PR_URL }
    })
    const v = view(page)
    await expect(v).toBeVisible({ timeout: 20_000 })
    await v.getByRole('tab', { name: /Files/ }).click()

    const chip = v.getByTestId('pr-diff-since-review')
    await expect(chip).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 })
    await expect(chip).toContainText('1')
    await expect(v.getByTestId('pr-diff-since-review-note')).toContainText(
      FAKE_PR_COMMITS.first.slice(0, 7)
    )
    // Only the second commit's files: the test and the lockfile, not src/widget.ts.
    const files = v.getByTestId('pr-diff-file')
    await expect(files).toHaveCount(2, { timeout: 15_000 })
    await expect(files.filter({ hasText: 'src/widget.test.ts' })).toHaveCount(1)
    await expect(files.filter({ hasText: 'pnpm-lock.yaml' })).toHaveCount(1)
    // The compare asked was reviewed head ... current head.
    expect(
      fakeGh
        .calls()
        .some((argv) =>
          argv.some((a) =>
            a.includes(`/compare/${FAKE_PR_COMMITS.first}...${FAKE_PR_COMMITS.head}`)
          )
        )
    ).toBe(true)

    // One click back to the whole PR.
    await chip.click()
    await expect(chip).toHaveAttribute('aria-pressed', 'false')
    await expect(files).toHaveCount(3, { timeout: 15_000 })
  })

  test('the sidebar offers Re-approve, badged with the commits since', async ({
    mainWindow: page
  }) => {
    const v = view(page)
    await v.getByRole('tab', { name: /Conversation/ }).click()
    const side = v.getByTestId('pr-sidebar')
    await expect(side.getByTestId('pr-new-since-review')).toHaveText('1 new commit')
    await side.getByTestId('pr-approve').click()
    // Recorded on the head shown (not whatever the head is at submit): the badge goes.
    await expect
      .poll(() => {
        const reviews = fakeGh.pr().latestReviews as {
          nodes: { author: { login: string }; state: string; commit?: { oid: string } }[]
        }
        const mine = reviews.nodes.find((r) => r.author.login === 'maria')
        return mine && `${mine.state}@${mine.commit?.oid}`
      })
      .toBe(`APPROVED@${FAKE_PR_COMMITS.head}`)
    await expect(side.getByTestId('pr-new-since-review')).toBeHidden({ timeout: 10_000 })
  })
})
