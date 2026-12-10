/**
 * SuperSlay's number keys: on SuperSlay (keys not handed to the task), 1–9 answer the
 * shown task's question, wherever focus is on SuperSlay — the digit goes to the task's
 * question card, which picks that row. Against the scripted fake CLI.
 */
import { writeFileSync } from 'node:fs'
import { enableSuperSlayLab, resetApp } from '../fixtures/electron'
import { echoTurn, ev, expect, reply, step, test } from '../fixtures/chat'

const COLOR = {
  question: 'Which color do you prefer?',
  header: 'Color',
  multiSelect: false,
  options: [
    { label: 'Red', description: 'Pick red' },
    { label: 'Blue', description: 'Pick blue' }
  ]
}

test.describe('SuperSlay question keys', () => {
  test.beforeAll(async ({ mainWindow }) => {
    // SuperSlay is a labs feature; the flag is this device's, so set it before the reset.
    await enableSuperSlayLab(mainWindow)
    await resetApp(mainWindow)
  })

  test('a number answers the shown task’s question; answered, it is slain', async ({
    chat
  }, testInfo) => {
    // Holds the agent's turn after the answer: working on it, it waits on no one.
    const release = testInfo.outputPath('release-turn')
    const t = await chat.openTask({
      title: 'Slay question',
      scenario: {
        processes: [
          {
            turns: [
              [
                step.emit(
                  ev.init(),
                  ev.toolUse({
                    id: 'toolu_q',
                    name: 'AskUserQuestion',
                    input: { questions: [COLOR] }
                  })
                ),
                step.request(
                  {
                    tool_name: 'AskUserQuestion',
                    input: { questions: [COLOR] },
                    tool_use_id: 'toolu_q',
                    requires_user_interaction: true
                  },
                  {
                    allow: [step.waitForFile(release), ...reply('Picked.')],
                    deny: reply('No answer then.')
                  }
                )
              ]
            ],
            defaultTurn: echoTurn()
          }
        ]
      }
    })
    await t.send('ask me')
    await expect(t.page.locator('[data-question-composer]')).toBeFocused()

    const superslay = t.page.getByTestId('superslay')
    const shown = t.page.getByTestId('superslay-task')
    await t.page.keyboard.press('ControlOrMeta+Shift+S')
    await expect(superslay).toBeVisible()
    await expect(shown).toHaveAttribute('data-task-id', t.taskId)
    await expect(shown.locator('[data-question-composer]')).toBeVisible()
    await expect(superslay).toHaveAttribute('data-mode', 'control')

    // Focus on SuperSlay's own control, not the card: the key is SuperSlay's to pass on.
    await t.page.getByTestId('superslay-exit').focus()
    await t.page.keyboard.press('2')
    // Answered, its agent at work: slain, and none left to show.
    await expect(t.page.getByTestId('superslay-slain-value')).toHaveText('1')
    await expect(t.page.getByTestId('superslay-all-slain')).toBeVisible()
    await expect(t.page.getByTestId('superslay-waiting-value')).toHaveText('0')

    // The turn ends: the task waits on you again, and SuperSlay shows it.
    writeFileSync(release, '')
    await expect(shown).toHaveAttribute('data-task-id', t.taskId)
    await expect(shown.getByText('Picked.')).toBeVisible()
    expect((await t.run(0)).decisions()[0]).toMatchObject({
      toolName: 'AskUserQuestion',
      behavior: 'allow',
      reply: { response: { updatedInput: { answers: { 'Which color do you prefer?': 'Blue' } } } }
    })
    await expect(superslay).toBeVisible()
  })
})
