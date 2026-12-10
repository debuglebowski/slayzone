/**
 * SuperSlay's number keys: on SuperSlay (keys not handed to the task), 1–9 answer the
 * shown task's question, wherever focus is on SuperSlay — the digit goes to the task's
 * question card, which picks that row. Against the scripted fake CLI.
 */
import { resetApp } from '../fixtures/electron'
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
    await resetApp(mainWindow)
  })

  test('a number answers the shown task’s question', async ({ chat }) => {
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
                  { allow: reply('Picked.'), deny: reply('No answer then.') }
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
    await expect(shown.getByText('Picked.')).toBeVisible()
    expect((await t.run(0)).decisions()[0]).toMatchObject({
      toolName: 'AskUserQuestion',
      behavior: 'allow',
      reply: { response: { updatedInput: { answers: { 'Which color do you prefer?': 'Blue' } } } }
    })
    await expect(superslay).toBeVisible()
  })
})
