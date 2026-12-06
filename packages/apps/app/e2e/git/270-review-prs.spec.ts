import { execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {
  REVIEW_SECTIONS,
  sectionOf,
  type ReviewPrsResult,
  type ReviewSection
} from '@slayzone/worktrees/shared'
import {
  test as base,
  expect,
  newRuntimeDir,
  resetApp,
  seed,
  createIsolatedGitRepo
} from '../fixtures/electron'
import { createFakeGh } from '../fixtures/fake-gh'

// The review inbox's data (phase 1, no UI yet): `reviews.list` runs ONE account-level
// `gh api graphql` (three searches) on the default computer — here the scripted gh —
// and answers the PRs, which computer answered and when; cached 60 s, `force` asks
// anew. `reviews.projectRepos` maps a project to its origin's `owner/name`;
// `reviews.taskLinks` lists the tasks that may own a PR.

const fakeGh = createFakeGh(newRuntimeDir('fake-gh-reviews'))

// The parser's unit fixture (shaped like a recorded `gh api graphql` answer), with
// "merged today" moved to now: #190 merged this morning, #189 two days ago.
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

const searches = () =>
  fakeGh
    .calls()
    .filter(
      (argv) =>
        argv[0] === 'api' &&
        argv[1] === 'graphql' &&
        argv.some((a) => a.startsWith('query=query ReviewPrs'))
    )

test.describe('review inbox data', () => {
  test.describe.configure({ mode: 'serial', timeout: 90_000 })
  let projectId = ''
  let taskId = ''

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    fakeGh.setReviewSearch(searchAnswer())
    const repo = createIsolatedGitRepo('review-prs')
    fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n')
    execSync(
      'git add a.txt && git -c commit.gpgsign=false commit -m a && git remote add origin git@github.com:Acme/Widgets.git',
      { cwd: repo }
    )
    projectId = (
      await seed(mainWindow).createProject({ name: 'Widgets', color: '#22c55e', path: repo })
    ).id
    const task = await seed(mainWindow).createTask({
      projectId,
      title: 'Shout names',
      status: 'in_progress'
    })
    taskId = task.id
    await seed(mainWindow).updateTask({
      id: taskId,
      prUrl: 'https://github.com/acme/widgets/pull/192'
    })
  })

  test('reviews.list: my PRs across GitHub, sectioned, from the default computer', async ({
    mainWindow: page
  }) => {
    const before = searches().length
    const res = (await page.evaluate(() =>
      window.getTrpcVanillaClient().reviews.list.query()
    )) as ReviewPrsResult
    expect(res.viewer).toBe('me-dev')
    expect(res.computer.name).toBeTruthy()
    expect(Date.parse(res.syncedAt)).toBeGreaterThan(Date.now() - 60_000)

    const counts = Object.fromEntries(REVIEW_SECTIONS.map((s) => [s, 0])) as Record<
      ReviewSection,
      number
    >
    for (const pr of res.prs) {
      const section = sectionOf(pr)
      if (section) counts[section] += 1
    }
    expect(counts).toEqual({ needs: 3, ret: 1, ready: 1, wait: 2, drafts: 1, merging: 2 })
    const team = res.prs.find((p) => p.number === 3398)
    expect(team?.requestedOfMe).toBe('team')
    expect(team?.checks.failing).toEqual(['🧪 Integration Tests', 'ci/legacy'])

    // One gh call, with the three searches; account-level (`gh api`).
    const calls = searches().slice(before)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toEqual(
      expect.arrayContaining([
        'needs=is:pr is:open review-requested:@me archived:false',
        'mine=is:pr is:open author:@me archived:false'
      ])
    )
    expect(calls[0].find((a) => a.startsWith('merged='))).toMatch(
      /^merged=is:pr author:@me is:merged merged:>=\d{4}-\d{2}-\d{2}$/
    )
  })

  test('cached for 60 s; force asks GitHub anew', async ({ mainWindow: page }) => {
    const before = searches().length
    const first = (await page.evaluate(() =>
      window.getTrpcVanillaClient().reviews.list.query()
    )) as ReviewPrsResult
    expect(searches().length).toBe(before)
    const forced = (await page.evaluate(() =>
      window.getTrpcVanillaClient().reviews.list.query({ force: true })
    )) as ReviewPrsResult
    expect(searches().length).toBe(before + 1)
    expect(Date.parse(forced.syncedAt)).toBeGreaterThanOrEqual(Date.parse(first.syncedAt))
    // "Only requests to me" is its own search (and cache entry).
    await page.evaluate(() =>
      window.getTrpcVanillaClient().reviews.list.query({ onlyDirect: true })
    )
    expect(searches().at(-1)).toContain(
      'needs=is:pr is:open user-review-requested:@me archived:false'
    )
  })

  test('repo → project and the tasks that may own a PR', async ({ mainWindow: page }) => {
    const repos = await page.evaluate(() =>
      window.getTrpcVanillaClient().reviews.projectRepos.query()
    )
    expect(repos).toContainEqual({ projectId, repo: 'acme/widgets' })
    const links = await page.evaluate(() => window.getTrpcVanillaClient().reviews.taskLinks.query())
    expect(links).toContainEqual(
      expect.objectContaining({
        taskId,
        projectId,
        title: 'Shout names',
        prUrl: 'https://github.com/acme/widgets/pull/192'
      })
    )
  })
})
