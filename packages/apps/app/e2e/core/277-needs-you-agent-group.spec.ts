/**
 * Agent groups (`agentGroup`, `@slayzone/task-contracts`) under the default Needs you
 * rules: a task In progress whose main agent stopped needs you; Back to Todo moves it to
 * Todo, so Idle; the main agent's next user turn moves it back In progress (the project's
 * "When Agent starts working"), so its stop needs you again, unread. Read through the ⚡
 * Slay Mode count (the tasks in Needs you) and the task header's Back to Todo button.
 *
 * Snooze (`snooze.ts`): while snoozed a task is out of Needs you, no unread diamond.
 * Waking (the hub's scheduler as the snooze runs out, or unsnoozing by hand) makes it
 * unread, so it is back in Needs you with its diamond.
 */
import type { ElectronApplication, Page } from '@playwright/test'
import {
  test,
  expect,
  seed,
  resetApp,
  enableSlayModeLab,
  openTaskById,
  TEST_PROJECT_PATH
} from '../fixtures/electron'
import { getMainSessionId, waitForPtySession } from '../fixtures/terminal'

const PINS = ['new', 'slay-mode', 'search']

const slayModeCount = (page: Page) =>
  page.locator('[data-sidebar="footer"]').getByTestId('footer-slay-mode')
const backToTodo = (page: Page, taskId: string) =>
  page.locator(`[data-task-pane-id="${taskId}"]:not([inert])`).getByTestId('back-to-todo')

/** The sidebar's open task (Tabs view): its dot names its main agent's state, then the
 *  title, then the unread diamond when unread ("Idle Snoozed turn Unread"). */
const sidebarTab = (page: Page, title: string) =>
  page.getByRole('button', { name: new RegExp(`^\\w+ ${title}( Unread)?$`) }).first()

/** The tree's task row unread diamond (tree view), shown or not. */
async function treeUnreadBadge(page: Page, taskId: string): Promise<boolean> {
  const setView = (view: string) =>
    page.evaluate(
      (v) =>
        (
          window as unknown as { __slayzone_tabStore: { setState: (s: unknown) => void } }
        ).__slayzone_tabStore.setState({ sidebarView: v }),
      view
    )
  await setView('tree')
  const row = page.locator(`[data-task-id="${taskId}"]`).first()
  await expect(row).toBeVisible()
  const shown = await row.getByTestId('unread-mark').isVisible()
  await setView('tabs')
  return shown
}

async function dbRow(
  electronApp: ElectronApplication,
  taskId: string
): Promise<{ status: string; needs_attention: number }> {
  return electronApp.evaluate(async ({}, id: string) => {
    const db = (globalThis as Record<string, unknown>).__db as {
      get: (sql: string, params?: unknown[]) => Promise<{ status: string; needs_attention: number }>
    }
    return db.get('SELECT status, needs_attention FROM tasks WHERE id = ?', [id])
  }, taskId)
}

async function snoozedUntil(electronApp: ElectronApplication, taskId: string): Promise<unknown> {
  return electronApp.evaluate(async ({}, id: string) => {
    const db = (globalThis as Record<string, unknown>).__db as {
      get: (sql: string, params?: unknown[]) => Promise<{ snoozed_until: string | null }>
    }
    return (await db.get('SELECT snoozed_until FROM tasks WHERE id = ?', [id])).snoozed_until
  }, taskId)
}

async function mainState(page: Page, sid: string): Promise<string | undefined> {
  return page.evaluate(
    (id) =>
      (
        window as unknown as {
          __slayzone_terminalStateStore: {
            getState: () => { byId: Record<string, string> }
          }
        }
      ).__slayzone_terminalStateStore.getState().byId[id],
    sid
  )
}

/** The hub sees the main agent go `prev → next` (the state listeners: unread, auto-move). */
async function hubTransition(
  electronApp: ElectronApplication,
  sid: string,
  next: string,
  prev: string
): Promise<void> {
  await electronApp.evaluate(
    ({}, a: { sid: string; next: string; prev: string }) =>
      (
        (globalThis as Record<string, unknown>).__notifyPtyState as (
          sid: string,
          next: string,
          prev: string
        ) => Promise<void>
      )(a.sid, a.next, a.prev),
    { sid, next, prev }
  )
}

test.describe('Needs you and the agent groups', () => {
  let taskId = ''

  test.beforeAll(async ({ mainWindow }) => {
    // The ⚡ badge is Slay Mode's, a labs feature; the flag is this device's, so set it
    // before the reset.
    await enableSlayModeLab(mainWindow)
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Needs You Groups',
      color: '#10b981',
      path: TEST_PROJECT_PATH
    })
    // A plain shell: its main session settles at `idle` (a stopped agent) on first output.
    const task = await s.createTask({
      projectId: project.id,
      title: 'Finished turn',
      status: 'in_progress',
      agentId: 'terminal'
    })
    taskId = task.id
    await s.refreshData()
    await mainWindow.evaluate(
      (p) =>
        (
          window as unknown as { __slayzone_tabStore: { setState: (s: unknown) => void } }
        ).__slayzone_tabStore.setState({ sidebarFooterPins: p }),
      PINS
    )
  })

  test('Back to Todo → Idle; the next user turn → In progress, Needs you again', async ({
    mainWindow,
    electronApp
  }) => {
    const sid = getMainSessionId(taskId)
    await openTaskById(mainWindow, taskId)
    await waitForPtySession(mainWindow, sid)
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
          sid
        )
      )
      .toBe('idle')

    // In progress, its agent stopped: Needs you.
    await expect(slayModeCount(mainWindow)).toHaveText('1')
    await expect(backToTodo(mainWindow, taskId)).toBeVisible()

    // Back to Todo: Idle. The button goes; nothing waits on you.
    await backToTodo(mainWindow, taskId).click()
    await expect.poll(async () => (await dbRow(electronApp, taskId)).status).toBe('todo')
    await expect(backToTodo(mainWindow, taskId)).toBeHidden()
    await expect(slayModeCount(mainWindow)).toHaveText('')

    // The main agent starts a user turn (→ running) and stops (→ idle): the turn moved
    // the task In progress, so the stop needs you again — and it is unread.
    await electronApp.evaluate(
      ({}, s: string) =>
        (
          (globalThis as Record<string, unknown>).__markSessionUserInput as (
            s: string
          ) => Promise<void>
        )(s),
      sid
    )
    await hubTransition(electronApp, sid, 'running', 'idle')
    await expect.poll(async () => (await dbRow(electronApp, taskId)).status).toBe('in_progress')
    await hubTransition(electronApp, sid, 'idle', 'running')
    await expect.poll(async () => (await dbRow(electronApp, taskId)).needs_attention).toBe(1)
    await expect(slayModeCount(mainWindow)).toHaveText('1')
    await expect(backToTodo(mainWindow, taskId)).toBeVisible()

    // Back to Todo clears the unread mark too.
    await backToTodo(mainWindow, taskId).click()
    await expect
      .poll(() => dbRow(electronApp, taskId))
      .toEqual({ status: 'todo', needs_attention: 0 })
    await expect(slayModeCount(mainWindow)).toHaveText('')
  })

  test('snoozed: out of Needs you, no unread diamond; waking puts both back', async ({
    mainWindow,
    electronApp
  }) => {
    const s = seed(mainWindow)
    // The other task waits on no one (Todo, read): the count below is this task's alone.
    await s.updateTask({
      id: taskId,
      status: 'todo',
      needsAttention: false
    })
    const project = (await s.getProjects()).find((p) => p.name === 'Needs You Groups')!
    const snoozy = await s.createTask({
      projectId: project.id,
      title: 'Snoozed turn',
      status: 'in_progress',
      agentId: 'terminal'
    })
    await s.refreshData()
    // Its agent runs and stops (a plain shell settles at `idle`); then another task is
    // the one on screen, so opening it does not read it.
    const sid = getMainSessionId(snoozy.id)
    await openTaskById(mainWindow, snoozy.id)
    await waitForPtySession(mainWindow, sid)
    await expect.poll(() => mainState(mainWindow, sid)).toBe('idle')
    await openTaskById(mainWindow, taskId)

    // A finished turn the user has not seen: Needs you (In progress, stopped), Unread.
    await s.updateTask({
      id: snoozy.id,
      needsAttention: true
    })
    await expect(slayModeCount(mainWindow)).toHaveText('1')
    await expect(sidebarTab(mainWindow, 'Snoozed turn')).toHaveAccessibleName(
      'Idle Snoozed turn Unread'
    )
    expect(await treeUnreadBadge(mainWindow, snoozy.id)).toBe(true)

    // Snoozed: just snoozed. The stored flags stay; nothing shows them.
    const wakeAt = Date.now() + 8_000
    await s.updateTask({
      id: snoozy.id,
      snoozedUntil: new Date(wakeAt).toISOString()
    })
    await expect(slayModeCount(mainWindow)).toHaveText('')
    await expect(sidebarTab(mainWindow, 'Snoozed turn')).toHaveAccessibleName('Idle Snoozed turn')
    expect(await treeUnreadBadge(mainWindow, snoozy.id)).toBe(false)
    expect(await dbRow(electronApp, snoozy.id)).toEqual({
      status: 'in_progress',
      needs_attention: 1
    })

    // The hub wakes it as the snooze runs out — no client does: unread, Needs you.
    await expect.poll(() => snoozedUntil(electronApp, snoozy.id), { timeout: 20_000 }).toBeNull()
    expect(Date.now()).toBeGreaterThanOrEqual(wakeAt)
    expect(await dbRow(electronApp, snoozy.id)).toEqual({
      status: 'in_progress',
      needs_attention: 1
    })
    await expect(slayModeCount(mainWindow)).toHaveText('1')
    await expect(sidebarTab(mainWindow, 'Snoozed turn')).toHaveAccessibleName(
      'Idle Snoozed turn Unread'
    )
    expect(await treeUnreadBadge(mainWindow, snoozy.id)).toBe(true)

    // Seen (read: still Needs you, In progress), snoozed again, then unsnoozed by hand:
    // the same wake.
    await s.updateTask({
      id: snoozy.id,
      needsAttention: false
    })
    await expect(sidebarTab(mainWindow, 'Snoozed turn')).toHaveAccessibleName('Idle Snoozed turn')
    await expect(slayModeCount(mainWindow)).toHaveText('1')
    await s.updateTask({
      id: snoozy.id,
      snoozedUntil: new Date(Date.now() + 3_600_000).toISOString()
    })
    await expect(slayModeCount(mainWindow)).toHaveText('')
    await s.updateTask({ id: snoozy.id, snoozedUntil: null })
    await expect
      .poll(() => dbRow(electronApp, snoozy.id))
      .toEqual({ status: 'in_progress', needs_attention: 1 })
    await expect(slayModeCount(mainWindow)).toHaveText('1')
    await expect(sidebarTab(mainWindow, 'Snoozed turn')).toHaveAccessibleName(
      'Idle Snoozed turn Unread'
    )
  })
})
