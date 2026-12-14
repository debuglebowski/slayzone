/**
 * The task's worktree is linked while its chat agent runs a background command:
 * the open panel follows the new folder, but the agent is not killed — it moves
 * once its work ends. The composer's card says the worktree is linked and what
 * the agent waits for; "Restart there now" moves at once (stopping that work), and
 * the chat says it moved; Unlink undoes the link and restarts nothing.
 */
import fs from 'node:fs'
import path from 'node:path'
import { resetApp, taskPaths } from '../fixtures/electron'
import { echoTurn, ev, expect, step, taskStep, test, type ChatHarness } from '../fixtures/chat'

/** A chat whose agent runs a background command, then its worktree linked: the card waits. */
async function linkWorktreeUnderBackgroundJob(chat: ChatHarness, title: string, id: string) {
  const t = await chat.openTask({
    title,
    scenario: {
      processes: [
        {
          turns: [
            [
              step.emit(
                ev.init(),
                ev.toolUse({
                  id: `toolu_${id}`,
                  name: 'Bash',
                  input: { command: 'serve', description: 'Serve', run_in_background: true }
                })
              ),
              taskStep({
                taskId: `t${id}`,
                toolUseId: `toolu_${id}`,
                description: 'Serve',
                background: true,
                output: [{ atMs: 200, text: 'tick\n' }],
                endAtMs: 120_000
              }),
              step.emit(ev.text('serving'), ev.result({ text: 'serving' }))
            ]
          ]
        },
        { defaultTurn: echoTurn() }
      ]
    }
  })
  await t.send('serve it')
  await expect(t.panel.getByText('serving')).toBeVisible({ timeout: 5_000 })
  const banner = t.page.getByTestId('background-jobs-banner')
  await expect(banner).toBeVisible({ timeout: 5_000 })

  const worktree = path.join(t.cwd, '.worktrees', 'move-here')
  fs.mkdirSync(worktree, { recursive: true })
  await t.page.evaluate(
    ({ id, worktreePath }) =>
      window.getTrpcVanillaClient().task.update.mutate({ id, worktreePath }),
    { id: t.taskId, worktreePath: worktree }
  )

  // The panel follows the folder; the agent keeps running its command.
  const bar = t.page.getByTestId('composer-folder-move')
  await expect(bar).toContainText('Worktree linked: move-here', { timeout: 10_000 })
  await expect(bar).toContainText('The agent finishes its 1 background job in')
  await expect(banner).toBeVisible()
  expect(t.epoch.runs()).toHaveLength(1)
  return { t, bar, banner, worktree }
}

test.describe('Chat folder move', () => {
  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
  })

  test('linking a worktree waits for a background command; Restart there now moves', async ({
    chat
  }) => {
    const { t, bar, worktree } = await linkWorktreeUnderBackgroundJob(
      chat,
      'Chat folder move',
      '216'
    )
    await bar.getByRole('button', { name: /Restart there now/ }).click()
    const moved = await t.run(1)
    expect(fs.realpathSync(moved.cwd)).toBe(fs.realpathSync(worktree))
    await expect(bar).toBeHidden({ timeout: 5_000 })
    await expect(
      t.panel.getByText(/Agent moved to .*move-here — stopped 1 background job/)
    ).toBeVisible({
      timeout: 5_000
    })

    // The conversation goes on, in the new folder.
    await t.send('still there?')
    await expect(t.panel.getByText('echo: still there?')).toBeVisible({ timeout: 5_000 })
    expect(t.epoch.runs()).toHaveLength(2)
  })

  test('Unlink undoes the link: no restart, the agent keeps its folder', async ({ chat }) => {
    const { t, bar, banner } = await linkWorktreeUnderBackgroundJob(
      chat,
      'Chat folder move unlink',
      '216u'
    )
    await bar.getByRole('button', { name: 'Unlink' }).click()
    await expect(bar).toBeHidden({ timeout: 10_000 })
    await expect.poll(async () => (await taskPaths(t.page, t.taskId)).worktreePath).toBeNull()
    // Same process, still running its command, in the folder it ran in.
    await expect(banner).toBeVisible()
    expect(t.epoch.runs()).toHaveLength(1)
  })
})
