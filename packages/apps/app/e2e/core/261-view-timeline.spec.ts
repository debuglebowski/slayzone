import type { ElectronApplication, Page } from '@playwright/test'
import {
  test,
  expect,
  seed,
  resetApp,
  TEST_PROJECT_PATH,
  cliRoot,
  cliEnv,
  createIsolatedGitRepo,
  openTaskById
} from '../fixtures/electron'
import { addViewPanel, enableViews } from '../fixtures/views'
import { getMainSessionId, waitForPtySession } from '../fixtures/terminal'

// The Timeline view panel (docs/plans/spaces-and-views.md; design "TIMELINE v2"): one lane
// per task with agent activity in the range — running bars from the agents' state history
// (recorded by the hub on every state change), a waiting-on-you bar while the task is in
// Needs you (by the Needs you rules: In progress, its main agent stopped), marks from
// reports. Range Today / 24 hours / 7 days, kept in the panel's settings. The view's project scope applies.

interface ViewStore {
  __slayzone_tabStore: {
    getState: () => {
      activeViewId: string | null
      views: {
        id: string
        layout: {
          instances: Record<string, { kind: string; settings: Record<string, unknown> }>
        } | null
      }[]
      createView: (name?: string) => string
      openView: (id: string | null) => void
      updateView: (id: string, patch: { projectIds: string[] }) => void
    }
    setState: (s: object) => void
  }
}
const tabStore = (page: Page) => ({
  create: (name: string) =>
    page.evaluate(
      (n) => (window as unknown as ViewStore).__slayzone_tabStore.getState().createView(n),
      name
    ),
  setScope: (id: string, scope: string | null) =>
    page.evaluate(
      ({ v, p }) =>
        (window as unknown as ViewStore).__slayzone_tabStore
          .getState()
          .updateView(v, { projectIds: p ? [p] : [] }),
      { v: id, p: scope }
    ),
  activeViewId: () =>
    page.evaluate(
      () => (window as unknown as ViewStore).__slayzone_tabStore.getState().activeViewId
    ),
  timelineSettings: (id: string) =>
    page.evaluate((v) => {
      const s = (window as unknown as ViewStore).__slayzone_tabStore.getState()
      const layout = s.views.find((x) => x.id === v)?.layout
      return Object.values(layout?.instances ?? {}).find((i) => i.kind === 'timeline')?.settings
    }, id)
})

/** The app hub's database (E2E-gated `__db` forwarder). */
const sql = (app: ElectronApplication, query: string, params: unknown[] = []) =>
  app.evaluate(
    async ({}, { q, p }) => {
      const db = (globalThis as Record<string, unknown>).__db as {
        run: (sql: string, params?: unknown[]) => Promise<unknown>
      }
      await db.run(q, p)
    },
    { q: query, p: params }
  )

/**
 * `min` minutes ago, kept within today: the Today range starts at midnight, so shortly
 * after it the minutes are scaled down (order kept) to fall between midnight and now.
 */
const ago = (min: number): string => {
  const now = Date.now()
  const midnight = new Date(now).setHours(0, 0, 0, 0)
  const sinceMidnight = (now - midnight) / 60_000
  const scale = Math.min(1, Math.max(sinceMidnight - 1, 1) / 60)
  return new Date(now - min * scale * 60_000).toISOString()
}
const daysAgo = (days: number, hour: number): string => {
  const d = new Date()
  d.setDate(d.getDate() - days)
  d.setHours(hour, 0, 0, 0)
  return d.toISOString()
}

test.describe('View: Timeline', () => {
  test.describe.configure({ timeout: 120_000 })
  let hub = ''
  let projectId = ''
  let otherProjectId = ''
  let runner = ''
  let asker = ''
  let finished = ''
  let other = ''

  test.beforeAll(async ({ electronApp, mainWindow }) => {
    await resetApp(mainWindow)
    await enableViews(mainWindow)
    hub = cliEnv(await cliRoot(electronApp)).SLAYZONE_HUB_ADDRESS!
    const s = seed(mainWindow)
    const p = await s.createProject({ name: 'Lanes', color: '#3b82f6', path: TEST_PROJECT_PATH })
    projectId = p.id
    // In Todo: its agent's run below is the hub's alone (a state change, no session in this
    // window), so this window would count it stopped — In progress, it would need you.
    runner = (await s.createTask({ projectId, title: 'Runner task', status: 'todo' })).id
    // A plain shell agent: its main session settles at `idle` (a stopped agent).
    asker = (
      await s.createTask({
        projectId,
        title: 'Asker task',
        status: 'in_progress',
        agentId: 'terminal'
      })
    ).id
    finished = (await s.createTask({ projectId, title: 'Finished task', status: 'done' })).id
    const o = await s.createProject({
      name: 'Elsewhere',
      color: '#14b8a6',
      path: createIsolatedGitRepo(`timeline-other-${Date.now()}`)
    })
    otherProjectId = o.id
    // In Todo: its agent ran earlier and stopped; outside the Needs you rules, it waits on
    // no one.
    other = (await s.createTask({ projectId: o.id, title: 'Other task', status: 'todo' })).id
    await s.refreshData()
    await mainWindow.evaluate(() =>
      (window as unknown as ViewStore).__slayzone_tabStore.setState({ sidebarView: 'tree' })
    )

    // History: what the hub recorded of each agent's state.
    const span = (task: string, state: string, from: string, to: string | null) =>
      sql(
        electronApp,
        'INSERT INTO task_agent_states (id, task_id, tab_id, state, started_at, ended_at) VALUES (?, ?, ?, ?, ?, ?)',
        [crypto.randomUUID(), task, task, state, from, to]
      )
    await span(runner, 'running', ago(50), ago(20))
    await span(asker, 'running', ago(45), ago(30))
    await span(finished, 'running', daysAgo(2, 9), daysAgo(2, 10))
    await span(other, 'running', ago(40), ago(35))
    // The runner's agent is running now: a live state change, recorded by the hub itself.
    await electronApp.evaluate(
      async ({}, sid) =>
        (
          (globalThis as Record<string, unknown>).__notifyPtyState as (
            s: string,
            n: string,
            p: string
          ) => Promise<unknown>
        )(sid, 'running', 'idle'),
      `${runner}:${runner}`
    )
    await expect
      .poll(
        async () =>
          (
            await mainWindow.evaluate(
              (id) =>
                (
                  window as unknown as {
                    getTrpcVanillaClient: () => {
                      timeline: {
                        lanes: {
                          query: (
                            i: object
                          ) => Promise<{ taskId: string; spans: { endedAt: string | null }[] }[]>
                        }
                      }
                    }
                  }
                )
                  .getTrpcVanillaClient()
                  .timeline.lanes.query({ since: new Date(Date.now() - 3_600_000).toISOString() })
                  .then((rows) => rows.find((r) => r.taskId === id)?.spans ?? []),
              runner
            )
          ).filter((s) => s.endedAt === null).length
      )
      .toBe(1)

    // The asker's agent stopped 30 minutes ago, In progress: it needs you (the Needs you
    // rules), unread since then.
    await openTaskById(mainWindow, asker)
    await waitForPtySession(mainWindow, getMainSessionId(asker))
    await expect
      .poll(() =>
        mainWindow.evaluate(
          (id) =>
            (
              window as unknown as {
                __slayzone_terminalStateStore: {
                  getState: () => { byId: Record<string, string> }
                }
              }
            ).__slayzone_terminalStateStore.getState().byId[id],
          getMainSessionId(asker)
        )
      )
      .toBe('idle')
    await s.updateTask({ id: asker, needsAttention: true })
    const stoppedAt = Date.parse(ago(30))
    await sql(
      electronApp,
      'UPDATE tasks SET needs_attention_at = ?, agent_state_at = ? WHERE id = ?',
      [stoppedAt, stoppedAt, asker]
    )
    await s.refreshData()

    // A note on the runner.
    const res = await fetch(`http://${hub}/api/tasks/${runner}/reports`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-slayzone-caller': 'agent' },
      body: JSON.stringify({
        type: 'note',
        text: 'Root cause found',
        author: { type: 'agent', id: 'claude-code' }
      })
    })
    expect(res.status).toBe(200)
  })

  test('lanes, bars and marks; range switches; scope; filter', async ({ mainWindow: page }) => {
    const views = tabStore(page)
    const viewId = await views.create('Waiting on me')
    const viewPage = page.locator(`[data-testid="view-page"][data-view-id="${viewId}"]`)
    await expect(viewPage).toBeVisible()
    await addViewPanel(page, viewPage, 'timeline')
    const timeline = viewPage.getByTestId('view-timeline-panel')
    await expect(timeline).toBeVisible()
    const lane = (title: string) =>
      timeline.getByTestId('timeline-lane').filter({
        has: page.getByTestId('timeline-lane-title').getByText(title, { exact: true })
      })

    // Today: the asker (needs you) first, then the runner (running).
    await expect(lane('Asker task')).toHaveAttribute('data-state', 'wait', { timeout: 20_000 })
    await expect(lane('Runner task')).toHaveAttribute('data-state', 'run')
    await expect(lane('Other task')).toHaveAttribute('data-state', 'idle')
    await expect(lane('Finished task')).toHaveCount(0)
    await expect(timeline.getByTestId('timeline-lane-title').first()).toHaveText('Asker task')
    await expect(
      lane('Asker task').locator('[data-testid="timeline-bar"][data-kind="wait"][data-open]')
    ).toHaveCount(1)
    await expect(
      lane('Runner task').locator('[data-testid="timeline-bar"][data-kind="run"][data-open]')
    ).toHaveCount(1)
    await expect(
      lane('Runner task').locator('[data-testid="timeline-mark"][data-kind="note"]')
    ).toHaveAttribute('title', /Root cause found/)
    await expect(timeline.getByTestId('timeline-waiting-now')).not.toHaveText('0m')
    await expect(timeline.getByTestId('timeline-agent-time')).not.toHaveText('0m')

    // 7 days: the task done two days ago shows, with done bars; the choice is kept.
    await timeline.getByTestId('timeline-range').click()
    await page.getByTestId('timeline-range-7d').click()
    await expect(timeline.getByTestId('timeline-range')).toContainText('7 days')
    await expect(lane('Finished task')).toHaveAttribute('data-state', 'done', { timeout: 15_000 })
    await expect(
      lane('Finished task').locator('[data-testid="timeline-bar"][data-kind="done"]')
    ).toHaveCount(1)
    await expect(timeline.getByTestId('timeline-axis')).toContainText('Today')
    await expect.poll(() => views.timelineSettings(viewId)).toMatchObject({ range: '7d' })

    // Filter by state: only who waits on you.
    await timeline.getByTestId('timeline-filter').click()
    await page
      .getByTestId('timeline-filter-states')
      .getByRole('button', { name: 'Waiting on you' })
      .click()
    await page.keyboard.press('Escape')
    await expect(timeline.getByTestId('timeline-lane')).toHaveCount(1)
    await expect(lane('Asker task')).toBeVisible()
    await expect.poll(() => views.timelineSettings(viewId)).toMatchObject({ states: ['wait'] })
    await timeline.getByTestId('timeline-filter').click()
    await page.getByRole('button', { name: 'Clear filters' }).click()
    await page.keyboard.press('Escape')
    await expect(timeline.getByTestId('timeline-lane')).toHaveCount(4)

    // The view's project: only its tasks.
    await views.setScope(viewId, otherProjectId)
    await expect(timeline.getByTestId('timeline-lane')).toHaveCount(1, { timeout: 15_000 })
    await expect(lane('Other task')).toBeVisible()
    await views.setScope(viewId, null)
    await expect(timeline.getByTestId('timeline-lane')).toHaveCount(4, { timeout: 15_000 })

    expect(projectId).toBeTruthy()
  })
})
