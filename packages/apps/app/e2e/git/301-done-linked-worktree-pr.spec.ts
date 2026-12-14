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
  createIsolatedGitRepo,
  openTaskById,
  taskWithPaths
} from '../fixtures/electron'
import { createFakeGh, FAKE_PR_URL } from '../fixtures/fake-gh'

// Done with what is linked (task complete-links.ts): the Complete dialog lists the
// task's worktree (a clean one ticked for removal) and its open PR (kept by default);
// Close PR closes it through gh before the status is written, and the worktree is
// removed once the done status stopped the task's agents.

const fakeGh = createFakeGh(newRuntimeDir('fake-gh-done-linked'))

const test = base.extend<object>({
  appExtraEnv: [
    async ({}, use) => {
      await use({ SLAYZONE_COMPUTER_BIN_OVERRIDE_DIR: fakeGh.binDir })
    },
    { scope: 'worker' }
  ]
})

const status = async (page: Page, id: string) => (await taskWithPaths(page, id))?.status

test.describe('Done: linked worktree and PR', () => {
  test.describe.configure({ mode: 'serial', timeout: 90_000 })
  let taskId = ''
  let wtPath = ''

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const repo = createIsolatedGitRepo('done-linked')
    fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n')
    execSync(
      'git add a.txt && git -c commit.gpgsign=false commit -m a && git remote add origin https://github.com/acme/widgets.git',
      { cwd: repo }
    )
    const s = seed(mainWindow)
    const p = await s.createProject({ name: 'Done linked', color: '#22c55e', path: repo })
    await s.setSetting('complete_task_worktree', 'ask')
    await s.setSetting('complete_task_pr', 'ask')
    const t = await s.createTask({ projectId: p.id, title: 'Linked done task', status: 'todo' })
    taskId = t.id
    await s.updateTask({ id: taskId, prUrl: FAKE_PR_URL })
    wtPath = path.join(path.dirname(repo), 'done-linked-wt')
    fs.rmSync(wtPath, { recursive: true, force: true })
    await mainWindow.evaluate(
      async ({ repoPath, targetPath, id }) => {
        const c = window.getTrpcVanillaClient()
        await c.worktrees.createWorktree.mutate({
          repoPath,
          targetPath,
          branch: 'done-linked-wt',
          target: { taskId: id }
        })
        await c.task.update.mutate({ id, worktreePath: targetPath, worktreeParentBranch: 'main' })
      },
      { repoPath: repo, targetPath: wtPath, id: taskId }
    )
    await s.refreshData()
  })

  test('a dirty worktree: unticked, says what is lost; cancel keeps everything', async ({
    mainWindow
  }) => {
    fs.writeFileSync(path.join(wtPath, 'wip.txt'), 'wip\n')
    await openTaskById(mainWindow, taskId)
    await mainWindow.keyboard.press('Meta+Shift+d')
    const dialog = mainWindow.getByTestId('complete-task-dialog')
    await expect(dialog.getByTestId(`complete-worktree-loss-${taskId}`)).toContainText(
      '1 uncommitted',
      { timeout: 10_000 }
    )
    await expect(
      dialog.getByTestId(`complete-worktree-${taskId}`).getByRole('checkbox')
    ).toHaveAttribute('data-state', 'unchecked')
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(dialog).toBeHidden()
    expect(await status(mainWindow, taskId)).toBe('todo')
    fs.rmSync(path.join(wtPath, 'wip.txt'))
  })

  test('clean worktree removed, PR closed, task done', async ({ mainWindow }) => {
    await openTaskById(mainWindow, taskId)
    await mainWindow.keyboard.press('Meta+Shift+d')
    const dialog = mainWindow.getByTestId('complete-task-dialog')
    await expect(dialog.getByTestId(`complete-pr-${taskId}`)).toContainText('#192', {
      timeout: 10_000
    })
    await expect(
      dialog.getByTestId(`complete-worktree-${taskId}`).getByRole('checkbox')
    ).toHaveAttribute('data-state', 'checked')
    await dialog.getByTestId(`complete-pr-choice-${taskId}-close`).click()
    await dialog.getByTestId('complete-task-main').click()

    await expect.poll(() => status(mainWindow, taskId), { timeout: 10_000 }).toBe('done')
    expect(fakeGh.calls()).toContainEqual(['pr', 'close', FAKE_PR_URL])
    expect(fakeGh.pr().state).toBe('CLOSED')
    await expect.poll(() => fs.existsSync(wtPath), { timeout: 20_000 }).toBe(false)
    await expect
      .poll(async () => (await taskWithPaths(mainWindow, taskId))?.worktree_path ?? null)
      .toBeNull()
  })
})
