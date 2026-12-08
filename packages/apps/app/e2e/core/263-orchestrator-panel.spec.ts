import type { Locator, Page } from '@playwright/test'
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
import { addViewPanel, openViewAddPanel, enableViews } from '../fixtures/views'

// Views, phase 4 (docs/plans/spaces-and-views.md): the Orchestrator panel shows the agent
// of a task you pick (orchestrators first) and opens it; one place shows a task's agent
// at a time. Activity filters by type, project and who, and groups by task or project,
// kept in the panel's settings. The Inbox previews an ask's artifacts and answers by key.
// (The panel's chat itself, and task chips, run against the fake agent: e2e/chat/263.)

interface ViewStore {
  __slayzone_tabStore: {
    getState: () => {
      activeTabIndex: number
      tabs: { type: string; taskId?: string }[]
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

const views = (page: Page) => ({
  create: (name: string) =>
    page.evaluate(
      (n) => (window as unknown as ViewStore).__slayzone_tabStore.getState().createView(n),
      name
    ),
  open: (id: string) =>
    page.evaluate(
      (v) => (window as unknown as ViewStore).__slayzone_tabStore.getState().openView(v),
      id
    ),
  setScope: (id: string, scope: string | null) =>
    page.evaluate(
      ({ v, p }) =>
        (window as unknown as ViewStore).__slayzone_tabStore
          .getState()
          .updateView(v, { projectIds: p ? [p] : [] }),
      { v: id, p: scope }
    ),
  /** The saved settings of the view's one panel of `kind`. */
  settings: (id: string, kind: string) =>
    page.evaluate(
      ({ v, k }) => {
        const s = (window as unknown as ViewStore).__slayzone_tabStore.getState()
        const inst = Object.values(s.views.find((x) => x.id === v)?.layout?.instances ?? {})
        return inst.find((i) => i.kind === k)?.settings ?? null
      },
      { v: id, k: kind }
    ),
  activeTab: () =>
    page.evaluate(() => {
      const s = (window as unknown as ViewStore).__slayzone_tabStore.getState()
      const tab = s.tabs[s.activeTabIndex]
      return { type: tab?.type ?? null, taskId: tab?.taskId ?? null }
    })
})

/** A new view with one panel of `kind` (Add panel): the view and the panel. */
async function viewWith(page: Page, name: string, kind: string) {
  const id = await views(page).create(name)
  const viewPage = page.locator(`[data-testid="view-page"][data-view-id="${id}"]`)
  await expect(viewPage).toBeVisible()
  await addViewPanel(page, viewPage, kind)
  return { id, viewPage }
}

test.describe('Orchestrator panel, Activity filters, Inbox artifacts and keys', () => {
  test.describe.configure({ timeout: 120_000 })
  let hub = ''
  let projectA = ''
  let projectB = ''
  let orchestrator = ''
  let worker = ''
  let other = ''

  test.beforeAll(async ({ electronApp, mainWindow }) => {
    await resetApp(mainWindow)
    await enableViews(mainWindow)
    hub = cliEnv(await cliRoot(electronApp)).SLAYZONE_HUB_ADDRESS!
    const s = seed(mainWindow)
    projectA = (
      await s.createProject({ name: 'Orch A', color: '#f59e0b', path: TEST_PROJECT_PATH })
    ).id
    projectB = (
      await s.createProject({
        name: 'Orch B',
        color: '#14b8a6',
        path: createIsolatedGitRepo(`orch-b-${Date.now()}`)
      })
    ).id
    // A plain shell agent: the panel shows a real agent without starting a provider.
    orchestrator = (
      await s.createTask({
        projectId: projectA,
        title: 'Lead orchestrator',
        status: 'todo',
        agentId: 'terminal'
      })
    ).id
    worker = (await s.createTask({ projectId: projectA, title: 'Worker A', status: 'todo' })).id
    other = (await s.createTask({ projectId: projectB, title: 'Worker B', status: 'todo' })).id
    await s.refreshData()
    expect(
      (await api('PUT', `/api/tasks/${worker}/controller`, { controllerId: orchestrator })).status
    ).toBe(200)
  })

  async function api<T>(method: 'GET' | 'POST' | 'PUT', route: string, body?: object) {
    const res = await fetch(`http://${hub}${route}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-slayzone-caller': 'agent' },
      body: body ? JSON.stringify(body) : undefined
    })
    return { status: res.status, body: (await res.json()) as { ok: boolean; data: T } }
  }

  async function report(taskId: string, body: object): Promise<string> {
    const r = await api<{ report: { id: string } }>('POST', `/api/tasks/${taskId}/reports`, {
      author: { type: 'agent', id: 'claude-code' },
      ...body
    })
    expect(r.status).toBe(200)
    return r.body.data.report.id
  }

  test('⋮ → Add panel lists the Orchestrator under Orchestration', async ({ mainWindow: page }) => {
    const id = await views(page).create('Menu view')
    const viewPage = page.locator(`[data-testid="view-page"][data-view-id="${id}"]`)
    const menu = await openViewAddPanel(page, viewPage)
    await expect(
      menu.getByRole('group', { name: 'Orchestration' }).getByTestId('view-add-orchestrator')
    ).toHaveText('Orchestrator')
    await expect(menu.getByTestId('view-add-inbox')).toHaveText('Inbox')
    // A view of every project offers no project panels.
    await expect(menu.getByTestId('view-add-git')).toHaveCount(0)
    await page.keyboard.press('Escape')
  })

  test('the Orchestrator panel: pick a task (orchestrators first), its agent shows, and it opens', async ({
    mainWindow: page
  }) => {
    const { id, viewPage } = await viewWith(page, 'Orchestrator view', 'orchestrator')
    const panel = viewPage.getByTestId('view-orchestrator-panel')
    await expect(panel).toBeVisible()
    // Nothing picked: the list, orchestrators first.
    const first = panel.locator('[data-testid^="orchestrator-pick-"]').first()
    await expect(first).toHaveAttribute('data-testid', `orchestrator-pick-${orchestrator}`)
    await expect(first).toContainText('controls 1')
    await expect(panel.getByTestId(`orchestrator-pick-${other}`)).toBeVisible()
    await first.click()

    await expect(panel.getByTestId('orchestrator-picker')).toContainText('Lead orchestrator')
    await expect
      .poll(() => views(page).settings(id, 'orchestrator'))
      .toEqual({
        taskId: orchestrator
      })
    // Its real agent panel: the terminal's tab bar, no "shown elsewhere".
    await expect(panel.locator('[data-testid="agent-trigger"]')).toBeVisible({ timeout: 20_000 })
    await expect(panel.getByTestId('agent-shown-elsewhere')).toHaveCount(0)

    // Open the task: its tab takes the agent; the view says where it is.
    await panel.getByTestId('orchestrator-open-task').click()
    await expect.poll(() => views(page).activeTab()).toEqual({ type: 'task', taskId: orchestrator })
    const pane = page.locator(`[data-task-pane-id="${orchestrator}"]:not([inert])`)
    await expect(pane.locator('[data-testid="agent-trigger"]:visible').first()).toBeVisible({
      timeout: 15_000
    })
    await expect(pane.getByTestId('agent-shown-elsewhere')).toHaveCount(0)
    await expect(panel.getByTestId('agent-shown-elsewhere')).toContainText('its task tab')

    // Back to the view: it takes the agent again; the tab says where it is.
    await views(page).open(id)
    await expect(panel.getByTestId('agent-shown-elsewhere')).toHaveCount(0, { timeout: 15_000 })
    await expect(panel.locator('[data-testid="agent-trigger"]')).toBeVisible()
    await expect(
      page.locator(`[data-task-pane-id="${orchestrator}"]`).getByTestId('agent-shown-elsewhere')
    ).toContainText('the Orchestrator panel')

    // Scoped to the other project: the pick offers that project's tasks only.
    await views(page).setScope(id, projectB)
    await panel.getByTestId('orchestrator-picker').click()
    await expect(page.getByTestId(`orchestrator-pick-${other}`)).toBeVisible()
    await expect(page.getByTestId(`orchestrator-pick-${orchestrator}`)).toHaveCount(0)
    await page.keyboard.press('Escape')
    await views(page).setScope(id, null)
  })

  test('Activity: filter by type, project and who; group by task; kept in the panel', async ({
    mainWindow: page
  }) => {
    await report(worker, { type: 'note', text: 'Root cause found' })
    await report(other, { type: 'note', text: 'Other project note' })
    await report(worker, { type: 'todo', text: 'Write the fix', item: 'fix', state: 'doing' })
    const askId = await report(other, { type: 'ask', text: 'Pin the SDK?' })
    expect(
      (
        await api('POST', `/api/tasks/${other}/reports`, {
          type: 'answer',
          ref: askId,
          text: 'Yes',
          author: { type: 'user', id: null }
        })
      ).status
    ).toBe(200)

    const { id, viewPage } = await viewWith(page, 'Activity view', 'activity')
    const activity = viewPage.getByTestId('view-activity-panel')
    const rows = activity.getByTestId('view-activity-row')
    const texts = async () => (await rows.allInnerTexts()).map((t) => t.split('\n').join(' '))
    await expect(rows.filter({ hasText: 'Pin the SDK?' })).toBeVisible({ timeout: 20_000 })
    await expect(activity.getByTestId('view-activity-day').first()).toHaveText(/today/i)
    // Who badges: the agent by its provider's name, you.
    await expect(
      rows.filter({ hasText: 'Root cause found' }).getByTestId('view-activity-who')
    ).toHaveText('Claude')
    await expect(rows.filter({ hasText: '“Yes”' }).getByTestId('view-activity-who')).toHaveText(
      'You'
    )

    const filterBy = async (sub: string, value: string) => {
      await activity.getByTestId('view-activity-filter').click()
      await page.getByTestId(`view-activity-filter-${sub}`).click()
      await page.getByTestId(`view-activity-filter-${sub}-${value}`).click()
      await page.keyboard.press('Escape')
      await page.keyboard.press('Escape')
      // Closed, not still fading out: the next Filter click would only dismiss it.
      await expect(page.getByRole('menu')).toHaveCount(0)
    }

    // Type: notes only.
    await filterBy('type', 'note')
    await expect(rows).toHaveCount(2)
    const notes = await texts()
    expect(notes.some((t) => t.includes('Root cause found'))).toBe(true)
    expect(notes.some((t) => t.includes('Other project note'))).toBe(true)
    await expect(activity.getByTestId('view-activity-filter')).toContainText('1')
    // And project B: its note only.
    await filterBy('project', projectB)
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).toContainText('Other project note')
    await expect
      .poll(() => views(page).settings(id, 'activity'))
      .toEqual({
        filterTypes: ['note'],
        filterProjects: [projectB]
      })

    // Clear; then who: you.
    const clearFilters = async () => {
      await activity.getByTestId('view-activity-filter').click()
      await page.getByTestId('view-activity-filter-clear').click()
      // Clear keeps the menu open: close it before the next menu.
      await page.keyboard.press('Escape')
      await expect(page.getByRole('menu')).toHaveCount(0)
    }
    await clearFilters()
    await expect(rows.filter({ hasText: 'Write the fix' })).toBeVisible()
    await filterBy('who', 'You')
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).toContainText('“Yes”')
    await clearFilters()

    // Group by task: a section per task, the task's name in its header.
    await activity.getByTestId('view-activity-display').click()
    await page.getByTestId('view-activity-group-task').click()
    const groups = activity.getByTestId('view-activity-group')
    await expect(groups.filter({ hasText: 'Worker A' })).toBeVisible()
    await expect(groups.filter({ hasText: 'Worker B' })).toBeVisible()
    await expect(activity.getByTestId('view-activity-day')).toHaveCount(0)
    await expect.poll(() => views(page).settings(id, 'activity')).toEqual({ groupBy: 'task' })

    // The view's project: only its tasks' reports.
    await views(page).setScope(id, projectA)
    await expect(groups.filter({ hasText: 'Worker B' })).toHaveCount(0)
    await expect(groups.filter({ hasText: 'Worker A' })).toBeVisible()
    await views(page).setScope(id, null)
  })

  test('Inbox: previews the artifacts an ask names; keys move, pick and send', async ({
    mainWindow: page
  }) => {
    const s = seed(page)
    const asking = (
      await s.createTask({ projectId: projectA, title: 'Asking with files', status: 'todo' })
    ).id
    await s.createArtifact({
      taskId: asking,
      title: 'snapshot-notes.md',
      content: '# Snapshot notes\n\nThe new rendering shifts text by two pixels.'
    })
    const plan = await s.createArtifact({
      taskId: asking,
      title: 'plan.md',
      content: '# Plan\n\nPin the SDK until after the demo.'
    })
    await s.refreshData()
    const first = await report(asking, {
      type: 'ask',
      text: 'Re-record the snapshots?',
      context: 'Three snapshot tests fail after the SDK bump.',
      options: [
        { title: 'Re-record', description: 'Accept the new rendering.' },
        { title: 'Pin 26.1', description: 'Stay on the old SDK.' }
      ],
      artifacts: ['snapshot-notes.md', plan!.id.slice(0, 8), 'missing.png']
    })
    const second = await report(worker, {
      type: 'ask',
      text: 'Ship tonight?',
      options: [{ title: 'Tonight' }, { title: 'Tomorrow' }]
    })

    const { viewPage } = await viewWith(page, 'Inbox view', 'inbox')
    const inbox = viewPage.getByTestId('view-inbox-panel')
    const row = (q: string): Locator => inbox.getByTestId('inbox-row').filter({ hasText: q })
    await expect(row('Re-record the snapshots?')).toBeVisible({ timeout: 20_000 })
    await row('Re-record the snapshots?').click()

    // Its artifacts: the task's own Artifacts panel (its sidebar too), the first named one
    // open; the named ones as chips that open them.
    const arts = inbox.getByTestId('inbox-artifacts')
    const chips = arts.getByTestId('inbox-artifact-chip')
    await expect(chips).toHaveText(['snapshot-notes.md', 'plan.md', 'missing.png'])
    await expect(arts.getByTestId('artifacts-sidebar')).toBeVisible({ timeout: 20_000 })
    const preview = arts.getByTestId('inbox-artifact-preview')
    await expect(preview).toContainText('The new rendering shifts text by two pixels.', {
      timeout: 20_000
    })
    await chips.nth(1).click()
    await expect(preview).toContainText('Pin the SDK until after the demo.', { timeout: 20_000 })
    await expect(chips.nth(1)).toHaveAttribute('data-active', 'true')
    // Not one of the task's: struck, nothing to open.
    await expect(chips.nth(2)).toBeDisabled()

    // The artifacts have their own card beside the question, not inside it.
    await expect(inbox.getByTestId('inbox-card').getByTestId('inbox-artifacts')).toHaveCount(0)
    await expect(arts).toBeVisible()
    // Keys: from the card, j / k move between asks; ↓ / ↑ move the highlighted option.
    const selected = inbox.locator('[data-testid="inbox-row"][data-selected="true"]')
    const options = inbox.getByTestId('inbox-option')
    await expect(options.first()).toHaveAttribute('data-highlighted', 'true')
    await inbox.getByTestId('inbox-card').locator('.text-lg').click()
    await page.keyboard.press('ArrowDown')
    await expect(options.nth(1)).toHaveAttribute('data-highlighted', 'true')
    await expect(selected).toContainText('Re-record the snapshots?')
    await page.keyboard.press('j')
    await expect(selected).toContainText('Ship tonight?')
    await page.keyboard.press('k')
    await expect(selected).toContainText('Re-record the snapshots?')
    await page.keyboard.press('j')
    await expect(selected).toContainText('Ship tonight?')

    // D opens ✦ Send to agent.
    await page.keyboard.press('d')
    await expect(page.getByText('Send this question to')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByText('Send this question to')).toHaveCount(0)

    // 2 answers with the second option.
    await inbox.getByTestId('inbox-card').locator('.text-lg').click()
    await page.keyboard.press('2')
    await expect(row('Ship tonight?')).toHaveCount(0, { timeout: 15_000 })
    const answered = await api<{ asks: { id: string; answer: { text: string } | null }[] }>(
      'GET',
      `/api/tasks/${worker}/reports`
    )
    expect(answered.body.data.asks.find((a) => a.id === second)?.answer?.text).toBe('Tomorrow')

    // ↗ opens the artifact in the asking task.
    await row('Re-record the snapshots?').click()
    await inbox.getByTestId('inbox-artifact-chip').nth(1).click()
    await inbox.getByTestId('inbox-artifact-open').click()
    await expect.poll(() => views(page).activeTab()).toEqual({ type: 'task', taskId: asking })
    await expect
      .poll(
        async () =>
          (await seed(page).getTasks()).find((t: { id: string }) => t.id === asking)
            ?.active_artifact_id ?? null,
        { timeout: 15_000 }
      )
      .toBe(plan!.id)
    expect(first).toBeTruthy()
  })
  test("Inbox: no artifact named → the task's own; the task's activity beside it; A / C", async ({
    mainWindow: page
  }) => {
    const s = seed(page)
    const asking =
      // A plain shell agent: its chat (C) shows without starting a provider.
      (
        await s.createTask({
          projectId: projectA,
          title: 'Prototype task',
          status: 'todo',
          agentId: 'terminal'
        })
      ).id
    await s.createArtifact({ taskId: asking, title: 'older.md', content: '# Older' })
    const builder = await s.createArtifact({
      taskId: asking,
      title: 'prototypes/sidebar-builder.html',
      content: '<p>The sidebar builder prototype.</p>'
    })
    await s.refreshData()
    await report(asking, { type: 'note', text: 'Built the first prototype' })
    await report(asking, { type: 'todo', text: 'First prototype', item: 'p1', state: 'done' })
    await report(asking, { type: 'todo', text: 'Second prototype', item: 'p2', state: 'doing' })
    await report(asking, {
      type: 'ask',
      text: 'Fix the shared starter file?',
      options: [
        { title: 'Yes', description: 'Fix it in the starter file (sidebar-builder.html)' },
        { title: 'No' }
      ]
    })

    const { id, viewPage } = await viewWith(page, 'Inbox context view', 'inbox')
    const inbox = viewPage.getByTestId('view-inbox-panel')
    const row = inbox.getByTestId('inbox-row').filter({ hasText: 'Fix the shared starter file?' })
    await expect(row).toBeVisible({ timeout: 20_000 })
    await row.click()

    // It names no artifact: the task's own, the one its text mentions first.
    const arts = inbox.getByTestId('inbox-artifacts')
    await expect(arts).toContainText('Task artifacts')
    await expect(arts.getByTestId('inbox-artifact-chip')).toHaveCount(0)
    await expect(arts.getByTestId(`artifact-row-${builder!.id}`)).toBeVisible({ timeout: 20_000 })

    // The question keeps a readable width.
    const question = inbox.getByTestId('inbox-card').locator('.text-lg')
    expect((await question.boundingBox())!.width).toBeLessThanOrEqual(770)

    // Beside it by default: the task's activity.
    const side = inbox.getByTestId('inbox-side')
    await expect(side).toHaveAttribute('data-side', 'activity')
    await expect(inbox.getByTestId('inbox-story')).toContainText('Built the first prototype', {
      timeout: 20_000
    })
    // Its todos, their own card: done of total.
    await expect(inbox.getByTestId('inbox-todos')).toContainText('1/2')
    await expect(inbox.getByTestId('inbox-todos')).toContainText('Second prototype')
    // The queue bar: where this ask is in the list.
    await expect(inbox.getByTestId('inbox-queue')).toContainText(/\d+ of \d+/)

    // C: its chat; A: the activity again; A once more: nothing beside it.
    await question.click()
    await page.keyboard.press('c')
    await expect(side).toHaveAttribute('data-side', 'chat')
    await expect.poll(() => views(page).settings(id, 'inbox')).toEqual({ side: 'chat' })
    await question.click()
    await page.keyboard.press('a')
    await expect(side).toHaveAttribute('data-side', 'activity')
    await expect.poll(() => views(page).settings(id, 'inbox')).toEqual({})
    await page.keyboard.press('a')
    await expect(side).toHaveCount(0)
    await expect.poll(() => views(page).settings(id, 'inbox')).toEqual({ side: 'none' })
    await inbox.getByTestId('inbox-activity-toggle').click()
    await expect(side).toHaveAttribute('data-side', 'activity')

    // L: the list of questions hides (the card stays); L again shows it.
    await question.click()
    await page.keyboard.press('l')
    await expect(row).toHaveCount(0)
    await expect(inbox.getByTestId('inbox-card')).toBeVisible()
    await expect.poll(() => views(page).settings(id, 'inbox')).toEqual({ list: false })
    await page.keyboard.press('l')
    await expect(row).toBeVisible()
    await expect.poll(() => views(page).settings(id, 'inbox')).toEqual({})

    // The one its text mentions is the open file: ↗ opens it in the task.
    await inbox.getByTestId('inbox-artifact-open').click()
    await expect
      .poll(
        async () =>
          (await seed(page).getTasks()).find((t: { id: string }) => t.id === asking)
            ?.active_artifact_id ?? null,
        { timeout: 15_000 }
      )
      .toBe(builder!.id)
  })
})
