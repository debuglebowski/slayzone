/**
 * Antigravity chat: end-to-end smoke flow through the real UI against
 * `packages/shared/test-utils/fake-antigravity/fake-agy.mjs`.
 */
import { resetApp } from '../fixtures/electron'
import { openActivityCard } from '../fixtures/chat-activity'
import { expect, test } from '../fixtures/chat-antigravity'

test.describe('Antigravity chat', () => {
  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
  })

  test('streams text and thinking, persists across reload', async ({ antigravityChat }) => {
    const t = await antigravityChat.openTask({ title: 'Antigravity streaming' })
    await t.send('hello world')
    await expect(t.panel.getByText('echo: hello world')).toBeVisible()

    await expect
      .poll(async () => (await t.events()).map((e) => e.event.kind))
      .toEqual(expect.arrayContaining(['user-message', 'turn-init', 'assistant-text', 'result']))

    const events = await t.events()
    expect(events.some((e) => e.event.kind === 'assistant-thinking')).toBe(true)

    await t.reload()
    await expect(
      t.panel.getByTestId('chat-user-message-card').getByText('hello world')
    ).toBeVisible()
    await expect(t.panel.getByText('echo: hello world')).toBeVisible()
  })

  test('renders edit tool call and diff card', async ({ antigravityChat }) => {
    const t = await antigravityChat.openTask({ title: 'Antigravity edit diff' })
    await t.send('use-tool')
    await expect(t.panel.getByText('Edited foo.ts.')).toBeVisible()

    await openActivityCard(t.panel, /^Edit \/tmp\/foo\.ts/)
    await expect(t.panel.getByText('old line', { exact: false }).first()).toBeVisible()
    await expect(t.panel.getByText('new line', { exact: false }).first()).toBeVisible()
  })

  test('approves ACP permission request and completes the turn', async ({ antigravityChat }) => {
    const t = await antigravityChat.openTask({ title: 'Antigravity permission allow' })
    await t.send('ask-permission')

    await expect
      .poll(async () => (await t.events()).some((e) => e.event.kind === 'permission-request'))
      .toBe(true)

    const allow = t.panel.getByRole('button', { name: /^Allow$/ })
    await allow.click()
    await expect(t.panel.getByText('ran echo')).toBeVisible()
    await expect(allow).toHaveCount(0)

    const events = await t.events()
    expect(events.some((e) => e.event.kind === 'permission-resolved')).toBe(true)
  })
})
