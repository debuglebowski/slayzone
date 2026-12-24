/**
 * Claude Code chat: the CLI failing under a turn — a crash, a truly stalled turn,
 * and a long silent tool the watchdog must not mistake for one (audit #4) —
 * against the scripted fake CLI.
 */
import { resetApp } from '../fixtures/electron'
import { expandActivities, openActivityTool } from '../fixtures/chat-activity'
import { echoTurn, ev, expect, step, test } from '../fixtures/chat'

/** Short enough to see the watchdog act; production keeps 20 s / 300 s / 2 s. */
// Only the silence it judges is short. How long a stopped or probed agent has to react
// is not: on a busy machine a healthy one can take over half a second.
const FAST_WATCHDOG = {
  startingBoundMs: 20_000,
  runningStallMs: 1_500,
  killGraceMs: 5_000,
  probeTimeoutMs: 2_000
}

test.describe('Chat failures', () => {
  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
  })

  test('a CLI crash mid-turn ends the session visibly and shows why', async ({ chat }) => {
    const t = await chat.openTask({
      title: 'Chat crash',
      scenario: {
        processes: [
          {
            turns: [
              [
                step.emit(ev.init(), ev.text('about to crash')),
                step.stderr('panic: fake-claude crashed on purpose\n'),
                step.exit(1)
              ]
            ]
          }
        ]
      }
    })
    await t.send('do the thing')
    await expandActivities(t.panel)
    await expect(t.panel.getByText('about to crash')).toBeVisible()
    await t.run(0, (r) => r.exit()?.code === 1)

    await expect(
      t.panel.getByRole('button', { name: /Session ended, click to restart/ })
    ).toBeVisible()
    await expect(t.composer).toBeDisabled()
    await t.panel.getByRole('button', { name: 'Agent diagnostics' }).click()
    await expect(t.panel.getByText('panic: fake-claude crashed on purpose')).toBeVisible()
  })

  test('the watchdog ends a turn that has truly stalled, then restarts the agent', async ({
    chat
  }) => {
    await chat.setWatchdogTimings(FAST_WATCHDOG)
    const t = await chat.openTask({
      title: 'Chat stall',
      scenario: {
        processes: [
          {
            // Truly hung: no output, and no answer to the watchdog's liveness probe.
            controlResponses: { mcp_status: 'ignore' },
            turns: [[step.emit(ev.init(), ev.text('then silence')), step.hang()]]
          },
          // The restart: resumes the conversation and waits for the user.
          { turns: [] }
        ]
      }
    })
    await t.send('go quiet')
    await expect(t.panel.getByText('then silence')).toBeVisible()
    // No tool is open, nothing arrives: after the stall bound the agent is stopped…
    await t.run(0, (r) => r.signals().includes('SIGTERM'), 10_000)
    await expect(t.stopButton).toBeHidden({ timeout: 10_000 })
    // …and started again on its own, resuming the same conversation.
    const restarted = await t.run(1, undefined, 10_000)
    expect(restarted.resumed).toBe(true)
    await expect(t.panel.getByText(/stopped responding, so it was restarted/)).toBeVisible()
    await expect(t.composer).toBeEnabled()
  })

  test('a long, silent tool is not killed by the watchdog', async ({ chat }) => {
    await chat.setWatchdogTimings(FAST_WATCHDOG)
    const BUILD = { command: 'npm test', description: 'Run the test suite', timeout: 600_000 }
    const t = await chat.openTask({
      title: 'Chat long tool',
      scenario: {
        processes: [
          {
            turns: [
              [
                step.emit(ev.init(), ev.toolUse({ id: 'toolu_long', name: 'Bash', input: BUILD })),
                // A real Bash call is silent until it finishes (no progress events).
                step.sleep(5_000),
                step.emit(
                  ev.toolResult({ toolUseId: 'toolu_long', content: 'all tests passed' }),
                  ev.text('The suite passed.'),
                  ev.result({ text: 'The suite passed.' })
                )
              ]
            ]
          }
        ]
      }
    })
    await t.send('run the tests')
    // Preconditions: the tool call is open (persisted, card shown).
    await expect
      .poll(async () => (await t.events()).some((e) => e.event.kind === 'tool-call'))
      .toBe(true)
    await openActivityTool(t.panel, 'tool-bash')
    await expect(t.panel.getByText('npm test').first()).toBeVisible()

    // A running tool is silent; while it is open the watchdog's bound is the
    // tool's own timeout (here 10 minutes), not the 1.5 s stall window.
    await expect(t.panel.getByText('The suite passed.')).toBeVisible({ timeout: 10_000 })
    expect(t.epoch.run(0)?.signals()).toEqual([])
  })

  // Task aee8264f: Claude Code prints nothing while the model writes a tool input,
  // so a long file write (minutes) looked dead and was killed, and every "Resume"
  // redid the write and was killed again. Its CLI still answers a control request.
  test('a silent turn whose CLI still answers the liveness probe is not killed', async ({
    chat
  }) => {
    await chat.setWatchdogTimings(FAST_WATCHDOG)
    const t = await chat.openTask({
      title: 'Chat silent write',
      scenario: {
        processes: [
          {
            turns: [
              [
                step.emit(ev.init(), ev.text('Writing the big file now.')),
                // The model writes a long tool input: nothing on stdout.
                step.sleep(5_000),
                step.emit(ev.text('Written.'), ev.result({ text: 'Written.' }))
              ]
            ]
          }
        ]
      }
    })
    await t.send('write it')
    await expect(t.panel.getByText('Written.')).toBeVisible({ timeout: 10_000 })
    const run = t.epoch.run(0)!
    expect(run.signals()).toEqual([])
    expect(run.controlRequests('mcp_status').length).toBeGreaterThanOrEqual(1)
    await expect(t.panel.getByText(/stopped responding/)).toHaveCount(0)
  })

  // A task whose worktree folder was deleted: Node answers the start with
  // `spawn claude ENOENT`, which read as "Claude Code isn't installed", one more
  // identical card per retry.
  test('a deleted worktree says so (one card, counted), and Unlink runs the agent in the project', async ({
    chat
  }) => {
    const t = await chat.openTask({
      title: 'Chat deleted worktree',
      spawn: 'on-send',
      worktreePath: (repo) => `${repo}/.worktrees/deleted`,
      scenario: { processes: [{ defaultTurn: echoTurn() }] }
    })
    await t.send('hello')
    const card = t.panel.locator('[data-agent-problem="cwd-missing"][role="alert"]')
    await expect(card).toContainText("This task's folder no longer exists")
    await expect(card).toContainText('.worktrees/deleted')
    await expect(t.panel.getByText("isn't installed")).toHaveCount(0)

    await card.getByRole('button', { name: 'Retry' }).click()
    await expect(card).toContainText('(2×)')
    await expect(t.panel.locator('[data-agent-problem]')).toHaveCount(1)

    await card.getByRole('button', { name: 'Unlink worktree' }).click()
    await t.run(0)
    await expect(t.panel.locator('[data-agent-problem][role="alert"]')).toHaveCount(0)
    const task = await t.page.evaluate(
      (id) => window.getTrpcVanillaClient().task.get.query({ id }),
      t.taskId
    )
    expect(task?.has_worktree).toBeFalsy()
    await t.send('again')
    await expect(t.panel.getByText('echo: again')).toBeVisible()
  })
})
