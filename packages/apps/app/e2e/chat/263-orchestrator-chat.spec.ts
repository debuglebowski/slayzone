/**
 * The Orchestrator view panel's chat and task chips (docs/plans/spaces-and-views.md,
 * phase 4), against the scripted fake CLI:
 * - a view's Orchestrator panel shows the picked task's own chat: a message typed there
 *   reaches that task's agent, and its answer shows there;
 * - a task reference in a chat (`task:<id prefix>`, a bare id, a task link) shows as a
 *   chip with the task's title; code stays as written; a click opens the task;
 * - while the view shows the agent, the task's own tab says where it is.
 */
import type { Page } from '@playwright/test'
import { goHome, seed } from '../fixtures/electron'
import { echoTurn, expect, test } from '../fixtures/chat'
import { addViewPanel } from '../fixtures/views'
import { enableViews } from '../fixtures/views'

interface ViewStore {
  __slayzone_tabStore: {
    getState: () => {
      activeTabIndex: number
      tabs: { type: string; taskId?: string }[]
      createView: (name?: string) => string
      openView: (id: string | null) => void
    }
  }
}

const activeTab = (page: Page) =>
  page.evaluate(() => {
    const s = (window as unknown as ViewStore).__slayzone_tabStore.getState()
    const tab = s.tabs[s.activeTabIndex]
    return { type: tab?.type ?? null, taskId: tab?.taskId ?? null }
  })

test.describe('Orchestrator panel chat and task chips', () => {
  test.describe.configure({ timeout: 120_000 })

  test('a message typed in the panel reaches the task; references show as chips', async ({
    chat
  }) => {
    const lead = await chat.openTask({
      title: 'Chat orchestrator',
      scenario: { processes: [{ defaultTurn: echoTurn() }] }
    })
    const page = lead.page
    await enableViews(page)
    const s = seed(page)
    const projectId =
      (await s.getTasks()).find((t: { id: string }) => t.id === lead.taskId)?.project_id ?? ''
    const referenced = (
      await s.createTask({ projectId, title: 'Referenced subtask', status: 'todo' })
    ).id
    await s.refreshData()
    // The lead controls the subtask: it is an orchestrator.
    await page.evaluate((input) => window.getTrpcVanillaClient().controls.set.mutate(input), {
      taskId: referenced,
      controllerId: lead.taskId
    })

    // A view with an Orchestrator panel, picking the lead.
    const viewId = await page.evaluate(() =>
      (window as unknown as ViewStore).__slayzone_tabStore.getState().createView('Command')
    )
    const viewPage = page.locator(`[data-testid="view-page"][data-view-id="${viewId}"]`)
    await expect(viewPage).toBeVisible()
    await addViewPanel(page, viewPage, 'orchestrator')
    const panel = viewPage.getByTestId('view-orchestrator-panel')
    await panel.getByTestId(`orchestrator-pick-${lead.taskId}`).click()

    // The lead's own chat, in the view.
    const chatPanel = panel.locator(`[data-chat-panel][data-chat-tab-id="${lead.tabId}"]`)
    await expect(chatPanel).toBeVisible({ timeout: 20_000 })
    const composer = chatPanel.locator('textarea')
    const ref = referenced.slice(0, 8)
    const message = `Status of task:${ref}? Also slayzone://task/${referenced} and \`task:${ref}\``
    await expect(composer).toBeEnabled()
    await composer.fill(message)
    await composer.press('Enter')

    // It reached the lead's agent, which answers in the same chat.
    const run = await lead.run(0, (r) => r.userMessages().includes(message))
    expect(run.userMessages()).toContain(message)
    const reply = chatPanel.locator('[data-chat-text]').filter({ hasText: 'echo:' })
    await expect(reply).toBeVisible({ timeout: 20_000 })

    // Chips: in the user's message and in the agent's reply — title and state; the
    // reference in code stays as written.
    const chips = chatPanel.locator(`[data-task-chip="${referenced}"]`)
    await expect(chips.first()).toContainText('Referenced subtask')
    await expect(reply.locator(`[data-task-chip="${referenced}"]`)).toHaveCount(2)
    await expect(reply.locator(`[data-task-chip="${referenced}"]`).first()).toHaveAttribute(
      'data-state',
      'idle'
    )
    // Tinted with its project's colour (`--k`), the same tint family as the link chips.
    const tinted = reply.locator(`[data-task-chip="${referenced}"]`).first()
    await expect(tinted).toHaveAttribute('data-ref-tint', '')
    expect(await tinted.evaluate((a) => (a as HTMLElement).style.getPropertyValue('--k'))).toMatch(
      /^#[0-9a-f]{6}$/i
    )
    await expect(reply.locator('code')).toContainText(`task:${ref}`)
    await expect(reply.locator('code [data-task-chip]')).toHaveCount(0)

    // While the view shows it, the lead's tab says where its agent is.
    await expect(
      page.locator(`[data-task-pane-id="${lead.taskId}"]`).getByTestId('agent-shown-elsewhere')
    ).toContainText('the Orchestrator panel')

    // A click opens the referenced task.
    await reply.locator(`[data-task-chip="${referenced}"]`).first().click()
    await expect.poll(() => activeTab(page)).toEqual({ type: 'task', taskId: referenced })

    // Back home: the panel still shows the lead's chat.
    await goHome(page)
    await expect(chatPanel).toBeVisible({ timeout: 15_000 })
    expect(lead.epoch.runs()).toHaveLength(1)
  })
})
