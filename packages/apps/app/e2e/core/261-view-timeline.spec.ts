import type { ElectronApplication, Page } from '@playwright/test'
import {
  test,
  expect,
  seed,
  resetApp,
  TEST_PROJECT_PATH,
  cliRoot,
  cliEnv,
  createIsolatedGitRepo
} from '../fixtures/electron'
import { addViewPanel, enableViews } from '../fixtures/views'

// The Timeline view panel (docs/plans/spaces-and-views.md; design "TIMELINE v2"): one lane
// per task with agent activity in the range — running bars from the agents' state history
// (recorded by the hub on every state change), waiting-on-you bars from open asks, marks
// from reports. Range Today / 24 hours / 7 days, kept in the panel's settings. The view's
// project scope applies. An open ask's Answer opens it in an Inbox (here: Needs me).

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
  let askId = ''

  test.beforeAll(async ({ electronApp, mainWindow }) => {
    await resetApp(mainWindow)
    await enableViews(mainWindow)
    hub = cliEnv(await cliRoot(electronApp)).SLAYZONE_HUB_ADDRESS!
    const s = seed(mainWindow)
    const p = await s.createProject({ name: 'Lanes', color: '#3b82f6', path: TEST_PROJECT_PATH })
    projectId = p.id
    runner = (await s.createTask({ projectId, title: 'Runner task', status: 'in_progress' })).id
    asker = (await s.createTask({ projectId, title: 'Asker task', status: 'in_progress' })).id
    finished = (await s.createTask({ projectId, title: 'Finished task', status: 'done' })).id
    const o = await s.createProject({
      name: 'Elsewhere',
      color: '#14b8a6',
      path: createIsolatedGitRepo(`timeline-other-${Date.now()}`)
    })
    otherProjectId = o.id
    other = (await s.createTask({ projectId: o.id, title: 'Other task', status: 'in_progress' })).id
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

    // Reports: an open ask (asked 30 minutes ago) and a note.
    const post = async (task: string, body: object) => {
      const res = await fetch(`http://${hub}/api/tasks/${task}/reports`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-slayzone-caller': 'agent' },
        body: JSON.stringify({ ...body, author: { type: 'agent', id: 'claude-code' } })
      })
      expect(res.status).toBe(200)
      return ((await res.json()) as { data: { report: { id: string } } }).data.report.id
    }
    askId = await post(asker, { type: 'ask', text: 'Re-record the snapshots?' })
    await sql(electronApp, 'UPDATE task_reports SET created_at = ? WHERE id = ?', [ago(30), askId])
    await post(runner, { type: 'note', text: 'Root cause found' })
  })

  test('lanes, bars and marks; range switches; scope; filter; Answer opens the Inbox', async ({
    mainWindow: page
  }) => {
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

    // Today: the asker (waiting on you) first, then the runner (running).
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

    // Answer: this view has no Inbox, so Needs me opens on the ask.
    await lane('Asker task').getByTestId('timeline-answer').click()
    await expect.poll(() => views.activeViewId()).toBe('view-needs-me')
    const inbox = page
      .locator('[data-testid="view-page"][data-view-id="view-needs-me"]')
      .getByTestId('view-inbox-panel')
    await expect(inbox.getByTestId('inbox-card')).toContainText('Re-record the snapshots?', {
      timeout: 15_000
    })
    await expect(inbox.getByTestId('inbox-card')).toContainText('Asker task')
    expect(projectId).toBeTruthy()
  })

  test('Answer with an Inbox in the view shows the ask there', async ({
    electronApp,
    mainWindow: page
  }) => {
    const views = tabStore(page)
    // A second open ask, older, so the Inbox would show it first by itself.
    const res = await fetch(`http://${hub}/api/tasks/${other}/reports`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-slayzone-caller': 'agent' },
      body: JSON.stringify({ type: 'ask', text: 'Unrelated question?' })
    })
    expect(res.status).toBe(200)
    const older = ((await res.json()) as { data: { report: { id: string } } }).data.report.id
    await sql(electronApp, 'UPDATE task_reports SET created_at = ? WHERE id = ?', [ago(90), older])
    const viewId = await views.create('Timeline and Inbox')
    const viewPage = page.locator(`[data-testid="view-page"][data-view-id="${viewId}"]`)
    await expect(viewPage).toBeVisible()
    await addViewPanel(page, viewPage, 'inbox')
    await addViewPanel(page, viewPage, 'timeline')
    const timeline = viewPage.getByTestId('view-timeline-panel')
    const askerLane = timeline.getByTestId('timeline-lane').filter({ hasText: 'Asker task' })
    await askerLane.getByTestId('timeline-answer').click({ timeout: 20_000 })
    expect(await views.activeViewId()).toBe(viewId)
    await expect(viewPage.getByTestId('inbox-card')).toContainText('Re-record the snapshots?')
    expect(askId).toBeTruthy()
  })
})
