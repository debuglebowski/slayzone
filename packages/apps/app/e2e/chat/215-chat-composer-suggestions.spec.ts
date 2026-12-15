/**
 * Composer suggestion badges: the prompts configured in Settings
 * (`chat_composer_suggestions`) shown as pills above the composer. A click sends
 * the prompt the way a submit does; "New chat only" badges go once the chat has a
 * message and "Chats with messages" ones come; every badge steps aside while a turn runs. Against the scripted fake CLI.
 */
import { writeFileSync } from 'node:fs'
import { resetApp, seed } from '../fixtures/electron'
import { echoTurn, ev, expect, step, test } from '../fixtures/chat'

const SUGGESTIONS = [
  {
    id: 'review',
    label: 'Review the diff',
    prompt: 'Review the uncommitted diff.',
    showIn: 'always'
  },
  { id: 'plan', label: 'Make a plan', prompt: 'Make a plan first.', showIn: 'new-chat' },
  { id: 'wrap', label: 'Wrap up', prompt: 'Wrap it up.', showIn: 'has-messages' }
]

test.describe('Chat composer suggestions', () => {
  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    await seed(mainWindow).setSetting('chat_composer_suggestions', JSON.stringify(SUGGESTIONS))
  })

  test('a click sends the prompt; new-chat badges leave after it, has-messages ones come; all hide mid-turn', async ({
    chat
  }, info) => {
    const gate = info.outputPath('finish-turn')
    const t = await chat.openTask({
      title: 'composer suggestions',
      scenario: {
        processes: [
          {
            turns: [
              [
                step.emit(ev.init(), ev.text('reading the diff')),
                step.waitForFile(gate),
                step.emit(ev.text('diff looks fine'), ev.result({ text: 'ok' }))
              ]
            ],
            defaultTurn: echoTurn()
          }
        ]
      }
    })

    // A new chat: both badges, in the configured order.
    const badges = t.panel.getByTestId('chat-composer-suggestion')
    await expect(badges).toHaveText(['Review the diff', 'Make a plan'])

    // Something typed stays put: a badge never touches the draft.
    await t.composer.fill('half typed')
    await badges.filter({ hasText: 'Review the diff' }).click()
    const run = await t.run(0, (r) => r.userMessages().length === 1)
    expect(run.userMessages()).toEqual(['Review the uncommitted diff.'])
    await expect(t.composer).toHaveValue('half typed')

    // Mid-turn: no badges.
    await expect(t.panel.getByText('reading the diff')).toBeVisible()
    await expect(t.panel.getByTestId('chat-composer-suggestions')).toHaveCount(0)

    // Turn over, the chat has messages: the "Always" badge is back, with the
    // "Chats with messages" one in place of "New chat only".
    writeFileSync(gate, '')
    await expect(t.panel.getByText('diff looks fine')).toBeVisible()
    await expect(badges).toHaveText(['Review the diff', 'Wrap up'])
  })

  test('a project list replaces the hub one; reset brings the hub list back', async ({
    chat,
    mainWindow
  }) => {
    const t = await chat.openTask({
      title: 'composer suggestions project',
      scenario: { processes: [{ turns: [], defaultTurn: echoTurn() }] }
    })
    const badges = t.panel.getByTestId('chat-composer-suggestion')
    await expect(badges).toHaveText(['Review the diff', 'Make a plan'])

    const projectId = await mainWindow.evaluate(async (taskId) => {
      const tasks = await window.getTrpcVanillaClient().task.getAll.query()
      return tasks.find((x) => x.id === taskId)?.project_id ?? ''
    }, t.taskId)
    const key = 'chat_composer_suggestions'
    const own = [{ id: 'ship', label: 'Ship it', prompt: 'Open a PR.', showIn: 'always' }]
    await mainWindow.evaluate(
      ({ projectId, key, value }) =>
        window.getTrpcVanillaClient().settings.setProjectOverride.mutate({ projectId, key, value }),
      { projectId, key, value: JSON.stringify(own) }
    )
    await expect(badges).toHaveText(['Ship it'])

    await mainWindow.evaluate(
      ({ projectId, key }) =>
        window.getTrpcVanillaClient().settings.clearProjectOverride.mutate({ projectId, key }),
      { projectId, key }
    )
    await expect(badges).toHaveText(['Review the diff', 'Make a plan'])
  })
})
