import {
  test,
  expect,
  seed,
  resetApp,
  TEST_PROJECT_PATH,
  cliRoot,
  cliEnv
} from '../fixtures/electron'
import { layoutOf, openTaskWithLayout, panel } from '../fixtures/task-layout'

// The task's Activity panel (docs/plans/spaces-and-views.md, phase 1): what agents
// reported with `slay report`, via the REST route the CLI calls. Open asks come first
// and are answered in place; the answer is stored as the user's and closes the ask.

const ACTIVITY = 'activity:aaaa1111'
const LAYOUT = layoutOf([
  { id: 'agent', slots: [{ id: 'agent', tabs: ['terminal'] }] },
  { id: 'act', slots: [{ id: 's-act', tabs: [ACTIVITY] }] }
])

interface Reports {
  asks: {
    id: string
    question: string
    answer: { text: string; author: { type: string } } | null
  }[]
}

test.describe('Activity panel', () => {
  test.describe.configure({ timeout: 90_000 })
  let projectId = ''
  let hub = ''

  test.beforeAll(async ({ electronApp, mainWindow }) => {
    await resetApp(mainWindow)
    hub = cliEnv(await cliRoot(electronApp)).SLAYZONE_HUB_ADDRESS!
    expect(hub).toBeTruthy()
    const p = await seed(mainWindow).createProject({
      name: 'Reports',
      color: '#22c55e',
      path: TEST_PROJECT_PATH
    })
    projectId = p.id
  })

  async function api<T>(method: 'GET' | 'POST', route: string, body?: object) {
    const res = await fetch(`http://${hub}${route}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-slayzone-caller': 'agent' },
      body: body ? JSON.stringify(body) : undefined
    })
    return { status: res.status, body: (await res.json()) as { ok: boolean; data: T } }
  }

  test('shows notes, todos and an open ask; answering it closes the ask', async ({
    mainWindow: page
  }) => {
    const taskId = await openTaskWithLayout(page, projectId, 'Reporting task', LAYOUT, [ACTIVITY])
    const route = `/api/tasks/${taskId}/reports`
    const author = { type: 'agent', id: 'claude-code' }
    expect(
      (await api('POST', route, { type: 'note', text: 'Root cause found', author })).status
    ).toBe(200)
    expect(
      (
        await api('POST', route, {
          type: 'todo',
          text: 'Snapshot tests',
          item: 'snap',
          state: 'doing',
          author
        })
      ).status
    ).toBe(200)
    const ask = await api<{ report: { id: string } }>('POST', route, {
      type: 'ask',
      text: 'Re-record or pin 26.1?',
      context: 'Three snapshot tests fail after the SDK bump.',
      options: [
        { title: 'Re-record', description: 'Accept the new rendering' },
        { title: 'Pin 26.1' }
      ],
      author
    })
    expect(ask.status).toBe(200)

    const activity = panel(page, ACTIVITY)
    const openAsk = activity.getByTestId('activity-open-ask')
    await expect(openAsk).toContainText('Re-record or pin 26.1?', { timeout: 10_000 })
    await expect(openAsk).toContainText('Accept the new rendering')
    await expect(activity.getByTestId('activity-todos')).toContainText('Snapshot tests')
    await expect(activity.locator('[data-testid="activity-row"][data-type="note"]')).toContainText(
      'Root cause found'
    )

    await openAsk.getByRole('button', { name: /Re-record/ }).click()
    await expect(openAsk).toHaveCount(0, { timeout: 10_000 })
    const after = await api<Reports>('GET', route)
    expect(after.body.data.asks[0].answer).toMatchObject({
      text: 'Re-record',
      author: { type: 'user' }
    })
    await expect(
      activity.locator('[data-testid="activity-row"][data-type="answer"]')
    ).toContainText('Re-record')
  })
})
