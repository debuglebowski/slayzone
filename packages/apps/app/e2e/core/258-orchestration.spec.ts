import {
  test,
  expect,
  seed,
  resetApp,
  TEST_PROJECT_PATH,
  cliRoot,
  cliEnv
} from '../fixtures/electron'
import { enableViews } from '../fixtures/views'

// Orchestration (docs/plans/spaces-and-views.md, phase 4): a question of a task an
// orchestrator controls says "with <orchestrator>" in the Inbox until it is forwarded;
// "Only questions for me" hides it. ✦ hands a question to an agent; Take back returns it.

const store = (page: import('@playwright/test').Page, patch: object) =>
  page.evaluate(
    (p) =>
      (
        window as unknown as { __slayzone_tabStore: { setState: (s: object) => void } }
      ).__slayzone_tabStore.setState(p),
    patch
  )

test.describe('Orchestration', () => {
  test.describe.configure({ timeout: 90_000 })
  let hub = ''
  let orchestrator = ''
  let worker = ''
  let helper = ''

  test.beforeAll(async ({ electronApp, mainWindow }) => {
    await resetApp(mainWindow)
    await enableViews(mainWindow)
    hub = cliEnv(await cliRoot(electronApp)).SLAYZONE_HUB_ADDRESS!
    const s = seed(mainWindow)
    const p = await s.createProject({ name: 'Orch', color: '#f59e0b', path: TEST_PROJECT_PATH })
    orchestrator = (
      await s.createTask({ projectId: p.id, title: 'The orchestrator', status: 'todo' })
    ).id
    worker = (await s.createTask({ projectId: p.id, title: 'The worker', status: 'todo' })).id
    helper = (await s.createTask({ projectId: p.id, title: 'The helper', status: 'todo' })).id
    await s.refreshData()
    await store(mainWindow, { sidebarView: 'tree' })
  })

  async function api<T>(method: 'GET' | 'POST' | 'PUT', route: string, body?: object) {
    const res = await fetch(`http://${hub}${route}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-slayzone-caller': 'agent' },
      body: body ? JSON.stringify(body) : undefined
    })
    return { status: res.status, body: (await res.json()) as { ok: boolean; data: T } }
  }

  test('with <orchestrator> until forwarded; only mine; send to agent and take back', async ({
    mainWindow: page
  }) => {
    expect(
      (await api('PUT', `/api/tasks/${worker}/controller`, { controllerId: orchestrator })).status
    ).toBe(200)
    const ask = await api<{ report: { id: string } }>('POST', `/api/tasks/${worker}/reports`, {
      type: 'ask',
      text: 'Which SDK?',
      author: { type: 'agent', id: 'claude-code' }
    })
    expect(ask.status).toBe(200)

    // Show the Needs me view (the sidebar's Views list does the same).
    await page.evaluate(() =>
      (
        window as unknown as {
          __slayzone_tabStore: { getState: () => { openView: (id: string) => void } }
        }
      ).__slayzone_tabStore
        .getState()
        .openView('view-needs-me')
    )
    const inbox = page.getByTestId('view-inbox-panel')
    const row = inbox.getByTestId('inbox-row').filter({ hasText: 'Which SDK?' })
    // All: the orchestrator has it, so it sits under With agents.
    const withAgents = inbox.getByTestId('inbox-group-agents').getByTestId('inbox-row')
    await expect(
      withAgents.filter({ hasText: 'Which SDK?' }).getByTestId('inbox-row-holder')
    ).toContainText('The orchestrator', { timeout: 20_000 })
    // Me: only what waits on the user.
    await inbox.getByTestId('inbox-tab-me').click()
    await expect(row).toHaveCount(0)
    await inbox.getByTestId('inbox-tab-all').click()

    // The orchestrator passes it on: now it is the user's.
    await api('POST', `/api/tasks/${worker}/reports`, {
      type: 'forward',
      ref: ask.body.data.report.id
    })
    await expect(
      inbox
        .getByTestId('inbox-group-you')
        .getByTestId('inbox-row')
        .filter({ hasText: 'Which SDK?' })
    ).toBeVisible({ timeout: 20_000 })
    await expect(row.getByTestId('inbox-row-holder')).toHaveCount(0)
    await inbox.getByTestId('inbox-tab-me').click()
    await expect(row).toHaveCount(1)
    // Sent to an agent it leaves Me: the handoff is followed in All.
    await inbox.getByTestId('inbox-tab-all').click()

    // ✦ hands it to the helper; Take back returns it.
    await row.click()
    await inbox.getByTestId('inbox-send-to-agent').click()
    await page.getByRole('menuitem', { name: 'The helper' }).click()
    await expect(inbox.getByTestId('inbox-holder')).toContainText('The helper', { timeout: 15_000 })
    await inbox.getByTestId('inbox-holder').getByRole('button', { name: 'Take back' }).click()
    await expect(inbox.getByTestId('inbox-holder')).toHaveCount(0, { timeout: 15_000 })
    // Nothing is answered: it is the user's again.
    const after = await api<{ asks: { answer: unknown }[] }>('GET', `/api/tasks/${worker}/reports`)
    expect(after.body.data.asks[0].answer).toBeNull()
    expect(helper).toBeTruthy()
  })
})
