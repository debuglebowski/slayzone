/**
 * SuperSlay moves on from a task answered somewhere else: the task shown waits on you,
 * and a message reaches its agent from outside SuperSlay's page (here the CLI; as
 * well another window, its tab, the phone). Its claude agent runs a real turn, so the
 * task is dealt with — slain, and SuperSlay moves on — not held as a resume would be.
 * Against the scripted fake CLI.
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { cliEnv, cliRoot, enableSuperSlayLab, resetApp } from '../fixtures/electron'
import { echoTurn, expect, reply, step, test } from '../fixtures/chat'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SLAY_JS = path.resolve(__dirname, '..', '..', '..', 'cli', 'dist', 'slay.js')

test.describe('SuperSlay, answered elsewhere', () => {
  let env: Record<string, string>
  const slay = (...args: string[]) =>
    spawnSync('node', [SLAY_JS, ...args], { env, encoding: 'utf8' })

  test.beforeAll(async ({ mainWindow, electronApp }) => {
    if (!fs.existsSync(SLAY_JS)) {
      throw new Error(`CLI not built. Run: pnpm --filter @slayzone/cli build\nExpected: ${SLAY_JS}`)
    }
    // SuperSlay is a labs feature; the flag is this device's, so set it before the reset.
    await enableSuperSlayLab(mainWindow)
    await resetApp(mainWindow)
    env = cliEnv(await cliRoot(electronApp))
    delete env.SLAYZONE_PROJECT_ID
    delete env.SLAYZONE_TASK_ID
  })

  test('a message sent from elsewhere slays the task shown and moves on', async ({
    chat
  }, testInfo) => {
    // Holds the second turn: its agent at work, the task waits on no one.
    const release = testInfo.outputPath('release-turn')
    const t = await chat.openTask({
      title: 'Slay elsewhere',
      scenario: {
        processes: [
          {
            turns: [echoTurn(), [step.waitForFile(release), ...reply('Second.')]],
            defaultTurn: echoTurn()
          }
        ]
      }
    })
    // A finished turn: the task waits on you.
    await t.send('first')
    await expect(t.panel.getByText('echo: first')).toBeVisible()

    const superslay = t.page.getByTestId('superslay')
    const shown = t.page.getByTestId('superslay-task')
    await t.page.keyboard.press('ControlOrMeta+Shift+S')
    await expect(superslay).toBeVisible()
    await expect(shown).toHaveAttribute('data-task-id', t.taskId)
    await expect(t.page.getByTestId('superslay-slain-value')).toHaveText('0')

    // Answered outside SuperSlay's page: slain, and none left to show.
    expect(slay('chat', 'send', 'go on', '--task', t.taskId).status).toBe(0)
    await expect(t.page.getByTestId('superslay-slain-value')).toHaveText('1')
    await expect(t.page.getByTestId('superslay-all-slain')).toBeVisible()
    await expect(t.page.getByTestId('superslay-waiting-value')).toHaveText('0')

    // The turn ends: the task waits on you again, and SuperSlay shows it.
    fs.writeFileSync(release, '')
    await expect(shown).toHaveAttribute('data-task-id', t.taskId)
    await expect(shown.getByText('Second.')).toBeVisible()
  })
})
