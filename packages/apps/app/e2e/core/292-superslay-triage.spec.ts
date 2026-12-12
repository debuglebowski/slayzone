/**
 * Triage and Needs you: a task in triage (the Inbox column) stays out of Needs you —
 * and SuperSlay's queue — until it is accepted (`agentGroup`, `@slayzone/task-contracts`).
 * Accepting makes it new again (unacknowledged, untouched): in Needs you from then.
 *
 * SuperSlay's Triage mode (I) walks the Inbox one by one: A accept, D decline, M mark
 * duplicate, H snooze, Z undo, I back to the queue. With nothing waiting, "All slain"
 * points to it.
 */
import type { ElectronApplication, Page } from '@playwright/test'
import {
  test,
  expect,
  seed,
  resetApp,
  enableSuperSlayLab,
  TEST_PROJECT_PATH
} from '../fixtures/electron'

const superslay = (page: Page) => page.getByTestId('superslay')
const superslayCount = (page: Page) =>
  page.locator('[data-sidebar="footer"]').getByTestId('footer-superslay')
const triage = (page: Page) => page.getByTestId('superslay-triage')
const shownTitle = (page: Page) => page.getByTestId('superslay-triage-title')

interface Row {
  status: string
  acknowledged: number
  untouched: number
  accepted_at: number | null
}

async function row(electronApp: ElectronApplication, taskId: string): Promise<Row> {
  return electronApp.evaluate(async ({}, id: string) => {
    const db = (globalThis as Record<string, unknown>).__db as {
      get: (sql: string, params?: unknown[]) => Promise<Row>
    }
    return db.get('SELECT status, acknowledged, untouched, accepted_at FROM tasks WHERE id = ?', [
      id
    ])
  }, taskId)
}

/** A key on SuperSlay (its own control has the focus). */
async function press(page: Page, key: string): Promise<void> {
  await page.getByTestId('superslay-exit').focus()
  await page.keyboard.press(key)
}

test.describe('SuperSlay Triage mode', () => {
  let projectId = ''
  test.beforeAll(async ({ mainWindow }) => {
    await enableSuperSlayLab(mainWindow)
    await resetApp(mainWindow)
    await mainWindow.evaluate(
      (p) =>
        (
          window as unknown as { __slayzone_tabStore: { setState: (s: unknown) => void } }
        ).__slayzone_tabStore.setState({ sidebarFooterPins: p }),
      ['new', 'superslay', 'search']
    )
    const project = await seed(mainWindow).createProject({
      name: 'Triage Slay',
      color: '#6366f1',
      path: TEST_PROJECT_PATH
    })
    projectId = project.id
  })

  test('an Inbox task is out of Needs you until accepted; Triage mode accepts it', async ({
    mainWindow,
    electronApp
  }) => {
    const s = seed(mainWindow)
    const inbox = await s.createNewTask({
      projectId,
      title: 'From the inbox',
      description:
        '## Repro\n\nThe sidebar flickers when a **task** is created from the CLI.\n\n- happens on every create\n- only in dark mode',
      status: 'inbox',
      agentId: 'terminal'
    })
    await s.refreshData()
    // New (unacknowledged, untouched), but in triage: not in Needs you.
    expect(await row(electronApp, inbox.id)).toMatchObject({
      status: 'inbox',
      acknowledged: 0,
      untouched: 1
    })
    await expect(superslayCount(mainWindow)).toHaveText('')

    // Nothing waits: All slain points to the Inbox.
    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(superslay(mainWindow)).toBeVisible()
    await expect(mainWindow.getByTestId('superslay-all-slain')).toBeVisible()
    // Opened on an empty queue: shown settled, no celebration.
    await expect(mainWindow.getByTestId('superslay-all-slain')).not.toHaveAttribute('data-play', '')
    await expect(mainWindow.getByTestId('superslay-triage-nudge')).toContainText('Triage 1')

    await press(mainWindow, 'i')
    await expect(triage(mainWindow)).toBeVisible()
    await expect(superslay(mainWindow)).toHaveAttribute('data-triaging', '')
    await expect(shownTitle(mainWindow)).toHaveText('From the inbox')
    // The description comes from the task's full row (the board's rows leave it out).
    await expect(mainWindow.getByTestId('superslay-triage-description')).toContainText(
      'The sidebar flickers'
    )

    // A: accepted, new again — into Needs you, since now.
    await mainWindow.keyboard.press('a')
    await expect(mainWindow.getByTestId('superslay-triage-empty')).toBeVisible()
    await expect
      .poll(() => row(electronApp, inbox.id))
      .toMatchObject({ status: 'backlog', acknowledged: 0, untouched: 1 })
    expect((await row(electronApp, inbox.id)).accepted_at).not.toBeNull()
    await expect(superslayCount(mainWindow)).toHaveText('1')

    // I: back to the queue, where it waits now.
    await mainWindow.keyboard.press('i')
    await expect(triage(mainWindow)).toBeHidden()
    await expect(mainWindow.getByTestId('superslay-waiting')).toContainText('1')
    await expect(mainWindow.getByTestId('superslay-task')).toHaveAttribute('data-task-id', inbox.id)
    await mainWindow.keyboard.press('Escape')
    await expect(superslay(mainWindow)).toBeHidden()
  })

  test('decline, then Z puts it back in the Inbox', async ({ mainWindow, electronApp }) => {
    const s = seed(mainWindow)
    const t = await s.createNewTask({ projectId, title: 'Not for us', status: 'inbox' })
    await s.refreshData()

    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(superslay(mainWindow)).toBeVisible()
    await press(mainWindow, 'i')
    await expect(shownTitle(mainWindow)).toHaveText('Not for us')

    await mainWindow.keyboard.press('d')
    await mainWindow.getByTestId('triage-decline-reason').fill('Out of scope')
    await mainWindow.getByTestId('triage-decline-confirm').click()
    await expect.poll(async () => (await row(electronApp, t.id)).status).toBe('canceled')
    await expect(mainWindow.getByTestId('superslay-triage-empty')).toBeVisible()

    await mainWindow.keyboard.press('z')
    await expect.poll(async () => (await row(electronApp, t.id)).status).toBe('inbox')
    await expect(shownTitle(mainWindow)).toHaveText('Not for us')
    // Still out of Needs you: only accepting brings it in.
    await expect(superslayCount(mainWindow)).toHaveText('1')

    await mainWindow.keyboard.press('Escape')
    await expect(triage(mainWindow)).toBeHidden()
    await mainWindow.keyboard.press('Escape')
    await expect(superslay(mainWindow)).toBeHidden()
  })
})
