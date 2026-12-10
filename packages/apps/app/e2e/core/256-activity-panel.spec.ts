import type { ElectronApplication } from '@playwright/test'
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

// The task's Activity panel (docs/plans/spaces-and-views.md, phase 1), read only: the
// task's todo list, then every report — notes an agent posted with `slay report note`
// (the REST route the CLI calls), the reply each turn ended with and todos (both from
// the agent's hooks, written by the hub as `hook`), and, stored before asks were
// removed, asks with their answers (history: nothing here acts on them).

const ACTIVITY = 'activity:aaaa1111'
const LAYOUT = layoutOf([
  { id: 'agent', slots: [{ id: 'agent', tabs: ['terminal'] }] },
  { id: 'act', slots: [{ id: 's-act', tabs: [ACTIVITY] }] }
])

/**
 * A report row written straight into the app hub's database (E2E-gated `__db`
 * forwarder): what the computer relay writes from a hook (`reply`, `todo`), or a type
 * no longer written at all (`ask`, `answer`). No renderer notice: the next REST report
 * on the task refreshes the panel.
 */
async function storeReport(
  app: ElectronApplication,
  row: {
    taskId: string
    type: string
    text: string
    author: { type: string; id: string | null }
    item?: string
    refId?: string
    payload?: Record<string, unknown>
  }
): Promise<string> {
  const id = crypto.randomUUID()
  await app.evaluate(
    async ({}, a) => {
      const db = (globalThis as Record<string, unknown>).__db as {
        run: (sql: string, params?: unknown[]) => Promise<unknown>
      }
      await db.run(
        'INSERT INTO task_reports (id, task_id, type, text, ref_id, item, payload, author_type, author_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        a
      )
    },
    [
      id,
      row.taskId,
      row.type,
      row.text,
      row.refId ?? null,
      row.item ?? null,
      row.payload ? JSON.stringify(row.payload) : null,
      row.author.type,
      row.author.id
    ]
  )
  return id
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

  async function api(route: string, body: object) {
    const res = await fetch(`http://${hub}${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-slayzone-caller': 'agent' },
      body: JSON.stringify(body)
    })
    return { status: res.status, body: (await res.json()) as { ok: boolean; error?: string } }
  }

  test('shows notes, replies, todos and stored asks with their answers', async ({
    electronApp,
    mainWindow: page
  }) => {
    const taskId = await openTaskWithLayout(page, projectId, 'Reporting task', LAYOUT, [ACTIVITY])
    const route = `/api/tasks/${taskId}/reports`
    const author = { type: 'agent', id: 'claude-code' }
    const hook = { type: 'hook', id: 'claude-code' }
    // An agent may only post notes: an ask is refused.
    const ask = await api(route, { type: 'ask', text: 'Go on?', author })
    expect(ask.status).toBe(400)

    // From the agent's hooks: a todo and its turn's reply.
    await storeReport(electronApp, {
      taskId,
      type: 'todo',
      text: 'Snapshot tests',
      item: 'snap',
      payload: { state: 'doing', source: 'hook' },
      author: hook
    })
    await storeReport(electronApp, {
      taskId,
      type: 'reply',
      text: 'Fixed the snapshot drift.',
      author: hook
    })
    // History: an ask and its answer, stored before asks were removed.
    const askId = await storeReport(electronApp, {
      taskId,
      type: 'ask',
      text: 'Re-record or pin 26.1?',
      author
    })
    await storeReport(electronApp, {
      taskId,
      type: 'answer',
      text: 'Re-record',
      refId: askId,
      author: { type: 'user', id: null }
    })
    expect((await api(route, { type: 'note', text: 'Root cause found', author })).status).toBe(200)

    const activity = panel(page, ACTIVITY)
    const row = (type: string) =>
      activity.locator(`[data-testid="activity-row"][data-type="${type}"]`)
    await expect(row('note')).toContainText('Root cause found', { timeout: 10_000 })
    await expect(row('reply')).toContainText('Fixed the snapshot drift.')
    await expect(row('reply')).toContainText('Auto')
    await expect(activity.getByTestId('activity-todos')).toContainText('Snapshot tests')
    await expect(row('todo')).toContainText('Snapshot tests · doing')
    await expect(row('ask')).toContainText('Re-record or pin 26.1?')
    await expect(row('answer')).toContainText('Re-record or pin 26.1? → “Re-record”')
  })
})
