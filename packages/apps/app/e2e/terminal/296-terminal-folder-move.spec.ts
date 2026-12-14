/**
 * A terminal agent's folder move: the task's worktree is linked (or unlinked) while
 * its agent works. The agent must NOT be killed mid-turn (it was: the task page's
 * update killed the main pty at once, taking the turn, background jobs and
 * sub-agents down). It keeps working in the old folder, the pane says it moves
 * after, and once the turn ends it restarts in the new folder. "Restart there
 * now" moves at once. A link made outside the page (CLI-style `task.update`)
 * moves it too.
 *
 * The claude-code mode runs a stand-in script (prints its folder, stays up); its
 * turn is driven through the real agent-hook route.
 */
import {
  test,
  expect,
  seed,
  resetApp,
  createIsolatedGitRepo,
  openTaskByTitle,
  taskPaths
} from '../fixtures/electron'
import { fakeTerminalAgent } from '../fixtures/chat'
import { getMainSessionId, readFullBuffer, waitForPtySession } from '../fixtures/terminal'
import { execSync } from 'child_process'
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'fs'
import path from 'path'
import type { Page } from '@playwright/test'

let gitDir: string
let worktreePath: string
let restoreAgent: (() => Promise<void>) | null = null

function git(cmd: string, cwd = gitDir) {
  return execSync(cmd.replace(/^git /, 'git -c commit.gpgsign=false '), {
    cwd,
    encoding: 'utf-8',
    stdio: 'pipe'
  })
}

async function hook(page: Page, taskId: string, hookEvent: 'UserPromptSubmit' | 'Stop') {
  const port = (await page.evaluate(() => window.__testInvoke('e2e:get-mcp-port', []))) as number
  const res = await fetch(`http://127.0.0.1:${port}/api/agent-hook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ agentId: 'claude-code', hookEvent, taskId })
  })
  expect(res.status).toBeLessThan(300)
}

/** The folder the agent's CURRENT process started in (the stand-in prints it). */
async function agentFolder(page: Page, sessionId: string): Promise<string | null> {
  const buf = await readFullBuffer(page, sessionId).catch(() => '')
  const all = [...buf.matchAll(/FAKE_AGENT_CWD=(\S+)/g)]
  return all.at(-1)?.[1] ?? null
}

const state = (page: Page, sessionId: string) =>
  page.evaluate(
    (id) => window.getTrpcVanillaClient().pty.getState.query({ sessionId: id }),
    sessionId
  )

test.describe('Terminal agent folder move (worktree linked under a running agent)', () => {
  let taskId: string
  let sessionId: string

  test.beforeAll(async ({ mainWindow, electronApp }) => {
    await resetApp(mainWindow)
    // No Start gate: the agent spawns when the task opens (the gate is 61's subject).
    await mainWindow.evaluate(() =>
      window
        .getTrpcVanillaClient()
        .settings.set.mutate({ key: 'terminal_agent_startup', value: 'instant' })
    )
    gitDir = createIsolatedGitRepo('terminal-folder-move')
    const worktrees = path.join(gitDir, 'worktrees')
    worktreePath = path.join(worktrees, 'move-branch')
    try {
      git(`git worktree remove --force "${worktreePath}"`)
    } catch {
      /* none yet */
    }
    rmSync(worktrees, { recursive: true, force: true })
    try {
      git('git worktree prune')
      git('git branch -D move-branch')
    } catch {
      /* none yet */
    }
    writeFileSync(path.join(gitDir, 'base.txt'), 'baseline\n')
    git('git add base.txt')
    try {
      git('git commit -m baseline')
    } catch {
      /* already committed */
    }
    mkdirSync(worktrees, { recursive: true })
    git(`git worktree add -b move-branch "${worktreePath}"`)

    // The stand-in agent: says where it runs, then stays up like the TUI.
    const bin = path.join(gitDir, '..', 'fake-agent-folder-move.sh')
    writeFileSync(bin, '#!/bin/sh\necho "FAKE_AGENT_CWD=$(pwd)"\nexec sleep 100000\n')
    chmodSync(bin, 0o755)
    restoreAgent = await fakeTerminalAgent(electronApp, bin)

    const s = seed(mainWindow)
    const p = await s.createProject({ name: 'Folder Move', color: '#f97316', path: gitDir })
    const t = await s.createTask({
      projectId: p.id,
      title: 'Folder move task',
      status: 'in_progress'
    })
    taskId = t.id
    sessionId = getMainSessionId(taskId)
    await mainWindow.evaluate((d) => window.getTrpcVanillaClient().task.update.mutate(d), {
      id: taskId,
      agentId: 'claude-code'
    })
    await s.refreshData()
  })

  test.afterAll(async () => {
    await restoreAgent?.()
    try {
      git(`git worktree remove --force "${worktreePath}"`)
      git('git worktree prune')
    } catch {
      /* ignore */
    }
  })

  test('linked in the Git panel mid-turn: keeps working, moves when the turn ends', async ({
    mainWindow
  }) => {
    test.setTimeout(90_000)
    await openTaskByTitle(mainWindow, 'Folder move task')
    await waitForPtySession(mainWindow, sessionId)
    await expect.poll(() => agentFolder(mainWindow, sessionId), { timeout: 20_000 }).toBe(gitDir)

    // Link the worktree through the task page's Git panel → General → Link existing.
    const gitPanel = mainWindow.locator('[data-testid="task-git-panel"]:visible').last()
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (await gitPanel.isVisible({ timeout: 500 }).catch(() => false)) break
      await mainWindow.keyboard.press('Escape').catch(() => {})
      await mainWindow
        .locator('#root')
        .click({ position: { x: 16, y: 16 } })
        .catch(() => {})
      await mainWindow.keyboard.press('Meta+g')
    }
    await expect(gitPanel).toBeVisible({ timeout: 5_000 })
    // A turn runs (after the panel opens: its Escape would interrupt the turn).
    await hook(mainWindow, taskId, 'UserPromptSubmit')
    await expect.poll(() => state(mainWindow, sessionId)).toBe('running')

    const general = gitPanel.getByRole('button', { name: /^General/ })
    if (await general.isVisible().catch(() => false)) await general.click()
    await gitPanel
      .getByRole('button', { name: /Branch to worktree/ })
      .locator('xpath=following-sibling::button[1]')
      .click()
    await mainWindow.getByRole('button', { name: 'Link existing worktree' }).click()
    await mainWindow
      .getByRole('dialog', { name: 'Link existing worktree' })
      .getByRole('button', { name: /move-branch/ })
      .click()

    // The turn is not killed: same process, same folder; the pane says it moves after.
    await expect
      .poll(async () => (await taskPaths(mainWindow, taskId)).worktreePath)
      .toBe(worktreePath)
    await mainWindow.waitForTimeout(1_500)
    expect(await state(mainWindow, sessionId)).toBe('running')
    expect(await agentFolder(mainWindow, sessionId)).toBe(gitDir)
    const banner = mainWindow.getByTestId('terminal-folder-move')
    await expect(banner).toBeVisible({ timeout: 10_000 })
    await expect(banner).toContainText('Worktree linked: move-branch')
    await expect(banner).toContainText('The agent finishes this reply in')

    // The turn ends: it restarts in the worktree.
    await hook(mainWindow, taskId, 'Stop')
    await expect
      .poll(() => agentFolder(mainWindow, sessionId), { timeout: 20_000 })
      .toBe(worktreePath)
    await expect(banner).toHaveCount(0)
  })

  test('unlinked outside the page mid-turn: Restart there now moves at once', async ({
    mainWindow
  }) => {
    test.setTimeout(60_000)
    await hook(mainWindow, taskId, 'UserPromptSubmit')
    await expect.poll(() => state(mainWindow, sessionId)).toBe('running')

    // What `slay tasks update` does: no task page involved.
    await mainWindow.evaluate((d) => window.getTrpcVanillaClient().task.update.mutate(d), {
      id: taskId,
      worktreePath: null,
      worktreeParentBranch: null
    })
    const banner = mainWindow.getByTestId('terminal-folder-move')
    await expect(banner).toBeVisible({ timeout: 10_000 })
    expect(await agentFolder(mainWindow, sessionId)).toBe(worktreePath)
    await expect(banner).toContainText('Folder changed')
    await expect(banner.getByRole('button', { name: 'Unlink' })).toHaveCount(0)

    await banner.getByRole('button', { name: /Restart there now/ }).click()
    await expect.poll(() => agentFolder(mainWindow, sessionId), { timeout: 20_000 }).toBe(gitDir)
    await expect(banner).toHaveCount(0)
  })

  test('linked outside the page mid-turn: Unlink keeps the agent where it runs', async ({
    mainWindow
  }) => {
    test.setTimeout(60_000)
    await hook(mainWindow, taskId, 'UserPromptSubmit')
    await expect.poll(() => state(mainWindow, sessionId)).toBe('running')

    await mainWindow.evaluate((d) => window.getTrpcVanillaClient().task.update.mutate(d), {
      id: taskId,
      worktreePath
    })
    const banner = mainWindow.getByTestId('terminal-folder-move')
    await expect(banner).toContainText('Worktree linked: move-branch', { timeout: 10_000 })

    await banner.getByRole('button', { name: 'Unlink' }).click()
    await expect(banner).toHaveCount(0, { timeout: 10_000 })
    await expect.poll(async () => (await taskPaths(mainWindow, taskId)).worktreePath).toBeNull()
    // No restart: the turn goes on in the folder it ran in.
    await mainWindow.waitForTimeout(1_500)
    expect(await agentFolder(mainWindow, sessionId)).toBe(gitDir)
    expect(await state(mainWindow, sessionId)).toBe('running')
  })
})
