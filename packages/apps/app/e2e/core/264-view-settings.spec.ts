import fs from 'node:fs'
import path from 'node:path'
import type { Locator, Page } from '@playwright/test'
import {
  test,
  expect,
  seed,
  resetApp,
  TEST_PROJECT_PATH,
  cliRoot,
  cliEnv,
  createIsolatedGitRepo,
  openSettingsRoute,
  closeSettingsView,
  openTaskById
} from '../fixtures/electron'
import { addViewPanel, configureViewFromMenu, enableViews } from '../fixtures/views'
import { getMainSessionId, waitForPtySession } from '../fixtures/terminal'

// View settings (docs/plans/spaces-and-views.md, "Views"): Configure view sets a view's
// name, icon, projects, task filters, sidebar badge, notifications and phone listing,
// live. The task filters narrow every panel; the badge counts the view's tasks in the
// sidebar (by default those in Needs you: by the Needs you rules, a task in a started
// column whose main agent isn't working); a task entering Needs you notifies through a view that wants it; a project's home button
// opens its dashboard.

interface ViewLike {
  id: string
  name: string
  projectIds: string[]
  taskFilters: string[]
  badge: string
  notify: string
  phone: boolean
}

interface Store {
  __slayzone_tabStore: {
    getState: () => {
      activeViewId: string | null
      views: ViewLike[]
      openView: (id: string | null) => void
      createView: (name?: string) => string
      applySpace: (id: string) => void
      updateView: (id: string, patch: Partial<ViewLike>) => void
    }
    setState: (s: object) => void
  }
}

const state = (page: Page) =>
  page.evaluate(() => {
    const s = (window as unknown as Store).__slayzone_tabStore.getState()
    return { activeViewId: s.activeViewId, views: s.views }
  })
const viewOf = async (page: Page, id: string) =>
  (await state(page)).views.find((v) => v.id === id) ?? null
const sidebarRow = (page: Page, id: string) =>
  page.locator(`[data-testid="sidebar-view-row"][data-view-id="${id}"]`)
const viewPage = (page: Page, id: string) =>
  page.locator(`[data-testid="view-page"][data-view-id="${id}"]`)
const radio = (dialog: Locator, group: string, option: string) =>
  dialog.getByRole('radiogroup', { name: group }).getByRole('radio', { name: option })
/** Configure view's pickers: icon (a popover), projects and tasks (lists to tick). */
const pickIcon = async (dialog: Locator, icon: string) => {
  await dialog.getByTestId('view-config-icon').click()
  await dialog
    .page()
    .getByRole('radiogroup', { name: 'Icon' })
    .getByRole('radio', { name: icon })
    .click()
  await expect(dialog.page().locator('[data-slot="popover-content"]')).toHaveCount(0)
}
/** Tick (or untick) each option of a list by id (`all` clears it), then close the list. */
const pick = async (dialog: Locator, list: 'projects' | 'tasks', ids: string[]) => {
  const page = dialog.page()
  await dialog.getByTestId(`view-config-${list}`).click()
  const item = list === 'projects' ? 'view-config-project' : 'view-config-task-filter'
  for (const id of ids) await page.locator(`[data-testid="${item}"][data-pick="${id}"]`).click()
  // The list stays open while ticking; Escape closes it, not the dialog. Gone, not just
  // closing: a popover still animating out is the top layer, so it would take the
  // Escape meant for the dialog.
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-slot="popover-content"]')).toHaveCount(0)
  await expect(dialog).toBeVisible()
}

test.describe('View settings', () => {
  test.describe.configure({ timeout: 90_000 })
  let hub = ''
  let alpha = ''
  let beta = ''
  let betaPath = ''
  let alphaWaits = ''
  let alphaBug = ''
  let betaWaits = ''

  test.beforeAll(async ({ electronApp, mainWindow }) => {
    await resetApp(mainWindow)
    await enableViews(mainWindow)
    hub = cliEnv(await cliRoot(electronApp)).SLAYZONE_HUB_ADDRESS!
    expect(hub).toBeTruthy()
    const s = seed(mainWindow)
    alpha = (await s.createProject({ name: 'Alpha', color: '#a855f7', path: TEST_PROJECT_PATH })).id
    beta = (
      await s.createProject({
        name: 'Beta',
        color: '#14b8a6',
        path: (betaPath = createIsolatedGitRepo(`view-settings-${Date.now()}`))
      })
    ).id
    // Plain shell agents: each main session settles at `idle` (a stopped agent).
    const agentTask = async (projectId: string, title: string) =>
      (await s.createTask({ projectId, title, status: 'todo', agentId: 'terminal' })).id
    alphaWaits = await agentTask(alpha, 'Alpha waits')
    alphaBug = await agentTask(alpha, 'Alpha bug')
    await s.createTask({ projectId: alpha, title: 'Alpha review', status: 'review' })
    betaWaits = await agentTask(beta, 'Beta waits')
    const bug = await s.createTag({ name: 'bug', projectId: alpha })
    await s.setTagsForTask(alphaBug, [bug.id])
    // Starred: Today's project tree shows them without open tabs.
    await mainWindow.evaluate(
      async (ids) => {
        const c = window.getTrpcVanillaClient()
        for (const id of ids) await c.projects.update.mutate({ id, starred: true })
      },
      [alpha, beta]
    )
    await s.refreshData()
    // Their agents stopped. Alpha waits and Beta waits go In progress: they need you (the
    // Needs you rules). Alpha bug stays in Todo: it does not. Alpha review needs you too:
    // in a started column with no agent at all.
    for (const id of [alphaWaits, alphaBug, betaWaits]) {
      await openTaskById(mainWindow, id)
      await waitForPtySession(mainWindow, getMainSessionId(id))
      await expect
        .poll(() =>
          mainWindow.evaluate(
            (sid) =>
              (
                window as unknown as {
                  __slayzone_terminalStateStore: {
                    getState: () => { byId: Record<string, string> }
                  }
                }
              ).__slayzone_terminalStateStore.getState().byId[sid],
            getMainSessionId(id)
          )
        )
        .toBe('idle')
    }
    for (const id of [alphaWaits, betaWaits]) await s.updateTask({ id, status: 'in_progress' })
    // What their agents reported.
    for (const [taskId, text] of [
      [alphaWaits, 'Alpha: halfway there'],
      [betaWaits, 'Beta: halfway there']
    ])
      expect((await note(taskId, text)).status).toBe(200)
    await s.refreshData()
    await mainWindow.evaluate(() => {
      const store = (window as unknown as Store).__slayzone_tabStore
      // Spaces are off by default (experimental); this spec uses them.
      store.setState({ sidebarView: 'tree', spacesEnabled: true })
      store.getState().applySpace('today')
    })
  })

  async function api<T>(method: 'GET' | 'POST', route: string, body?: object) {
    const res = await fetch(`http://${hub}${route}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-slayzone-caller': 'agent' },
      body: body ? JSON.stringify(body) : undefined
    })
    return { status: res.status, body: (await res.json()) as { ok: boolean; data: T } }
  }
  const note = (taskId: string, text: string) =>
    api('POST', `/api/tasks/${taskId}/reports`, {
      type: 'note',
      text,
      author: { type: 'agent', id: 'claude-code' }
    })

  test('configure a view: name, projects and task filters narrow its panels; the badge counts them', async ({
    mainWindow: page
  }) => {
    // ＋ makes a view and opens its settings, name ready to type.
    await page.getByTestId('sidebar-new-view').click()
    const dialog = page.getByTestId('view-config')
    await expect(dialog).toBeVisible()
    const id = (await state(page)).activeViewId!
    expect(id).toBeTruthy()
    await expect(dialog.getByTestId('view-config-name')).toBeFocused()
    await dialog.getByTestId('view-config-name').fill('Triage')
    // Live: the view page and the sidebar follow while typing.
    await expect(viewPage(page, id).getByTestId('view-title')).toHaveText('Triage')
    await expect(sidebarRow(page, id)).toContainText('Triage')
    await pickIcon(dialog, 'bug')
    expect(await viewOf(page, id)).toMatchObject({
      name: 'Triage',
      projectIds: [],
      taskFilters: [],
      badge: 'needs'
    })
    await dialog.getByTestId('view-config-done').click()
    await expect(dialog).toHaveCount(0)

    // A Tasks panel and an Activity: every project's tasks and reports.
    const view = viewPage(page, id)
    await addViewPanel(page, view, 'tasks')
    const board = view.getByTestId('view-tasks-panel')
    const card = (taskId: string) => board.locator(`[data-task-id="${taskId}"]`)
    await expect(card(betaWaits)).toBeVisible({ timeout: 20_000 })
    await expect(card(alphaWaits)).toBeVisible()
    await addViewPanel(page, view, 'activity')
    const activity = view.getByTestId('view-activity-panel').getByTestId('view-activity-row')
    await expect(activity.filter({ hasText: 'Beta waits' })).toHaveCount(1, { timeout: 20_000 })
    // Badge (Needs you): both waiting tasks, and the one in review.
    const badge = sidebarRow(page, id).getByTestId('sidebar-view-badge')
    await expect(badge).toHaveText('3', { timeout: 20_000 })

    // One project: its tasks only, in every panel and in the badge.
    await configureViewFromMenu(view)
    await expect(dialog).toBeVisible()
    await pick(dialog, 'projects', [alpha])
    await expect(card(betaWaits)).toHaveCount(0)
    await expect(card(alphaWaits)).toBeVisible()
    await expect(activity.filter({ hasText: 'Beta waits' })).toHaveCount(0)
    await expect(activity.filter({ hasText: 'Alpha waits' })).toHaveCount(1)
    await expect(badge).toHaveText('2')
    await expect(dialog.getByTestId('view-config-projects')).toHaveText('Alpha')
    // Several projects: both their tasks; then one again.
    await pick(dialog, 'projects', [beta])
    await expect(card(betaWaits)).toBeVisible()
    await expect(badge).toHaveText('3')
    await expect(dialog.getByTestId('view-config-projects')).toHaveText('Alpha, Beta')
    expect((await viewOf(page, id))?.projectIds).toEqual([alpha, beta])
    await pick(dialog, 'projects', [beta])
    await expect(card(betaWaits)).toHaveCount(0)
    await expect(badge).toHaveText('2')

    // Tasks › Bugs: the bug only, and it does not need you; the header says what the
    // view shows.
    await pick(dialog, 'tasks', ['bugs'])
    await expect(card(alphaWaits)).toHaveCount(0)
    await expect(card(alphaBug)).toBeVisible()
    await expect(view.getByTestId('view-show-chip')).toHaveText('Bugs')
    await expect(badge).toHaveText('0')
    // All tasks counts the view's open tasks: the one bug.
    await radio(dialog, 'Sidebar badge', 'All tasks').click()
    await expect(badge).toHaveText('1')
    // Several filters: a task that passes any one (the bug, the one in review).
    await pick(dialog, 'tasks', ['review'])
    await expect(badge).toHaveText('2')
    await expect(view.getByTestId('view-show-chip')).toHaveText('In review · Bugs')
    await expect(dialog.getByTestId('view-config-tasks')).toHaveText('In review, Bugs')
    // All tasks clears them.
    await pick(dialog, 'tasks', ['all'])
    await expect(badge).toHaveText('3')
    await expect(view.getByTestId('view-show-chip')).toHaveCount(0)
    // Needs me: the waiting task and the one in review.
    await pick(dialog, 'tasks', ['needs'])
    await expect(card(alphaWaits)).toBeVisible()
    await expect(card(alphaBug)).toHaveCount(0)
    await expect(badge).toHaveText('2')
    // Every project again.
    await pick(dialog, 'projects', ['all'])
    await expect(card(betaWaits)).toBeVisible()
    await expect(badge).toHaveText('3')
    await radio(dialog, 'Sidebar badge', 'Off').click()
    await expect(badge).toHaveCount(0)

    // Notifications and the phone are stored for their readers.
    await radio(dialog, 'Notify me', 'Everything').click()
    await dialog.getByRole('switch', { name: 'On the phone' }).click()
    expect(await viewOf(page, id)).toMatchObject({
      name: 'Triage',
      projectIds: [],
      taskFilters: ['needs'],
      badge: 'off',
      notify: 'all',
      phone: true
    })
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  })

  test('duplicate and delete from Configure view; ⋯ in the sidebar opens it', async ({
    mainWindow: page
  }) => {
    // A view of its own (the store's create, as ＋ does), with settings to copy.
    const id = await page.evaluate(() => {
      const s = (window as unknown as Store).__slayzone_tabStore.getState()
      const v = s.createView('Copied')
      s.updateView(v, { taskFilters: ['bugs'], badge: 'all', notify: 'all', phone: true })
      return v
    })
    // ⋯ on the row shows the view and opens its settings.
    await page.evaluate(() =>
      (window as unknown as Store).__slayzone_tabStore.getState().openView('view-overview')
    )
    await sidebarRow(page, id).hover()
    await sidebarRow(page, id).getByTestId('sidebar-view-configure').click()
    const dialog = page.getByTestId('view-config')
    await expect(dialog).toBeVisible()
    expect((await state(page)).activeViewId).toBe(id)
    await expect(dialog.getByTestId('view-config-name')).toHaveValue('Copied')

    // Duplicate: the copy, next to it, with the same settings, is shown and configured.
    const before = (await state(page)).views.length
    await dialog.getByTestId('view-config-more').click()
    await page.getByTestId('view-config-duplicate').click()
    await expect.poll(async () => (await state(page)).views.length).toBe(before + 1)
    const after = await state(page)
    const at = after.views.findIndex((v) => v.id === id)
    const copy = after.views[at + 1]
    expect(copy.name).toBe('Copied copy')
    expect(after.activeViewId).toBe(copy.id)
    expect(copy).toMatchObject({ taskFilters: ['bugs'], badge: 'all', notify: 'all', phone: true })
    await expect(viewPage(page, copy.id)).toBeVisible()
    // The view it came from is gone from the Home tab: one view page at a time.
    await expect(page.getByTestId('view-page')).toHaveCount(1)
    await expect(dialog.getByTestId('view-config-name')).toHaveValue('Copied copy')

    // Delete: gone from the sidebar and the Home tab.
    await dialog.getByTestId('view-config-more').click()
    await page.getByTestId('view-config-delete').click()
    // It owns artifacts on the hub, so deleting it asks first.
    await page.getByTestId('view-delete-confirm').click()
    await expect(dialog).toHaveCount(0)
    await expect(sidebarRow(page, copy.id)).toHaveCount(0)
    const end = await state(page)
    expect(end.views.map((v) => v.id)).not.toContain(copy.id)
    expect(end.views.map((v) => v.id)).toContain(id)
    expect(end.activeViewId).toBeNull()
  })

  test('Settings › Views: every view; one opens its settings in place', async ({
    mainWindow: page
  }) => {
    const id = await page.evaluate(() =>
      (window as unknown as Store).__slayzone_tabStore.getState().createView('From settings')
    )
    await openSettingsRoute(page, 'views')
    await expect(page.getByTestId('settings-nav-views')).toBeVisible()
    const row = page.locator(`[data-testid="settings-view-row"][data-view-id="${id}"]`)
    await expect(row.getByTestId('settings-view-name')).toHaveText('From settings')
    await expect(row).toContainText('All projects · All tasks')
    // Its settings open in the row, the Configure view form; changes apply at once.
    await row.getByTestId('settings-view-open').click()
    await row.getByTestId('view-config-name').fill('Triage desk')
    await pick(row, 'projects', [alpha, beta])
    await pick(row, 'tasks', ['bugs'])
    expect(await viewOf(page, id)).toMatchObject({
      name: 'Triage desk',
      projectIds: [alpha, beta],
      taskFilters: ['bugs']
    })
    await row.getByTestId('view-config-done').click()
    await expect(row.getByTestId('view-config-name')).toHaveCount(0)
    await expect(row.getByTestId('settings-view-name')).toHaveText('Triage desk')
    await expect(row).toContainText('Alpha, Beta · Bugs')
    await closeSettingsView(page)
    await expect(sidebarRow(page, id)).toContainText('Triage desk')
  })

  test("a project's home button opens its dashboard, kept on the project, never a view", async ({
    mainWindow: page
  }) => {
    const dashboardId = `dashboard:${beta}`
    const viewsBefore = (await state(page)).views.map((v) => v.id)
    const savedLayout = () =>
      page.evaluate(async (id) => {
        const projects = await window.getTrpcVanillaClient().projects.list.query()
        const config = projects.find((p) => p.id === id)?.dashboard_config ?? null
        return config ? JSON.stringify(config.layout) : null
      }, beta)
    const home = page.getByRole('button', { name: 'Open Beta home' })
    await expect(home).toBeVisible()
    await home.click()
    await expect.poll(async () => (await state(page)).activeViewId).toBe(dashboardId)
    // Not added to the views list, nor listed in the sidebar's Views.
    expect((await state(page)).views.map((v) => v.id)).toEqual(viewsBefore)
    await expect(sidebarRow(page, dashboardId)).toHaveCount(0)
    const view = viewPage(page, dashboardId)
    await expect(view).toBeVisible()
    await expect(view.getByTestId('view-title')).toHaveText('Beta')
    await expect(home).toHaveAttribute('aria-pressed', 'true')
    // Like a task: the board alone, and a header toggle per panel (Editor, Git,
    // Processes, Automations hidden until toggled on, each in a column of its own).
    const toggles = view.getByTestId('panel-toggles').locator('[data-panel-toggle]')
    await expect(toggles).toHaveCount(5)
    await expect(toggles.nth(0)).toHaveAttribute('aria-pressed', 'true')
    for (const i of [1, 2, 3, 4])
      await expect(toggles.nth(i)).toHaveAttribute('aria-pressed', 'false')
    const board = view.getByTestId('view-tasks-panel')
    await expect(board).toBeVisible()
    // The board alone is the page, as the project Home showed it: no card around it.
    const border = (): Promise<string> =>
      board.evaluate((el) => getComputedStyle(el).borderTopWidth)
    await expect.poll(border).toBe('0px')
    // Its Filter and Display in the title row, beside the project's Home controls; no
    // header row of its own.
    const slot = view.getByTestId('view-toolbar-slot')
    await expect(slot.getByRole('button', { name: 'Filter' })).toBeVisible()
    await expect(slot.getByRole('button', { name: 'Display' })).toBeVisible()
    await expect(board.locator('[data-panel-header]')).toHaveCount(0)
    await expect(view.getByTestId('view-toolbar-dot')).toBeVisible()
    // Its columns on a panel's surface (alone, nothing to stand out from).
    const columnBg = (): Promise<string> =>
      board
        .locator('[data-kanban-column-body]')
        .first()
        .evaluate((el) => getComputedStyle(el).backgroundColor)
    const aloneColumnBg = await columnBg()
    await expect(view.getByRole('button', { name: 'Lock' })).toBeVisible()
    // No temporary tasks here (the sidebar lists them); nothing to configure: its layout
    // resets instead.
    await view.getByTestId('view-menu').click()
    await expect(page.getByTestId('view-reset-layout')).toBeVisible()
    await expect(page.getByTestId('view-configure')).toHaveCount(0)
    await expect(page.getByTestId('view-temporary-tasks')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(view.getByTestId('view-project-git')).toHaveCount(0)
    await view.locator('[data-panel-toggle="git:00000001"]').click()
    await expect(view.getByTestId('view-project-git')).toBeVisible()
    // Saved on the project (shared by its members), not in this user's views.
    await expect.poll(savedLayout).not.toBeNull()
    // Beside the board, not instead of it; the board is a panel in its card again.
    await expect(board).toBeVisible()
    await expect.poll(border).toBe('1px')
    await expect(slot.getByRole('button')).toHaveCount(0)
    await expect(view.getByTestId('view-toolbar-dot')).toBeHidden()
    // In its card (the panel surface), the columns a step above it.
    const cardBg = await board.evaluate((el) => getComputedStyle(el).backgroundColor)
    expect(cardBg).toBe(aloneColumnBg)
    await expect.poll(columnBg).not.toBe(aloneColumnBg)
    await expect(board.locator('[data-panel-header]')).toBeVisible()
    await view.locator('[data-panel-toggle="git:00000001"]').click()
    await expect(view.getByTestId('view-project-git')).toBeHidden()
    await expect.poll(border).toBe('0px')
    await expect(slot.getByRole('button', { name: 'Filter' })).toBeVisible()
    // The project's Home shortcuts: ⌘G shows Git, again hides it; ⌘E the Editor.
    const gitToggle = view.locator('[data-panel-toggle="git:00000001"]')
    const editorToggle = view.locator('[data-panel-toggle="editor:00000001"]')
    await page.keyboard.press('Meta+g')
    await expect(gitToggle).toHaveAttribute('aria-pressed', 'true')
    await expect(view.getByTestId('view-project-git')).toBeVisible()
    // ⌘⇧G: Git on its Diff (changes) tab; ⌘G switches it to General, then hides it.
    const gitPanel = view.getByTestId('view-project-git')
    await page.keyboard.press('Meta+Shift+g')
    await expect(gitPanel.getByRole('button', { name: /^Diff/ })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    await page.keyboard.press('Meta+g')
    await expect(gitPanel.getByRole('button', { name: /^General/ })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    await expect(gitToggle).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('Meta+g')
    await expect(gitToggle).toHaveAttribute('aria-pressed', 'false')
    await page.keyboard.press('Meta+e')
    await expect(editorToggle).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('Meta+e')
    await expect(editorToggle).toHaveAttribute('aria-pressed', 'false')
    // Search (⌘K) lists the project's files; one picked opens in the dashboard's Editor.
    fs.writeFileSync(path.join(betaPath, 'dash-search.ts'), 'export const x = 1\n')
    await page.keyboard.press('Meta+k')
    const search = page.getByPlaceholder('Search files, folders, commands, projects, and tasks...')
    await search.fill('dash-search')
    await page.locator('[cmdk-item]').filter({ hasText: 'dash-search.ts' }).first().click()
    await expect(editorToggle).toHaveAttribute('aria-pressed', 'true')
    await expect(view.getByTestId('view-project-editor').locator('.cm-content')).toContainText(
      'export const x = 1'
    )
    await page.keyboard.press('Meta+e')
    await expect(editorToggle).toHaveAttribute('aria-pressed', 'false')
    // Reset layout: the board alone again, and nothing saved on the project.
    await gitToggle.click()
    await expect(gitToggle).toHaveAttribute('aria-pressed', 'true')
    await view.getByTestId('view-menu').click()
    await page.getByTestId('view-reset-layout').click()
    await expect(view.locator('[data-panel-toggle="git:00000001"]')).toHaveAttribute(
      'aria-pressed',
      'false'
    )
    await expect.poll(savedLayout).toBeNull()

    // Another view: the home button is off. Again: the dashboard.
    await sidebarRow(page, 'view-needs-me').locator('button').first().click()
    await expect(home).toHaveAttribute('aria-pressed', 'false')
    await home.click()
    await expect.poll(async () => (await state(page)).activeViewId).toBe(dashboardId)
    // A view filtered to Beta is a view of its own, not Beta's dashboard.
    const filtered = await page.evaluate((projectId) => {
      const s = (window as unknown as Store).__slayzone_tabStore.getState()
      const id = s.createView('Beta only')
      s.updateView(id, { projectIds: [projectId] })
      return id
    }, beta)
    await expect(viewPage(page, filtered)).toBeVisible()
    await expect(home).toHaveAttribute('aria-pressed', 'false')
    await page.evaluate((id) => {
      const s = (window as unknown as Store).__slayzone_tabStore.getState() as unknown as {
        deleteView: (id: string) => void
      }
      s.deleteView(id)
    }, filtered)
    expect((await state(page)).views.map((v) => v.id)).toEqual(viewsBefore)
  })

  test('Use views off: no view anywhere, the views kept; on again, back', async ({
    mainWindow: page
  }) => {
    const before = (await state(page)).views.map((v) => v.id)
    await page.evaluate(() =>
      (window as unknown as Store).__slayzone_tabStore.getState().openView('view-needs-me')
    )
    await expect(viewPage(page, 'view-needs-me')).toBeVisible()
    await openSettingsRoute(page, 'views')
    const toggle = page.getByRole('switch', { name: 'Use views' })
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await toggle.click()
    await expect(page.getByTestId('settings-view-row')).toHaveCount(0)
    await closeSettingsView(page)
    // Off: Home is the board, the sidebar lists no views, none opens, the home button
    // shows the project's board.
    await expect(page.getByTestId('view-page')).toHaveCount(0)
    await expect(page.getByTestId('sidebar-views')).toHaveCount(0)
    await page.evaluate(() =>
      (window as unknown as Store).__slayzone_tabStore.getState().openView('view-overview')
    )
    await page.getByRole('button', { name: 'Open Beta home' }).click()
    await expect(page.getByTestId('view-page')).toHaveCount(0)
    expect((await state(page)).activeViewId).toBeNull()
    expect((await state(page)).views.map((v) => v.id)).toEqual(before)
    // On again: the sidebar's views are back.
    await openSettingsRoute(page, 'views')
    await page.getByRole('switch', { name: 'Use views' }).click()
    await closeSettingsView(page)
    await expect(page.getByTestId('sidebar-views')).toBeVisible()
  })

  test('Notify me: a task entering Needs you notifies once through a view that wants it', async ({
    mainWindow: page
  }) => {
    // Record notifications instead of showing them.
    await page.evaluate(() => {
      const w = window as unknown as {
        __notes: { title: string; body?: string }[]
        Notification: unknown
      }
      w.__notes = []
      w.Notification = class {
        onclick: (() => void) | null = null
        constructor(title: string, opts?: { body?: string }) {
          w.__notes.push({ title, body: opts?.body })
        }
      }
    })
    const notes = () =>
      page.evaluate(
        () => (window as unknown as { __notes: { title: string; body?: string }[] }).__notes
      )
    // Only the default views notify (earlier tests' views go quiet), plus a view of
    // Alpha's everything (made in the background); the Needs me view shown: not on a task.
    await page.evaluate(
      ({ alpha }) => {
        const s = (window as unknown as Store).__slayzone_tabStore.getState()
        for (const v of s.views)
          if (v.id !== 'view-needs-me' && v.id !== 'view-overview')
            s.updateView(v.id, { notify: 'off' })
        const feed = s.createView('Alpha feed')
        s.updateView(feed, { notify: 'all', projectIds: [alpha] })
        s.openView('view-needs-me')
      },
      { alpha }
    )

    // Needs me and Overview notify when a task enters Needs you (the defaults), the feed
    // on everything of Alpha's: Alpha bug moved In progress, its agent stopped, is one
    // notification, through the first of them.
    await seed(page).updateTask({ id: alphaBug, status: 'in_progress' })
    await seed(page).refreshData()
    await expect
      .poll(notes, { timeout: 40_000 })
      .toEqual([{ title: 'Alpha bug', body: 'Finished its turn' }])

    // A note: only through the feed, so only for an Alpha task.
    expect(
      (
        await api('POST', `/api/tasks/${betaWaits}/reports`, {
          type: 'note',
          text: 'Beta: halfway',
          author: { type: 'agent', id: 'claude-code' }
        })
      ).status
    ).toBe(200)
    // … and Alpha's does.
    expect(
      (
        await api('POST', `/api/tasks/${alphaWaits}/reports`, {
          type: 'note',
          text: 'Alpha: tests pass',
          author: { type: 'agent', id: 'claude-code' }
        })
      ).status
    ).toBe(200)
    await expect.poll(notes, { timeout: 40_000 }).toHaveLength(2)
    expect((await notes())[1]).toEqual({ title: 'Alpha waits', body: 'Alpha: tests pass' })
  })
})
