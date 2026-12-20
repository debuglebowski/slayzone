/**
 * Claude Code chat: a schedule the agent set (`CronCreate`) shows beside the
 * background jobs, and the turn it opens by itself says what opened it. The CLI
 * reports a schedule as no task: the chat reads it from the tool call, and its
 * firing from the session file (`wakeupSource: "schedule_wakeup"`, Claude Code
 * 2.1.347). A one-shot is gone once it ran.
 * Fake CLI: packages/shared/test-utils/fake-claude/README.md.
 */
import { writeFileSync } from 'node:fs'
import { resetApp } from '../fixtures/electron'
import { ev, expect, step, test } from '../fixtures/chat'

const PROMPT = 'Check the admin page for the new phone'

test.describe('Chat: schedules the agent set', () => {
  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
  })

  test('listed in the composer; its firing names the turn it opens; a one-shot then leaves', async ({
    chat
  }, info) => {
    const fire = info.outputPath('fire')
    const t = await chat.openTask({
      title: 'Chat agent schedules',
      scenario: {
        processes: [
          {
            turns: [
              [
                step.emit(
                  ev.init(),
                  ev.toolUse({
                    id: 'toolu_305',
                    name: 'CronCreate',
                    input: { cron: '13 9 21 12 *', prompt: PROMPT, recurring: false }
                  }),
                  ev.toolResult({
                    toolUseId: 'toolu_305',
                    content:
                      'Scheduled one-shot task 0d171693 (13 9 21 12 *). Next run: Dec 21 9:13am. Session-only (not written to disk, dies when Claude exits). It will fire once then auto-delete.',
                    structured: {
                      id: '0d171693',
                      humanSchedule: '13 9 21 12 *',
                      recurring: false,
                      durable: false,
                      nextFireAt: Date.now() + 86_400_000
                    }
                  }),
                  ev.text('Scheduled.'),
                  ev.result({ text: 'Scheduled.' })
                ),
                // The schedule fires: the CLI writes its prompt to the session file only,
                // then answers it with a turn of its own.
                step.waitForFile(fire),
                step.sessionRecord({
                  type: 'user',
                  uuid: 'sched-305',
                  isMeta: true,
                  message: { role: 'user', content: PROMPT },
                  promptSource: 'system',
                  wakeupSource: 'schedule_wakeup',
                  wakeupText: 'as_scheduled',
                  turnOrigin: 'scheduled'
                }),
                step.emit(ev.init()),
                step.sleep(400),
                step.emit(
                  ev.text('The admin page lists the phone.'),
                  ev.result({ text: 'The admin page lists the phone.' })
                )
              ]
            ]
          }
        ]
      }
    })
    await t.send('check it tomorrow')
    await expect(t.panel.getByText('Scheduled.')).toBeVisible({ timeout: 5_000 })

    const pill = t.page.getByTestId('composer-schedules')
    await pill.getByRole('button', { name: '1 scheduled' }).click()
    const row = pill.getByTestId('composer-schedule')
    await expect(row).toContainText(PROMPT)
    await expect(row).toContainText('Once · next')

    writeFileSync(fire, '')
    await expect(t.panel.getByText('The admin page lists the phone.')).toBeVisible({
      timeout: 8_000
    })
    const trigger = t.panel.getByTestId('turn-trigger-schedule')
    await expect(trigger).toContainText('Scheduled')
    await expect(trigger).toContainText(PROMPT)
    // A one-shot runs once: nothing is scheduled any more.
    await expect(pill).toBeHidden()

    await t.reload()
    await expect(t.panel.getByTestId('turn-trigger-schedule')).toContainText(PROMPT)
    await expect(t.page.getByTestId('composer-schedules')).toBeHidden()
  })
})
