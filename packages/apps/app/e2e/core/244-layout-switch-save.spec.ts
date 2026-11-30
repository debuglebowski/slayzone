import type { Locator, Page } from '@playwright/test'
import { test, expect, seed, resetApp, TEST_PROJECT_PATH } from '../fixtures/electron'
import { focusForAppShortcut } from '../fixtures/browser-view'
import {
  layoutOf,
  openLayoutMenu,
  openNewPanelMenu,
  openTaskWithLayout,
  panel,
  storedLayout,
  strip,
  taskMenuButton
} from '../fixtures/task-layout'

// Layout definitions (docs/plans/panel-model.md step 10): ⋮ → Layout switches a task
// between layouts without losing live state silently (a terminal with a session the
// new layout has no place for: the switch asks, and keeps it as a tab or closes it),
// saves the task's layout as a new layout or over its own, reverts to it, and ⌃⌥N
// switches to the N-th enabled layout.

const CLASSIC = layoutOf([
  { id: 'terminal', slots: [{ id: 'terminal', tabs: ['terminal'] }] },
  { id: 'settings', slots: [{ id: 'settings', tabs: ['settings'] }] }
])

interface StoredTab {
  instanceId: string
  hidden?: boolean
}
interface StoredLayout {
  layoutId: string
  columns: { slots: { id: string; hidden?: boolean; tabs: StoredTab[] }[] }[]
  instances: Record<string, { id: string; kind: string; settings: Record<string, unknown> }>
}
interface StoredSetting {
  user: (StoredLayout & { id: string; name: string })[]
  order: string[]
}

const layoutMenu = (page: Page): Locator => page.getByTestId('layout-menu-content')

async function stored(page: Page, taskId: string): Promise<StoredLayout> {
  return (await storedLayout(page, taskId)) as unknown as StoredLayout
}

function tabOfSlot(slot: { tabs: StoredTab[] }, instanceId: string): boolean {
  return slot.tabs.some((t) => t.instanceId === instanceId)
}

function tabOf(layout: StoredLayout, instanceId: string): StoredTab | undefined {
  for (const c of layout.columns)
    for (const s of c.slots) {
      const t = s.tabs.find((x) => x.instanceId === instanceId)
      if (t) return t
    }
  return undefined
}

async function setting(page: Page): Promise<StoredSetting | null> {
  const raw = (await seed(page).getSetting('task_layouts')) as string | null
  return raw ? (JSON.parse(raw) as StoredSetting) : null
}

async function chooseLayout(page: Page, id: string): Promise<void> {
  await (await openLayoutMenu(page)).getByTestId(`layout-option-${id}`).click()
  await expect(layoutMenu(page)).toBeHidden()
}

async function addPanel(page: Page, name: RegExp): Promise<void> {
  await (await openNewPanelMenu(page)).getByRole('menuitem', { name }).click()
}

/** Add a Terminal panel and wait for its terminal: its instance and terminal group. */
async function addLiveTerminal(
  page: Page,
  taskId: string
): Promise<{ id: string; groupId: string }> {
  await addPanel(page, /^Terminal/)
  // The new terminal panel claims a real terminal group (a terminal_tabs row).
  await expect
    .poll(async () => {
      const l = await stored(page, taskId)
      return Object.values(l?.instances ?? {}).find((i) => i.kind === 'terminal')?.settings
        .terminalGroupIds
    })
    .toHaveLength(1)
  const term = Object.values((await stored(page, taskId)).instances).find(
    (i) => i.kind === 'terminal'
  )
  if (!term) throw new Error('no terminal panel')
  await expect(panel(page, term.id).locator('.xterm')).toBeVisible({ timeout: 15_000 })
  return { id: term.id, groupId: (term.settings.terminalGroupIds as string[])[0] }
}

async function terminalGroupIds(page: Page, taskId: string): Promise<string[]> {
  const groups = (await page.evaluate(
    (id) => window.getTrpcVanillaClient().taskTerminals.list.query({ taskId: id }),
    taskId
  )) as { groupId: string }[]
  return groups.map((g) => g.groupId)
}

test.describe('Layout definitions: switch, save, revert', () => {
  let projectId = ''
  let n = 0

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    await seed(mainWindow).setSetting('task_layouts', '')
    const p = await seed(mainWindow).createProject({
      name: 'Layouts',
      color: '#22c55e',
      path: TEST_PROJECT_PATH
    })
    projectId = p.id
  })

  const open = (page: Page) =>
    openTaskWithLayout(page, projectId, `Layouts ${++n}`, CLASSIC, ['terminal', 'settings'])

  test('switching asks about a live terminal panel; Keep as tabs keeps it as a tab', async ({
    mainWindow: page
  }) => {
    const taskId = await open(page)
    const term = await addLiveTerminal(page, taskId)

    await chooseLayout(page, 'focus')
    const dialog = page.getByTestId('layout-switch-dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByTestId(`layout-switch-leftover-${term.id}`)).toBeVisible()
    // Not switched yet.
    expect((await stored(page, taskId)).layoutId).not.toBe('focus')
    await dialog.getByTestId('layout-switch-keep').click()
    await expect(dialog).toBeHidden()

    await expect.poll(async () => (await stored(page, taskId)).layoutId).toBe('focus')
    await expect(panel(page, 'settings')).toBeHidden()
    await expect(panel(page, 'terminal')).toBeVisible()
    // Kept as a tab of Focus's one group, behind the agent it shows.
    const kept = await stored(page, taskId)
    const slot = kept.columns.flatMap((c) => c.slots).find((sl) => tabOfSlot(sl, term.id))
    expect(slot?.tabs.map((t) => t.instanceId)).toEqual(['terminal', term.id])
    expect(tabOf(kept, term.id)?.hidden).toBeUndefined()
    expect(kept.instances[term.id].settings.terminalGroupIds).toEqual([term.groupId])
    // Its terminal group lives on.
    expect(await terminalGroupIds(page, taskId)).toContain(term.groupId)
  })

  test('Close them closes the live terminal panel and its terminal', async ({
    mainWindow: page
  }) => {
    const taskId = await open(page)
    const term = await addLiveTerminal(page, taskId)

    await chooseLayout(page, 'focus')
    const dialog = page.getByTestId('layout-switch-dialog')
    await dialog.getByTestId('layout-switch-close').click()
    await expect(dialog).toBeHidden()
    await expect.poll(async () => (await stored(page, taskId)).layoutId).toBe('focus')
    expect((await stored(page, taskId)).instances[term.id]).toBeUndefined()
    await expect.poll(() => terminalGroupIds(page, taskId)).not.toContain(term.groupId)
  })

  test('Save as… makes a layout of the task’s; Revert and Save', async ({ mainWindow: page }) => {
    // Three menu round trips and a dialog: slow under a throttled xvfb window.
    test.setTimeout(90_000)
    const taskId = await open(page)
    await chooseLayout(page, 'focus')
    await expect.poll(async () => (await stored(page, taskId)).layoutId).toBe('focus')
    await openLayoutMenu(page)
    await expect(page.getByTestId('layout-menu-current')).toHaveText('Focus')
    await expect(layoutMenu(page).getByTestId('layout-unsaved')).toHaveCount(0)
    await page.keyboard.press('Escape')

    // Git itself: All tabs.
    await addPanel(page, /^Git/)
    await expect(
      strip(page).locator('[data-panel-id^="git:"], [data-panel-id="diff"]')
    ).toBeVisible()
    await expect(taskMenuButton(page)).toHaveAttribute('data-layout-dirty', 'true')
    await (await openLayoutMenu(page)).getByTestId('layout-save-as').click()
    const dialog = page.getByTestId('save-layout-as-dialog')
    await dialog.getByTestId('save-layout-as-name').fill('Focus and Git')
    await dialog.getByTestId('save-layout-as-confirm').click()
    await expect(dialog).toBeHidden()

    await expect
      .poll(async () => (await setting(page))?.user.map((u) => u.name))
      .toEqual(['Focus and Git'])
    const mine = (await setting(page))?.user[0]
    if (!mine) throw new Error('no saved layout')
    expect(
      Object.values(mine.instances)
        .map((i) => i.kind)
        .sort()
    ).toEqual(['agent', 'git'])
    await expect.poll(async () => (await stored(page, taskId)).layoutId).toBe(mine.id)
    await expect(taskMenuButton(page)).not.toHaveAttribute('data-layout-dirty', 'true')

    // Hide the Git group: changed. Revert brings it back.
    const gitToggle = page
      .locator('[data-testid="panel-toggles"]:visible [data-panel-toggle]')
      .nth(1)
    await gitToggle.click()
    await expect(taskMenuButton(page)).toHaveAttribute('data-layout-dirty', 'true')
    await (await openLayoutMenu(page)).getByTestId('layout-revert').click()
    await expect(taskMenuButton(page)).not.toHaveAttribute('data-layout-dirty', 'true')
    await expect(gitToggle).toHaveAttribute('aria-pressed', 'true')

    // Hide it again and Save: the layout now starts with Git hidden.
    await gitToggle.click()
    await (await openLayoutMenu(page)).getByTestId('layout-save').click()
    await expect(taskMenuButton(page)).not.toHaveAttribute('data-layout-dirty', 'true')
    await expect
      .poll(async () => {
        const saved = (await setting(page))?.user[0]
        return saved?.columns.flatMap((c) => c.slots).some((s) => s.hidden === true)
      })
      .toBe(true)
  })

  test('⌃⌥N switches to the N-th enabled layout', async ({ mainWindow: page }) => {
    const taskId = await open(page)
    await focusForAppShortcut(page)
    await page.keyboard.press('Control+Alt+2')
    await expect.poll(async () => (await stored(page, taskId)).layoutId).toBe('focus')
    await expect(panel(page, 'settings')).toBeHidden()
    await focusForAppShortcut(page)
    await page.keyboard.press('Control+Alt+1')
    await expect.poll(async () => (await stored(page, taskId)).layoutId).toBe('classic')
    await expect(panel(page, 'settings')).toBeVisible()
  })
})
