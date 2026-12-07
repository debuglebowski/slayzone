import type { Locator, Page } from '@playwright/test'
import { test, expect, seed, resetApp, TEST_PROJECT_PATH } from '../fixtures/electron'
import {
  enterSubmenu,
  layoutOf,
  openTaskWithLayout,
  shapeOf,
  storedLayout
} from '../fixtures/task-layout'

// Right-click a title-row toggle: that panel's menu. Its name and a detail line,
// then Settings… (where the kind has settings), Rename, Hide, then Close. Settings…
// opens a modal that edits the panel (a web page's URL, a Git panel's tabs). A group
// of several tabs lists them; each tab's own items are in its submenu.

const PAGE_ID = 'web:aaaa1111'
const LAYOUT = layoutOf(
  [
    { id: 'terminal', slots: [{ id: 'terminal', tabs: ['terminal'] }] },
    { id: 'page', slots: [{ id: 's-page', tabs: [PAGE_ID] }] },
    { id: 'git', slots: [{ id: 's-git', tabs: ['diff'] }] },
    { id: 'mid', slots: [{ id: 's-mid', tabs: ['editor', 'processes'] }] }
  ],
  { [PAGE_ID]: { url: 'https://example.com/' } }
)

const toggle = (page: Page, slotId: string): Locator =>
  page.locator(`[data-testid="panel-toggles"]:visible [data-panel-toggle="${slotId}"]`)

const menu = (page: Page): Locator => page.getByRole('menu').first()

async function instanceSettings(page: Page, taskId: string, id: string) {
  const l = await storedLayout(page, taskId)
  return (l?.instances[id]?.settings ?? {}) as Record<string, unknown>
}

test.describe('Title row: a panel menu per toggle', () => {
  let projectId = ''
  let n = 0

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const p = await seed(mainWindow).createProject({
      name: 'Toggle Menus',
      color: '#a855f7',
      path: TEST_PROJECT_PATH
    })
    projectId = p.id
  })

  const open = (page: Page) =>
    openTaskWithLayout(page, projectId, `Menus ${++n}`, LAYOUT, ['terminal', PAGE_ID])

  test('a web page: Settings… edits its URL; no Add as a tab', async ({ mainWindow: page }) => {
    const taskId = await open(page)
    await toggle(page, 's-page').click({ button: 'right' })
    await expect(menu(page).getByText('Web page · https://example.com/')).toBeVisible()
    await expect(menu(page).getByRole('menuitem')).toHaveText([
      'Settings…',
      'Rename',
      'Hide',
      'Close'
    ])
    await menu(page).getByRole('menuitem', { name: 'Settings…' }).click()

    const dialog = page.getByRole('dialog', { name: 'Web page settings' })
    await dialog.getByRole('textbox', { name: 'URL' }).fill('example.org/pricing')
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog).toBeHidden()
    await expect
      .poll(async () => (await instanceSettings(page, taskId, PAGE_ID)).url)
      .toBe('https://example.org/pricing')
  })

  test('a Git panel: Settings… picks its tabs', async ({ mainWindow: page }) => {
    const taskId = await open(page)
    await toggle(page, 's-git').click({ button: 'right' })
    await menu(page).getByRole('menuitem', { name: 'Settings…' }).click()

    const dialog = page.getByRole('dialog', { name: 'Git settings' })
    await dialog.getByRole('checkbox', { name: 'Stash' }).click()
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect
      .poll(async () => (await instanceSettings(page, taskId, 'diff')).gitTabs)
      .toEqual(['general', 'changes', 'worktrees', 'conflicts', 'pr'])
  })

  test('the agent: Settings… shows its provider and flags', async ({ mainWindow: page }) => {
    await open(page)
    await toggle(page, 'terminal').click({ button: 'right' })
    await menu(page).getByRole('menuitem', { name: 'Settings…' }).click()
    const dialog = page.getByRole('dialog', { name: 'Agent settings' })
    await expect(dialog.getByRole('combobox', { name: 'Provider' })).toBeVisible()
    await expect(dialog.getByRole('textbox', { name: 'Flags' })).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toBeHidden()
  })

  test('a web panel: Settings… edits it for every task', async ({ mainWindow: page }) => {
    const s = seed(page)
    await s.setSetting(
      'panel_config',
      JSON.stringify({
        viewEnabled: { task: { 'web:wiki': true } },
        webPanels: [{ id: 'web:wiki', name: 'Wiki', baseUrl: 'https://wiki.example.com' }]
      })
    )
    const layout = layoutOf([
      { id: 'terminal', slots: [{ id: 'terminal', tabs: ['terminal'] }] },
      { id: 'wiki', slots: [{ id: 's-wiki', tabs: ['web:wiki'] }] }
    ])
    await openTaskWithLayout(page, projectId, `Menus ${++n}`, layout, ['terminal', 'web:wiki'])
    await toggle(page, 's-wiki').click({ button: 'right' })
    await expect(menu(page).getByText('Web panel · wiki.example.com')).toBeVisible()
    await menu(page).getByRole('menuitem', { name: 'Settings…' }).click()

    const dialog = page.getByRole('dialog', { name: 'Wiki settings' })
    await dialog.getByRole('textbox', { name: 'Name' }).fill('Handbook')
    await dialog.getByRole('textbox', { name: 'Shortcut' }).fill('b')
    await dialog.getByRole('button', { name: 'Save' }).click()
    // ⌘B is the browser's: refused, the modal stays open.
    await expect(dialog.getByText('Cmd+B is reserved for a built-in panel')).toBeVisible()
    await dialog.getByRole('textbox', { name: 'Shortcut' }).fill('')
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog).toBeHidden()
    await expect
      .poll(async () => {
        const raw = await s.getSetting('panel_config')
        return (
          JSON.parse(raw ?? '{}') as { webPanels?: { id: string; name: string }[] }
        ).webPanels?.find((p) => p.id === 'web:wiki')?.name
      })
      .toBe('Handbook')
    await expect(toggle(page, 's-wiki')).toHaveAccessibleName('Handbook')
  })

  test('Close on a hidden panel of Classic (Artifacts): it leaves the task and stays gone', async ({
    mainWindow: page
  }) => {
    // Classic follows Settings → Panels: every enabled panel has a toggle, most hidden.
    const classic = layoutOf([{ id: 'terminal', slots: [{ id: 'terminal', tabs: ['terminal'] }] }])
    const taskId = await openTaskWithLayout(page, projectId, `Menus ${++n}`, classic, ['terminal'])
    await expect(toggle(page, 'artifacts')).toHaveAttribute('aria-pressed', 'false')
    await toggle(page, 'artifacts').click({ button: 'right' })
    await menu(page).getByRole('menuitem', { name: 'Close' }).click()
    await expect(toggle(page, 'artifacts')).toHaveCount(0)
    await expect
      .poll(async () => {
        const l = await storedLayout(page, taskId)
        return {
          artifacts: !!l?.instances.artifacts,
          edited: (l as { panelsEdited?: boolean } | null)?.panelsEdited
        }
      })
      .toEqual({ artifacts: false, edited: true })
    // The other toggles stay, Agent first.
    await expect(toggle(page, 'terminal')).toBeVisible()
  })

  test('a group of two tabs: a row per tab; Move to its own group', async ({
    mainWindow: page
  }) => {
    const taskId = await open(page)
    await toggle(page, 's-mid').click({ button: 'right' })
    await expect(menu(page).getByText('2 tabs')).toBeVisible()
    await expect(menu(page).getByRole('menuitem')).toHaveText([
      'Editor',
      'Processes',
      'Rename group',
      'Hide group',
      'Close group'
    ])
    const row = menu(page).getByRole('menuitem', { name: 'Processes' })
    await row.hover()
    const sub = page.getByRole('menu').nth(1)
    await enterSubmenu(page, row, sub)
    await expect(sub.getByRole('menuitem')).toHaveText([
      'Rename',
      'Move to its own group',
      'Close tab'
    ])
    await sub.getByRole('menuitem', { name: 'Move to its own group' }).click()
    await expect
      .poll(async () => shapeOf(await storedLayout(page, taskId)).flat())
      .toEqual([['terminal'], [PAGE_ID], ['diff'], ['editor'], ['processes']])
  })
})
