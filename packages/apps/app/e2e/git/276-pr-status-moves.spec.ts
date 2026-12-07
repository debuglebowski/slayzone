import { execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import {
  test as base,
  expect,
  newRuntimeDir,
  resetApp,
  seed,
  showProjectBoard,
  createIsolatedGitRepo
} from '../fixtures/electron'
import { createFakeGh, FAKE_PR_URL } from '../fixtures/fake-gh'

// "Move a task with its pull request" (worktrees pr-status-sync.ts) against a
// scripted gh: the hub's PR watcher records the PR's phase on the task (the card
// shows ✅ approved / "PR closed"), and a PR EVENT — a phase that changed since the
// last look — moves the task per the mapping, logged "Moved by PR #192". A card
// moved by hand stays until the PR's next event. Each check is run at once through
// the e2e-only `/api/dev/pr-check` instead of waiting for the timed sweep.

const fakeGh = createFakeGh(newRuntimeDir('fake-gh-status'))

const test = base.extend<object>({
  appExtraEnv: [
    async ({}, use) => {
      await use({ SLAYZONE_COMPUTER_BIN_OVERRIDE_DIR: fakeGh.binDir })
    },
    { scope: 'worker' }
  ]
})

// Project 'PR moves' → sidebar letters 'PR'.
const ABBREV = 'PR'
const TITLE = 'PR moves task'

async function checkPrs(app: ElectronApplication): Promise<void> {
  await app.evaluate(async () => {
    await ((globalThis as Record<string, unknown>).__checkPrs as () => Promise<unknown>)()
  })
}

type Row = { id: string; status: string; pr_state?: string | null }
const taskRow = async (page: Page, id: string): Promise<Row | undefined> =>
  ((await seed(page).getTasks()) as Row[]).find((t) => t.id === id)

async function movedByPrEntries(app: ElectronApplication, taskId: string): Promise<string[]> {
  return app.evaluate(async ({}, id: string) => {
    const db = (globalThis as Record<string, unknown>).__db as {
      all: (sql: string, params?: unknown[]) => Promise<Array<{ summary: string }>>
    }
    const rows = await db.all(
      `SELECT summary FROM activity_events
        WHERE task_id = ? AND kind = 'task.status_changed' ORDER BY created_at`,
      [id]
    )
    return rows.map((r) => r.summary)
  }, taskId)
}

const card = (page: Page) =>
  page.locator('[data-task-id]').filter({ hasText: TITLE }).filter({ visible: true }).first()

test.describe('PR → status moves', () => {
  test.describe.configure({ mode: 'serial', timeout: 90_000 })
  let taskId = ''

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const repo = createIsolatedGitRepo('pr-status-moves')
    fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n')
    execSync(
      'git add a.txt && git -c commit.gpgsign=false commit -m a && git remote add origin https://github.com/acme/widgets.git',
      { cwd: repo }
    )
    const s = seed(mainWindow)
    const p = await s.createProject({ name: 'PR moves', color: '#22c55e', path: repo })
    // The e2e baseline switches PR moves off on the hub.
    await s.setSetting('pr_merge_marks_done', '1')
    const t = await s.createTask({ projectId: p.id, title: TITLE, status: 'todo' })
    taskId = t.id
    await s.updateTask({ id: taskId, prUrl: FAKE_PR_URL })
    await s.refreshData()
  })

  test('a PR opened before watching started is recorded, never moved in bulk', async ({
    mainWindow: page,
    electronApp
  }) => {
    await checkPrs(electronApp)
    await expect.poll(async () => (await taskRow(page, taskId))?.pr_state).toBe('ready')
    expect((await taskRow(page, taskId))?.status).toBe('todo')
  })

  test('changes requested moves the task to In Progress, logged as moved by the PR', async ({
    mainWindow: page,
    electronApp
  }) => {
    fakeGh.update((st) => {
      st.pr.reviewDecision = 'CHANGES_REQUESTED'
    })
    await checkPrs(electronApp)
    await expect.poll(async () => (await taskRow(page, taskId))?.status).toBe('in_progress')
    expect(await movedByPrEntries(electronApp, taskId)).toEqual([
      'Moved by PR #192: Todo → In Progress'
    ])
  })

  test('a card moved by hand stays until the PR changes again', async ({
    mainWindow: page,
    electronApp
  }) => {
    await seed(page).updateTask({ id: taskId, status: 'review' })
    await checkPrs(electronApp)
    // Same phase as last seen: nothing to act on.
    expect((await taskRow(page, taskId))?.status).toBe('review')
  })

  test('approved stays put and shows ✅ on the card', async ({ mainWindow: page, electronApp }) => {
    fakeGh.update((st) => {
      st.pr.reviewDecision = 'APPROVED'
    })
    await checkPrs(electronApp)
    await expect.poll(async () => (await taskRow(page, taskId))?.pr_state).toBe('approved')
    expect((await taskRow(page, taskId))?.status).toBe('review')
    await seed(page).refreshData()
    await showProjectBoard(page, ABBREV, TITLE)
    await expect(card(page).getByTestId('task-pr-state')).toHaveText('✅ Approved')
  })

  test('closed without merging stays put and flags the card', async ({
    mainWindow: page,
    electronApp
  }) => {
    fakeGh.update((st) => {
      st.pr.state = 'CLOSED'
    })
    await checkPrs(electronApp)
    await expect.poll(async () => (await taskRow(page, taskId))?.pr_state).toBe('closed')
    expect((await taskRow(page, taskId))?.status).toBe('review')
    await seed(page).refreshData()
    await showProjectBoard(page, ABBREV, TITLE)
    await expect(card(page).getByTestId('task-pr-state')).toHaveText('PR closed')
  })
})
