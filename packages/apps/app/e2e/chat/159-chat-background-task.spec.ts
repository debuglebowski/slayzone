/**
 * Claude Code chat background commands (plan 3.9): a `run_in_background` Bash
 * keeps showing live output after its turn ended, its final output is saved,
 * the background-jobs banner tracks it by the CLI's task events, Stop kills it
 * (`stop_task`), and the turn the CLI starts by itself when it finishes renders.
 */
import { writeFileSync } from 'node:fs'
import { resetApp } from '../fixtures/electron'
import { ev, expect, step, taskStep, test } from '../fixtures/chat'
import { openActivityTool } from '../fixtures/chat-activity'

const ticks = (n: number, everyMs: number, firstAtMs: number) =>
  Array.from({ length: n }, (_, i) => ({ atMs: firstAtMs + i * everyMs, text: `tick ${i + 1}\n` }))

test.describe('Chat background commands', () => {
  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
  })

  test('live output after the turn, final output saved, banner, CLI follow-up turn', async ({
    chat
  }, testInfo) => {
    // The loop ends when the test says so: what it asserts on the running job must
    // not race a clock.
    const loopEnd = testInfo.outputPath('loop-end')
    const t = await chat.openTask({
      title: 'Chat background task',
      scenario: {
        processes: [
          {
            turns: [
              [
                step.emit(
                  ev.init(),
                  ev.toolUse({
                    id: 'toolu_159',
                    name: 'Bash',
                    input: { command: 'loop', description: 'Loop', run_in_background: true }
                  })
                ),
                taskStep({
                  taskId: 't159',
                  toolUseId: 'toolu_159',
                  description: 'Loop',
                  background: true,
                  output: ticks(3, 1_500, 300),
                  endOnFile: loopEnd,
                  afterBackgroundExit: [
                    step.emit(
                      ev.init(),
                      ev.text('The loop finished.'),
                      ev.result({ text: 'The loop finished.' })
                    )
                  ]
                }),
                step.emit(ev.text('STARTED'), ev.result({ text: 'STARTED' }))
              ]
            ]
          }
        ]
      }
    })
    await t.send('loop in the background')
    await expect(t.panel.getByText('STARTED')).toBeVisible({ timeout: 5_000 })
    // The task's row carries the running job (its background marker), as a terminal
    // agent's does.
    const marker = t.page.getByTestId('background-work-marker').first()
    await expect(marker).toBeVisible({ timeout: 5_000 })
    await expect(marker).toHaveAccessibleName('1 background job')
    await expect(marker).toHaveText('1')

    const card = await openActivityTool(t.panel, 'tool-bash')
    await expect(card).toHaveAttribute('data-task-state', 'background', { timeout: 5_000 })
    // Job details are disclosed while active; ended jobs remain in the timeline.
    const banner = t.page.getByTestId('background-jobs-banner')
    await banner.getByRole('button', { name: '1 job running' }).click()
    await banner.getByText('Details', { exact: true }).click()
    await expect(banner).toContainText('t159')
    await expect(banner).toContainText('Running')
    const live = card.getByTestId('bash-live-output')
    await expect(live).toContainText('tick 1', { timeout: 4_000 })
    await expect(live).toContainText('tick 2', { timeout: 4_000 })
    await expect(live).toContainText('tick 3', { timeout: 4_000 })

    // It exits: final output is saved; no active jobs remain in the composer.
    writeFileSync(loopEnd, '')
    await expect(card).toHaveAttribute('data-task-state', 'exited', { timeout: 8_000 })
    await expect(card.getByTestId('bash-output')).toContainText('tick 3')
    await expect(card.getByTestId('bash-output')).toContainText('[exited with code 0]')
    await expect(banner).toBeHidden()
    await expect(t.page.getByTestId('background-work-marker')).toHaveCount(0)
    // The turn the CLI started by itself shows up.
    await expect(t.panel.getByText('The loop finished.')).toBeVisible({ timeout: 5_000 })

    await t.reload()
    await openActivityTool(t.panel, 'tool-bash')
    const after = t.panel.getByTestId('tool-bash')
    await expect(after).toHaveAttribute('data-task-state', 'exited')
    await expect(after.getByTestId('bash-output')).toContainText('[exited with code 0]')
    expect(t.epoch.runs()).toHaveLength(1)
  })

  test('Stop kills a running background command', async ({ chat }) => {
    const t = await chat.openTask({
      title: 'Chat stop background task',
      scenario: {
        processes: [
          {
            turns: [
              [
                step.emit(
                  ev.init(),
                  ev.toolUse({
                    id: 'toolu_159s',
                    name: 'Bash',
                    input: { command: 'serve', description: 'Serve', run_in_background: true }
                  })
                ),
                taskStep({
                  taskId: 't159s',
                  toolUseId: 'toolu_159s',
                  description: 'Serve',
                  background: true,
                  output: ticks(30, 1_000, 200),
                  endAtMs: 60_000
                }),
                step.emit(ev.result({ text: 'serving' }))
              ]
            ]
          }
        ]
      }
    })
    await t.send('serve it')
    const card = await openActivityTool(t.panel, 'tool-bash')
    await expect(card.getByTestId('bash-live-output')).toContainText('tick 1', { timeout: 5_000 })
    await card.getByRole('button', { name: 'Stop command' }).click()

    const run = await t.run(0)
    await expect
      .poll(() => run.controlRequests().filter((r) => r.subtype === 'stop_task'))
      .toEqual([{ subtype: 'stop_task', task_id: 't159s' }])
    await expect(card).toHaveAttribute('data-task-state', 'stopped', { timeout: 5_000 })
    await expect(card.getByTestId('bash-output')).toContainText('[killed]', { timeout: 5_000 })
    const banner = t.page.getByTestId('background-jobs-banner')
    await expect(banner).toBeHidden()
  })

  test('a background sub-agent outliving its turn reads as background work', async ({ chat }) => {
    const t = await chat.openTask({
      title: 'Chat background sub-agent',
      scenario: {
        processes: [
          {
            turns: [
              [
                step.emit(
                  ev.init(),
                  ev.toolUse({
                    id: 'toolu_159a',
                    name: 'Agent',
                    input: { description: 'Research', prompt: 'x', run_in_background: true }
                  }),
                  {
                    type: 'system',
                    subtype: 'task_started',
                    task_id: 'a159',
                    tool_use_id: 'toolu_159a',
                    description: 'Research',
                    task_type: 'local_agent'
                  },
                  ev.toolResult({
                    toolUseId: 'toolu_159a',
                    content: 'Async agent launched',
                    structured: { isAsync: true, status: 'async_launched', agentId: 'a159' }
                  }),
                  ev.text('LAUNCHED'),
                  ev.result({ text: 'LAUNCHED' })
                ),
                step.sleep(3_000),
                step.emit({
                  type: 'system',
                  subtype: 'task_notification',
                  task_id: 'a159',
                  tool_use_id: 'toolu_159a',
                  status: 'completed',
                  summary: 'done'
                })
              ]
            ]
          }
        ]
      }
    })
    await t.send('research in the background')
    await expect(t.panel.getByText('LAUNCHED')).toBeVisible({ timeout: 5_000 })
    // The turn is over, its sub-agent still runs: the main agent is idle, the sub-agent
    // shows on the row's background marker.
    const working = t.page.getByLabel('1 subagent working').first()
    await expect(working).toBeVisible({ timeout: 5_000 })
    // The composer lists it (the turn's Sub-agents pill); its name opens its row in the turn.
    const subAgents = t.page.getByTestId('composer-sub-agents')
    await expect(subAgents.getByTestId('composer-sub-agents-toggle')).toContainText('1 running')
    await subAgents.getByTestId('composer-sub-agents-toggle').click()
    await subAgents.getByRole('button', { name: 'Show sub-agent Research' }).click()
    await expect(t.panel.getByTestId('chat-turn-sub-agents')).toBeVisible()
    // Its notification ends it.
    await expect(t.page.getByLabel('1 subagent working')).toHaveCount(0, { timeout: 8_000 })
    await expect(subAgents).toBeHidden()
    await expect(t.page.getByTestId('background-jobs-banner')).toBeHidden()
  })

  test('a sub-agent resumed by SendMessage reads as background work until it ends', async ({
    chat
  }) => {
    // SendMessage to an ended agent resumes it in the background (CLI 2.1.339): its
    // task_started names the SendMessage call with is_backgrounded, and the call's
    // result ("Resuming agent …") is not its end; its notification is.
    const t = await chat.openTask({
      title: 'Chat resumed sub-agent',
      scenario: {
        processes: [
          {
            turns: [
              [
                step.emit(
                  ev.init(),
                  ev.toolUse({
                    id: 'toolu_159r',
                    name: 'SendMessage',
                    input: { to: 'a159r', summary: 'Fix it', message: 'fix it' }
                  }),
                  {
                    type: 'system',
                    subtype: 'task_started',
                    task_id: 'a159r',
                    tool_use_id: 'toolu_159r',
                    description: 'Research',
                    task_type: 'local_agent',
                    is_backgrounded: true
                  },
                  ev.toolResult({
                    toolUseId: 'toolu_159r',
                    content: 'Resuming agent a159r',
                    structured: { success: true, message: 'Resuming agent a159r' }
                  }),
                  ev.text('RESUMED'),
                  ev.result({ text: 'RESUMED' })
                ),
                step.sleep(3_000),
                step.emit({
                  type: 'system',
                  subtype: 'task_notification',
                  task_id: 'a159r',
                  tool_use_id: 'toolu_159r',
                  status: 'completed',
                  summary: 'done'
                })
              ]
            ]
          }
        ]
      }
    })
    await t.send('tell the agent to fix it')
    await expect(t.panel.getByText('RESUMED')).toBeVisible({ timeout: 5_000 })
    await expect(t.page.getByLabel('1 subagent working').first()).toBeVisible({ timeout: 5_000 })
    const subAgents = t.page.getByTestId('composer-sub-agents')
    await expect(subAgents.getByTestId('composer-sub-agents-toggle')).toContainText('1 running')
    await expect(t.page.getByLabel('1 subagent working')).toHaveCount(0, { timeout: 8_000 })
    await expect(subAgents).toBeHidden()
  })

  test('the composer stops a background sub-agent (stop_task)', async ({ chat }) => {
    const t = await chat.openTask({
      title: 'Chat stop background sub-agent',
      scenario: {
        processes: [
          {
            turns: [
              [
                step.emit(
                  ev.init(),
                  ev.toolUse({
                    id: 'toolu_159b',
                    name: 'Agent',
                    input: { description: 'Research', prompt: 'x', run_in_background: true }
                  }),
                  {
                    type: 'system',
                    subtype: 'task_started',
                    task_id: 'a159b',
                    tool_use_id: 'toolu_159b',
                    description: 'Research',
                    is_backgrounded: true,
                    task_type: 'local_agent'
                  },
                  ev.toolResult({
                    toolUseId: 'toolu_159b',
                    content: 'Async agent launched',
                    structured: { isAsync: true, status: 'async_launched', agentId: 'a159b' }
                  }),
                  ev.text('LAUNCHED'),
                  ev.result({ text: 'LAUNCHED' })
                ),
                // Never plays: the stop ends it first.
                step.sleep(60_000),
                step.emit({
                  type: 'system',
                  subtype: 'task_notification',
                  task_id: 'a159b',
                  tool_use_id: 'toolu_159b',
                  status: 'completed',
                  summary: 'done'
                })
              ]
            ]
          }
        ]
      }
    })
    await t.send('research in the background')
    await expect(t.panel.getByText('LAUNCHED')).toBeVisible({ timeout: 5_000 })
    const subAgents = t.page.getByTestId('composer-sub-agents')
    await subAgents.getByTestId('composer-sub-agents-toggle').click()
    await subAgents.getByRole('button', { name: 'Stop sub-agent Research' }).click()

    const run = await t.run(0)
    await expect
      .poll(() => run.controlRequests().filter((r) => r.subtype === 'stop_task'))
      .toEqual([{ subtype: 'stop_task', task_id: 'a159b' }])
    await expect(subAgents).toBeHidden({ timeout: 5_000 })
    await expect(t.page.getByLabel('1 subagent working')).toHaveCount(0, { timeout: 5_000 })
  })
})
