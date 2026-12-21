/**
 * Triage and Needs you: a task in triage (the Triage column) is out of Needs you (the
 * Needs you rules: no badge, no phone), but Slay Mode's queue takes it at once, waiting
 * as New; its header sorts it — accept to In progress, Todo or Backlog (1 / 2 / 3),
 * Decline (D), Duplicate, Snooze (H). Accepting makes it new again (untouched, since
 * now); where it lands decides whether it needs you (In progress: yes; Backlog: no).
 *
 * Slay Mode's Triage mode (I) walks the Triage tasks one by one: A accept, D decline, M
 * mark duplicate, H snooze, Z undo, I back to the queue.
 */
import type { ElectronApplication, Page } from '@playwright/test'
import {
  test,
  expect,
  seed,
  resetApp,
  enableSlayModeLab,
  TEST_PROJECT_PATH
} from '../fixtures/electron'

const slayMode = (page: Page) => page.getByTestId('slay-mode')
const slayModeCount = (page: Page) =>
  page.locator('[data-sidebar="footer"]').getByTestId('footer-slay-mode')
const triage = (page: Page) => page.getByTestId('slay-mode-triage')
const shownTitle = (page: Page) => page.getByTestId('slay-mode-triage-title')

interface Row {
  status: string
  untouched: number
  accepted_at: number | null
}

async function row(electronApp: ElectronApplication, taskId: string): Promise<Row> {
  return electronApp.evaluate(async ({}, id: string) => {
    const db = (globalThis as Record<string, unknown>).__db as {
      get: (sql: string, params?: unknown[]) => Promise<Row>
    }
    return db.get('SELECT status, untouched, accepted_at FROM tasks WHERE id = ?', [id])
  }, taskId)
}

/** A key on Slay Mode (its own control has the focus). */
async function press(page: Page, key: string): Promise<void> {
  await page.getByTestId('slay-mode-exit').focus()
  await page.keyboard.press(key)
}

test.describe('Slay Mode Triage mode', () => {
  let projectId = ''
  test.beforeAll(async ({ mainWindow }) => {
    await enableSlayModeLab(mainWindow)
    await resetApp(mainWindow)
    await mainWindow.evaluate(
      (p) =>
        (
          window as unknown as { __slayzone_tabStore: { setState: (s: unknown) => void } }
        ).__slayzone_tabStore.setState({ sidebarFooterPins: p }),
      ['new', 'slay-mode', 'search']
    )
    const project = await seed(mainWindow).createProject({
      name: 'Triage Slay',
      color: '#6366f1',
      path: TEST_PROJECT_PATH
    })
    projectId = project.id
  })

  test('a Triage task waits in the queue as New; 1 accepts it to In progress: Needs you', async ({
    mainWindow,
    electronApp
  }) => {
    const s = seed(mainWindow)
    const fresh = await s.createNewTask({ projectId, title: 'From triage', status: 'inbox' })
    await s.refreshData()
    // New (untouched), in triage: out of Needs you, but in Slay Mode's queue (the ⚡ count).
    expect(await row(electronApp, fresh.id)).toMatchObject({ status: 'inbox', untouched: 1 })
    await expect(slayModeCount(mainWindow)).toHaveText('1')

    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(slayMode(mainWindow)).toBeVisible()
    await expect(mainWindow.getByTestId('slay-mode-task')).toHaveAttribute('data-task-id', fresh.id)
    // Its header sorts it: accept to each column it can go to, named as its project does.
    const triageActions = mainWindow.getByTestId('slay-mode-triage-task-actions')
    for (const [status, label] of [
      ['in_progress', 'In Progress'],
      ['todo', 'Todo'],
      ['backlog', 'Backlog']
    ])
      await expect(
        triageActions.getByTestId(`slay-mode-triage-task-accept-${status}`)
      ).toHaveAccessibleName(label)
    for (const act of ['decline', 'snooze'])
      await expect(triageActions.getByTestId(`slay-mode-triage-task-${act}`)).toBeVisible()
    await expect(mainWindow.getByTestId('slay-mode-action-back-to-todo')).toHaveCount(0)

    // 1: accepted to In progress, new again — no agent at all: it needs you, still New.
    await press(mainWindow, '1')
    await expect
      .poll(() => row(electronApp, fresh.id))
      .toMatchObject({ status: 'in_progress', untouched: 1 })
    expect((await row(electronApp, fresh.id)).accepted_at).not.toBeNull()
    await expect(slayModeCount(mainWindow)).toHaveText('1')
    await expect(mainWindow.getByTestId('slay-mode-action-back-to-todo')).toBeVisible()
    await mainWindow.keyboard.press('Escape')
    await expect(slayMode(mainWindow)).toBeHidden()
    // Out of the way of the tests below.
    await s.updateTask({ id: fresh.id, status: 'todo' })
    await expect(slayModeCount(mainWindow)).toHaveText('')
  })

  test('Triage mode (I): A accepts to Backlog, out of the queue', async ({
    mainWindow,
    electronApp
  }) => {
    const s = seed(mainWindow)
    const inbox = await s.createNewTask({
      projectId,
      title: 'From the triage column',
      description:
        '## Repro\n\nThe sidebar flickers when a **task** is created from the CLI.\n\n- happens on every create\n- only in dark mode',
      status: 'inbox',
      agentId: 'terminal'
    })
    await s.refreshData()
    await expect(slayModeCount(mainWindow)).toHaveText('1')

    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(slayMode(mainWindow)).toBeVisible()
    await press(mainWindow, 'i')
    await expect(triage(mainWindow)).toBeVisible()
    await expect(slayMode(mainWindow)).toHaveAttribute('data-triaging', '')
    await expect(shownTitle(mainWindow)).toHaveText('From the triage column')
    // The description comes from the task's full row (the board's rows leave it out).
    await expect(mainWindow.getByTestId('slay-mode-triage-description')).toContainText(
      'The sidebar flickers'
    )

    // A: accepted to the default column (Backlog), new again: outside the Needs you
    // rules, so out of the queue.
    await mainWindow.keyboard.press('a')
    await expect(mainWindow.getByTestId('slay-mode-triage-empty')).toBeVisible()
    await expect
      .poll(() => row(electronApp, inbox.id))
      .toMatchObject({ status: 'backlog', untouched: 1 })
    expect((await row(electronApp, inbox.id)).accepted_at).not.toBeNull()
    await expect(slayModeCount(mainWindow)).toHaveText('')

    // I: back to the queue, where nothing waits now.
    await mainWindow.keyboard.press('i')
    await expect(triage(mainWindow)).toBeHidden()
    await expect(mainWindow.getByTestId('slay-mode-waiting')).toContainText('0')
    await mainWindow.keyboard.press('Escape')
    await expect(slayMode(mainWindow)).toBeHidden()
  })

  test('decline, then Z puts it back in Triage', async ({ mainWindow, electronApp }) => {
    const s = seed(mainWindow)
    const t = await s.createNewTask({ projectId, title: 'Not for us', status: 'inbox' })
    await s.refreshData()

    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(slayMode(mainWindow)).toBeVisible()
    await press(mainWindow, 'i')
    await expect(shownTitle(mainWindow)).toHaveText('Not for us')

    await mainWindow.keyboard.press('d')
    await mainWindow.getByTestId('triage-decline-reason').fill('Out of scope')
    await mainWindow.getByTestId('triage-decline-confirm').click()
    await expect.poll(async () => (await row(electronApp, t.id)).status).toBe('canceled')
    await expect(mainWindow.getByTestId('slay-mode-triage-empty')).toBeVisible()

    await mainWindow.keyboard.press('z')
    await expect.poll(async () => (await row(electronApp, t.id)).status).toBe('inbox')
    await expect(shownTitle(mainWindow)).toHaveText('Not for us')
    // Back in triage: waiting in the queue as New again.
    await expect(slayModeCount(mainWindow)).toHaveText('1')

    await mainWindow.keyboard.press('Escape')
    await expect(triage(mainWindow)).toBeHidden()
    await mainWindow.keyboard.press('Escape')
    await expect(slayMode(mainWindow)).toBeHidden()
  })
})
