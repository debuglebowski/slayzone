/**
 * SuperSlay: the ⚡ footer button counts the tasks waiting on you and takes the window
 * over with them, one task page at a time. Next, Mark done (counted in the header) and
 * the countdown on to the next task; Exit, Esc and the toggle key leave; Settings ›
 * SuperSlay narrows which tasks it takes you through.
 */
import {
  test,
  expect,
  seed,
  resetApp,
  enableSuperSlayLab,
  closeSettingsView,
  settingsView,
  TEST_PROJECT_PATH,
  openTaskById
} from '../fixtures/electron'
import { getMainSessionId, waitForPtySession } from '../fixtures/terminal'
import type { Locator, Page } from '@playwright/test'
import { shortcutKey } from '../fixtures/shortcuts'

const DEFAULT_PINS = ['new', 'superslay', 'search', 'usage-analytics', 'leaderboard']

const superslay = (page: Page) => page.getByTestId('superslay')
// The rail's ⚡ (the sidebar e2e starts in); the tree toolbar's pin: 96-tree-view-filters.
const button = (page: Page) =>
  page.locator('[data-sidebar="footer"]').getByTestId('footer-superslay')
const shownTaskId = (page: Page) => page.getByTestId('superslay-task').getAttribute('data-task-id')

// A task page's Settings panel toggle (the panel shortcut ⌘J drives).
const settingsToggle = (scope: Locator) =>
  scope
    .locator('[data-testid="panel-toggles"]')
    .filter({ has: scope.page().locator('button:has-text("Agent")') })
    .locator('button:has-text("Settings")')
    .first()
const isOn = async (toggle: Locator) =>
  /(?:^|\s)bg-surface-3(?:\s|$)/.test((await toggle.getAttribute('class')) ?? '')

// A panel of SuperSlay's layout: its frame (the task page's panels have their own ids).
const panel = (page: Page, p: string) => page.locator(`[data-panel-id="superslay:${p}"]`)

async function openMenuItem(page: Page, testId: string) {
  await page.getByTestId('superslay-menu').click()
  await page.getByTestId(testId).click()
}

const mainState = (page: Page, taskId: string) =>
  page.evaluate(
    (id) =>
      (
        window as unknown as {
          __slayzone_terminalStateStore: { getState: () => { byId: Record<string, string> } }
        }
      ).__slayzone_terminalStateStore.getState().byId[id],
    getMainSessionId(taskId)
  )

test.describe('SuperSlay', () => {
  let first = ''
  let second = ''
  let idleId = ''

  test.beforeAll(async ({ mainWindow }) => {
    // SuperSlay is a labs feature; the flag is this device's, so set it before the reset.
    await enableSuperSlayLab(mainWindow)
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Slay Test',
      color: '#3b82f6',
      path: TEST_PROJECT_PATH
    })
    // Plain shell agents: a page shows a real agent without starting a provider.
    const task = (title: string) =>
      s.createTask({ projectId: project.id, title, status: 'todo', agentId: 'terminal' })
    const a = await task('Waiting A')
    const b = await task('Waiting B')
    const idle = await task('Not waiting')
    // Their shells stopped (a stopped agent, so Acknowledge is offered), unread and
    // unacknowledged one after the other: they need you, and A has waited longest.
    for (const t of [a, b]) {
      await openTaskById(mainWindow, t.id)
      await waitForPtySession(mainWindow, getMainSessionId(t.id))
      await expect.poll(() => mainState(mainWindow, t.id)).toBe('idle')
    }
    // Neither on screen: the task in the active tab is never left unread.
    await openTaskById(mainWindow, idle.id)
    await s.updateTask({ id: a.id, needsAttention: true, acknowledged: false })
    await s.updateTask({ id: b.id, needsAttention: true, acknowledged: false })
    await s.refreshData()
    first = a.id
    second = b.id
    idleId = idle.id
    await mainWindow.evaluate(
      (p) =>
        (
          window as unknown as { __slayzone_tabStore: { setState: (s: unknown) => void } }
        ).__slayzone_tabStore.setState({ sidebarFooterPins: p }),
      DEFAULT_PINS
    )
  })

  test.afterAll(async ({ mainWindow }) => {
    await seed(mainWindow).setSetting('superslay', '{}')
  })

  test('the ⚡ button counts the waiting tasks and opens SuperSlay on the oldest', async ({
    mainWindow
  }) => {
    await expect(button(mainWindow)).toContainText('2')
    await button(mainWindow).click()

    await expect(superslay(mainWindow)).toBeVisible()
    await expect(mainWindow.getByTestId('superslay-waiting-value')).toHaveText('2')
    await expect(mainWindow.getByTestId('superslay-slain-value')).toHaveText('0')
    await expect(mainWindow.getByTestId('superslay-done-value')).toHaveText('0')
    // Smart rest by default: the rest meter, top left.
    await expect(mainWindow.getByTestId('superslay-rest-meter')).toContainText('rest')
    await expect.poll(() => shownTaskId(mainWindow)).toBe(first)
    // Queue, Task and Agent by default; the Timeline only when switched on.
    for (const p of ['queue', 'task', 'agent']) await expect(panel(mainWindow, p)).toBeVisible()
    await expect(panel(mainWindow, 'timeline')).toHaveCount(0)

    await openMenuItem(mainWindow, 'superslay-next')
    await expect.poll(() => shownTaskId(mainWindow)).toBe(second)

    await mainWindow.getByTestId('superslay-exit').click()
    await expect(superslay(mainWindow)).toBeHidden()
  })

  test('the toggle key enters and Esc leaves', async ({ mainWindow }) => {
    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(superslay(mainWindow)).toBeVisible()
    // The task shows unfocused (its terminal attached or not): Esc is SuperSlay's.
    await expect(mainWindow.getByTestId('superslay-task')).toHaveAttribute('data-task-id', /.+/)
    await mainWindow.keyboard.press('Escape')
    await expect(superslay(mainWindow)).toBeHidden()
  })

  test("the panels' keys switch them, J / K and the queue move, ⏎ and ⇧Esc hand the keys over", async ({
    mainWindow
  }) => {
    await button(mainWindow).click()
    await expect.poll(() => shownTaskId(mainWindow)).toBe(second)
    const needsYou = mainWindow.getByTestId('superslay-queue-needs-you')
    await expect(needsYou.getByTestId(`superslay-queue-row-${first}`)).toBeVisible()
    await expect(needsYou.getByTestId(`superslay-queue-row-${second}`)).toHaveAttribute(
      'data-active',
      ''
    )
    // A key on SuperSlay's own control: what the page's terminal does with focus is beside it.
    const press = async (key: string) => {
      await mainWindow.getByTestId('superslay').focus()
      await mainWindow.keyboard.press(key)
    }

    await press('q')
    await expect(panel(mainWindow, 'queue')).toHaveCount(0)
    await expect(mainWindow.getByTestId('superslay-toggle-queue')).toHaveAttribute(
      'aria-pressed',
      'false'
    )
    await press('l')
    await expect(panel(mainWindow, 'timeline')).toBeVisible()
    await press('l')
    await press('g')
    await expect(panel(mainWindow, 'agent')).toHaveCount(0)
    // The last panel shown stays.
    await press('t')
    await expect(panel(mainWindow, 'task')).toBeVisible()
    await press('q')
    await press('g')
    for (const p of ['queue', 'task', 'agent']) await expect(panel(mainWindow, p)).toBeVisible()
    await expect(panel(mainWindow, 'timeline')).toHaveCount(0)

    await press('k')
    await expect.poll(() => shownTaskId(mainWindow)).toBe(first)
    await press('j')
    await expect.poll(() => shownTaskId(mainWindow)).toBe(second)
    await needsYou.getByTestId(`superslay-queue-row-${first}`).click()
    await expect.poll(() => shownTaskId(mainWindow)).toBe(first)
    await needsYou.getByTestId(`superslay-queue-row-${second}`).click()
    await expect.poll(() => shownTaskId(mainWindow)).toBe(second)

    // H presses the header's Snooze (its key shown on it), as A its Acknowledge: the
    // page's own, which the page under SuperSlay doesn't show.
    await expect(mainWindow.getByTestId('superslay-action-acknowledge').locator('kbd')).toHaveText(
      'A'
    )
    await expect(mainWindow.getByTestId('superslay-action-snooze').locator('kbd')).toHaveText('H')
    await expect(mainWindow.getByTestId('superslay-task').getByTestId('snooze')).toHaveCount(0)
    await press('h')
    await expect(mainWindow.getByTestId('snooze-input')).toBeVisible()
    await mainWindow.keyboard.press('Escape')
    await expect(mainWindow.getByTestId('snooze-input')).toBeHidden()
    await expect(superslay(mainWindow)).toBeVisible()

    await press('?')
    await expect(mainWindow.getByTestId('superslay-keys')).toBeVisible()
    await mainWindow.keyboard.press('Escape')
    await expect(mainWindow.getByTestId('superslay-keys')).toBeHidden()
    await expect(superslay(mainWindow)).toBeVisible()

    // ⏎: the keys are the task's (Esc too); ⇧Esc takes them back.
    const exit = mainWindow.getByTestId('superslay-exit')
    // Meanwhile all of SuperSlay but the task and the way back dims.
    const opacity = (l: Locator) => l.evaluate((el) => Number(getComputedStyle(el).opacity))
    const dimmed = [
      panel(mainWindow, 'queue'),
      panel(mainWindow, 'agent'),
      mainWindow.getByTestId('superslay-stats'),
      mainWindow.getByTestId('superslay-panel-toggles')
    ]
    const lit = [panel(mainWindow, 'task'), exit, exit.locator('..')]
    for (const l of [...dimmed, ...lit]) await expect.poll(() => opacity(l)).toBe(1)
    await press('Enter')
    await expect(superslay(mainWindow)).toHaveAttribute('data-mode', 'task')
    await expect(exit).toContainText('Back')
    for (const l of dimmed) await expect.poll(() => opacity(l)).toBeLessThan(0.5)
    for (const l of lit) await expect.poll(() => opacity(l)).toBe(1)
    await mainWindow.keyboard.press('Escape')
    await expect(superslay(mainWindow)).toBeVisible()
    await mainWindow.keyboard.press('Shift+Escape')
    await expect(superslay(mainWindow)).toHaveAttribute('data-mode', 'control')
    await expect(exit).toContainText('Exit')
    for (const l of dimmed) await expect.poll(() => opacity(l)).toBe(1)
    // A press in the task hands it the keys; one elsewhere on SuperSlay takes them back.
    await mainWindow.getByTestId('superslay-task').click({ position: { x: 300, y: 300 } })
    await expect(superslay(mainWindow)).toHaveAttribute('data-mode', 'task')
    await mainWindow.getByTestId('superslay-stats').click()
    await expect(superslay(mainWindow)).toHaveAttribute('data-mode', 'control')

    await exit.click()
    await expect(superslay(mainWindow)).toBeHidden()
  })

  test('every task shows unfocused: the keys stay on SuperSlay until ⏎', async ({ mainWindow }) => {
    const exit = mainWindow.getByTestId('superslay-exit')
    // Where focus is: on SuperSlay's controls, not in the task shown nor the Agent panel.
    const focus = () =>
      mainWindow.evaluate(() => {
        const active = document.activeElement
        const inside = (sel: string) => !!document.querySelector(sel)?.contains(active)
        return {
          onSuperSlay: inside('[data-testid="superslay"]'),
          inTask: inside('[data-panel-id="superslay:task"]'),
          inAgent: inside('[data-panel-id="superslay:agent"]')
        }
      })
    // The task's terminal attached (focus would land then, if anywhere), and it stays
    // with SuperSlay for a while after.
    const staysOnSuperSlay = async (taskId: string) => {
      await expect.poll(() => shownTaskId(mainWindow)).toBe(taskId)
      await expect(
        mainWindow.getByTestId('superslay-task').locator('.xterm-helper-textarea')
      ).toBeAttached()
      await expect(superslay(mainWindow)).toHaveAttribute('data-mode', 'control')
      await expect(exit).toContainText('Exit')
      for (let i = 0; i < 10; i++) {
        expect(await focus()).toEqual({ onSuperSlay: true, inTask: false, inAgent: false })
        await mainWindow.waitForTimeout(100)
      }
    }
    const enterTask = async () => {
      await mainWindow.keyboard.press('Enter')
      await expect(superslay(mainWindow)).toHaveAttribute('data-mode', 'task')
      await expect.poll(async () => (await focus()).inTask).toBe(true)
    }

    // Entering: no field was clicked, every key is SuperSlay's.
    await button(mainWindow).click()
    await staysOnSuperSlay(second)
    await enterTask()
    // K (after ⇧Esc), and ⌘[ / ⌘] straight from the task: the next one shows unfocused.
    await mainWindow.keyboard.press('Shift+Escape')
    await expect(superslay(mainWindow)).toHaveAttribute('data-mode', 'control')
    await mainWindow.keyboard.press('k')
    await staysOnSuperSlay(first)
    await enterTask()
    await mainWindow.keyboard.press(shortcutKey('superslay-next'))
    await staysOnSuperSlay(second)
    await enterTask()
    await mainWindow.keyboard.press(shortcutKey('superslay-prev'))
    await staysOnSuperSlay(first)
    // A plain Esc is SuperSlay's: it leaves.
    await mainWindow.keyboard.press('Escape')
    await expect(superslay(mainWindow)).toBeHidden()
    // Shown last: B, as the next test expects.
    await button(mainWindow).click()
    await mainWindow.getByTestId(`superslay-queue-row-${second}`).click()
    await staysOnSuperSlay(second)
    await exit.click()
    await expect(superslay(mainWindow)).toBeHidden()
  })

  test("a task key acts on SuperSlay's task page, not the tab under it", async ({ mainWindow }) => {
    // A's tab under SuperSlay (on B), its page mounted. (A tab opened on a task not
    // waiting would start its agent, and the task with it would wait.)
    await mainWindow.evaluate(
      (id) =>
        (
          window as unknown as {
            __slayzone_tabStore: { getState: () => { openTask: (id: string) => void } }
          }
        ).__slayzone_tabStore
          .getState()
          .openTask(id),
      first
    )
    const tabSettings = settingsToggle(mainWindow.locator(`[data-task-pane-id="${first}"]`))
    await expect(tabSettings).toBeVisible()
    const tabWasOn = await isOn(tabSettings)

    await button(mainWindow).click()
    await expect.poll(() => shownTaskId(mainWindow)).toBe(second)
    const slaySettings = settingsToggle(mainWindow.getByTestId('superslay-task'))
    await expect(slaySettings).toBeVisible()
    const slayWasOn = await isOn(slaySettings)

    // Wherever focus is (its terminal, as a rule), the page's panel key is the page's.
    await mainWindow.keyboard.press(shortcutKey('panel-settings'))
    await expect.poll(() => isOn(slaySettings)).toBe(!slayWasOn)

    await mainWindow.getByTestId('superslay-exit').click()
    await expect(superslay(mainWindow)).toBeHidden()
    await expect(tabSettings).toBeVisible()
    expect(await isOn(tabSettings)).toBe(tabWasOn)
  })

  test('Mark done counts the task and moves on after the countdown', async ({ mainWindow }) => {
    await button(mainWindow).click()
    // Back on the task shown last (B, from Next above), as it still waits.
    await expect.poll(() => shownTaskId(mainWindow)).toBe(second)

    await openMenuItem(mainWindow, 'superslay-mark-done')
    // It asks first (294-superslay-confirm); ⏎ runs it, the menu's focus return aside.
    await expect(mainWindow.getByTestId('superslay-confirm-ok')).toBeFocused()
    await mainWindow.keyboard.press('Enter')
    await expect(mainWindow.getByTestId('superslay-done-value')).toHaveText('1')
    await expect(mainWindow.getByTestId('superslay-slain-value')).toHaveText('1')
    await expect(mainWindow.getByTestId('superslay-waiting-value')).toHaveText('1')
    await expect(mainWindow.getByTestId('superslay-next-toast')).toContainText('Waiting A')
    await mainWindow.getByTestId('superslay-go').click()
    await expect.poll(() => shownTaskId(mainWindow)).toBe(first)
  })

  test('Snooze takes the task out of the queue until it wakes', async ({ mainWindow }) => {
    await expect.poll(() => shownTaskId(mainWindow)).toBe(first)
    await mainWindow.getByTestId('superslay-action-snooze').click()
    const input = mainWindow.getByTestId('snooze-input')
    await expect(input).toBeVisible()
    await input.fill('in 2 days')
    await input.press('Enter')
    await expect(input).toBeHidden()
    // The last one waiting: SuperSlay moves on at once, to none.
    await expect(mainWindow.getByTestId('superslay-all-slain')).toBeVisible()
    await expect(mainWindow.getByTestId('superslay-waiting-value')).toHaveText('0')

    // Woken: it waits again, and SuperSlay shows it.
    await seed(mainWindow).updateTask({ id: first, snoozedUntil: null })
    await seed(mainWindow).refreshData()
    await expect.poll(() => shownTaskId(mainWindow)).toBe(first)
    await expect(mainWindow.getByTestId('superslay-waiting-value')).toHaveText('1')
  })

  test('a task hidden from SuperSlay leaves its queue until shown again', async ({
    mainWindow
  }) => {
    await expect.poll(() => shownTaskId(mainWindow)).toBe(first)
    const slain = await mainWindow.getByTestId('superslay-slain-value').textContent()
    const toggle = mainWindow.getByTestId('superslay-queue-row-left-out')
    await mainWindow.getByTestId(`superslay-queue-row-${first}`).click({ button: 'right' })
    await expect(toggle).toHaveText('Hide from SuperSlay')
    await toggle.click()
    // Out of the queue: none left to show; leaving out is not slaying.
    await expect(mainWindow.getByTestId('superslay-all-slain')).toBeVisible()
    await expect(mainWindow.getByTestId('superslay-waiting-value')).toHaveText('0')
    await expect(mainWindow.getByTestId('superslay-slain-value')).toHaveText(slain ?? '')
    await expect(
      mainWindow
        .getByTestId('superslay-queue-needs-you')
        .getByTestId(`superslay-queue-row-${first}`)
    ).toHaveCount(0)

    // Folded under Hidden; shown again from there, SuperSlay shows it again.
    const leftOut = mainWindow.getByTestId('superslay-queue-left-out')
    await leftOut.getByRole('button', { name: 'Hidden · 1' }).click()
    // Picked from there, it shows and stays: you chose it, though SuperSlay doesn't take it.
    await leftOut.getByTestId(`superslay-queue-row-${first}`).click()
    await expect.poll(() => shownTaskId(mainWindow)).toBe(first)
    await mainWindow.waitForTimeout(3_500)
    expect(await shownTaskId(mainWindow)).toBe(first)
    await expect(mainWindow.getByTestId('superslay-next-toast')).toHaveCount(0)
    await leftOut.getByTestId(`superslay-queue-row-${first}`).click({ button: 'right' })
    await expect(toggle).toHaveText('Show in SuperSlay')
    await toggle.click()
    await expect.poll(() => shownTaskId(mainWindow)).toBe(first)
    await expect(mainWindow.getByTestId('superslay-waiting-value')).toHaveText('1')
    await expect(leftOut).toHaveCount(0)
  })

  test('Settings › SuperSlay narrows and orders the tasks it takes you through', async ({
    mainWindow
  }) => {
    await expect(superslay(mainWindow)).toBeVisible()
    await openMenuItem(mainWindow, 'superslay-settings')
    await expect(settingsView(mainWindow)).toBeVisible()
    const page = mainWindow.getByTestId('superslay-settings-page')
    const count = page.getByTestId('superslay-settings-count')
    await expect(count).toHaveText('1 of 1 waiting tasks')
    // The queue preview: the one waiting task, its agent's turn finished.
    const queued = page.getByTestId('superslay-preview-queue').getByTestId('superslay-preview-row')
    await expect(queued).toHaveCount(1)
    await expect(queued).toHaveAttribute('data-reason', 'finished')

    // Only crashed tasks: this one is left out.
    await page
      .getByTestId('conditions-empty')
      .getByRole('button', { name: 'Add condition' })
      .click()
    await mainWindow.getByTestId('add-condition-menu').getByText('Waiting reason').click()
    await mainWindow.getByTestId('condition-values').getByText('Crashed').click()
    await mainWindow.keyboard.press('Escape')
    await expect(count).toHaveText('0 of 1 waiting tasks')
    await expect(
      page.getByTestId('superslay-preview-left').getByTestId('superslay-preview-row')
    ).toHaveCount(1)
    await page.getByRole('button', { name: 'Remove condition' }).click()
    await expect(page.getByTestId('conditions-empty')).toBeVisible()
    await expect(count).toHaveText('1 of 1 waiting tasks')

    // A sort rule: Title, flipped to Z → A.
    await page.getByRole('button', { name: 'Add sort' }).click()
    await mainWindow.getByTestId('add-sort-menu').getByText('Title').click()
    const title = page.locator('[data-testid="sort-rule"][data-field="title"]')
    await expect(title.getByTestId('sort-rule-dir')).toHaveText('A → Z')
    await title.getByTestId('sort-rule-dir').click()
    await expect(title.getByTestId('sort-rule-dir')).toHaveText('Z → A')

    // Waiting reason ranks one value: that one first.
    const reason = page.locator('[data-testid="sort-rule"][data-field="reason"]')
    await reason.getByTestId('sort-rule-values').click()
    const rank = mainWindow.getByTestId('sort-rank')
    for (const label of ['Needs permission', 'Crashed', 'New', 'Done', 'Background work'])
      await rank.getByRole('checkbox', { name: label }).click()
    await expect(rank.getByRole('checkbox', { checked: true })).toHaveCount(1)
    await mainWindow.keyboard.press('Escape')
    await expect(reason.getByTestId('sort-rule-values')).toHaveText('Has a question first')

    // Not the project's tasks: none left to slay.
    await page.getByRole('button', { name: 'Add condition' }).first().click()
    await mainWindow.getByTestId('add-condition-menu').getByText('Project').click()
    await mainWindow.getByTestId('condition-values').getByText('Slay Test').click()
    await mainWindow.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Project operator' }).click()
    await mainWindow.getByRole('menuitem', { name: 'is not' }).click()
    await expect(count).toHaveText('0 of 1 waiting tasks')

    await closeSettingsView(mainWindow)
    await expect(mainWindow.getByTestId('superslay-all-slain')).toBeVisible()
    await expect(mainWindow.getByTestId('superslay-waiting-value')).toHaveText('0')
    await mainWindow.getByTestId('superslay-exit').click()
    await expect(superslay(mainWindow)).toBeHidden()
  })

  test("panels move, stack and resize by drag and drop like a task's, kept for next time", async ({
    mainWindow
  }) => {
    await button(mainWindow).click()
    await expect(superslay(mainWindow)).toBeVisible()
    const box = async (p: string) => (await panel(mainWindow, p).boundingBox())!
    const header = (p: string) => panel(mainWindow, p).locator('[data-panel-header]').first()
    const mouse = mainWindow.mouse
    const drag = async (from: Locator, toX: number, toY: number, nudge = true) => {
      const b = (await from.boundingBox())!
      const x = b.x + b.width / 2
      const y = b.y + b.height / 2
      await mouse.move(x, y)
      await mouse.down()
      await mouse.move(x + 12, y + 4, { steps: 4 })
      await mouse.move(toX, toY, { steps: 12 })
      // One more nudge so a drop's last hit-test runs at the final point.
      if (nudge) await mouse.move(toX + 1, toY, { steps: 2 })
      await mouse.up()
    }
    // A drop has settled: no animation runs but SuperSlay's glow and its corner's (they
    // never end: the Ring look's session ring ticks every second, and the look is picked
    // at random each opening).
    const settled = () =>
      expect
        .poll(() =>
          mainWindow.evaluate(
            () =>
              document.getAnimations().filter((a) => {
                if (a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity)
                  return false
                const target = (a.effect as KeyframeEffect | null)?.target
                return !target?.closest('[data-testid="superslay-title"]')
              }).length
          )
        )
        .toBe(0)

    // The divider between the Queue and the Task: the Queue widens, the Task gives the room.
    const queue0 = await box('queue')
    const task0 = await box('task')
    const handle = superslay(mainWindow)
      .getByTestId('panel-resize-handle')
      .filter({ visible: true })
    const handles = await handle.all()
    const xs = await Promise.all(handles.map(async (h) => (await h.boundingBox())!.x))
    const between = handles[xs.findIndex((x) => x >= queue0.x + queue0.width - 1 && x < task0.x)]
    const h = (await between.boundingBox())!
    await drag(between, h.x + h.width / 2 + 100, h.y + h.height / 2, false)
    await expect.poll(async () => Math.round((await box('queue')).width - queue0.width)).toBe(100)
    await expect.poll(async () => Math.round(task0.width - (await box('task')).width)).toBe(100)
    const queueWidth = (await box('queue')).width
    await settled()

    // The Queue by its header, dropped on the Agent's right edge: Task, Agent, Queue.
    const agent = await box('agent')
    await drag(
      header('queue').getByText('Queue', { exact: true }),
      agent.x + agent.width * 0.95,
      agent.y + agent.height * 0.6
    )
    await expect.poll(async () => (await box('queue')).x > (await box('agent')).x).toBe(true)
    expect((await box('task')).x).toBeLessThan((await box('agent')).x)
    await settled()

    await mainWindow.getByTestId('superslay-exit').click()
    await button(mainWindow).click()
    await expect.poll(async () => (await box('queue')).x > (await box('agent')).x).toBe(true)
    await expect
      .poll(async () => Math.round((await box('queue')).width))
      .toBe(Math.round(queueWidth))

    // The Agent by its header, dropped in the Queue's middle: one group, the Agent its
    // shown tab and the Queue a tab behind it.
    const queue = await box('queue')
    await drag(header('agent'), queue.x + queue.width / 2, queue.y + queue.height * 0.6)
    await expect(panel(mainWindow, 'queue')).toHaveCount(1)
    await expect(panel(mainWindow, 'queue')).toBeHidden()
    await expect(panel(mainWindow, 'agent')).toBeVisible()
    await expect(
      superslay(mainWindow).locator('[data-panel-tab="superslay:queue"]:visible')
    ).toHaveCount(1)
    await settled()
    // Q: the Queue to the front of its group.
    await mainWindow.keyboard.press('q')
    await expect(panel(mainWindow, 'queue')).toBeVisible()
    await expect(panel(mainWindow, 'agent')).toBeHidden()

    // Back as it started: the Agent's tab dragged out to the Task's right edge.
    const task = await box('task')
    await drag(
      superslay(mainWindow).locator('[data-panel-tab="superslay:agent"]:visible'),
      task.x + task.width * 0.95,
      task.y + task.height * 0.6
    )
    await expect(panel(mainWindow, 'agent')).toBeVisible()
    await expect(panel(mainWindow, 'queue')).toBeVisible()
    await settled()

    await mainWindow.getByTestId('superslay-exit').click()
    await expect(superslay(mainWindow)).toBeHidden()
  })

  test('the Agent panel shows the agent of the task you pick, kept for next time', async ({
    mainWindow
  }) => {
    await button(mainWindow).click()
    const agent = mainWindow.getByTestId('superslay-agent')
    await expect(agent.getByTestId('superslay-agent-picker')).toHaveText('Pick a task')
    // Nothing picked: the panel lists the tasks to pick from.
    await agent.getByTestId(`orchestrator-pick-${idleId}`).click()
    await expect(agent.getByTestId('superslay-agent-picker')).toHaveText('Not waiting')
    // Its real agent panel; one session: no tab bar.
    await expect(agent.locator('[data-session-id]').first()).toBeVisible({ timeout: 20_000 })
    await expect(agent.getByTestId('terminal-tabbar')).toHaveCount(0)
    // Its ⋯ sits in the panel's own header.
    await expect(agent.getByTestId('terminal-menu-trigger')).toBeVisible()

    await mainWindow.getByTestId('superslay-exit').click()
    await button(mainWindow).click()
    await expect(agent.getByTestId('superslay-agent-picker')).toHaveText('Not waiting')
    await expect(agent.locator('[data-session-id]').first()).toBeVisible({ timeout: 20_000 })

    // Its open button: SuperSlay leaves for the task's tab.
    await agent.getByTestId('superslay-agent-open').click()
    await expect(superslay(mainWindow)).toBeHidden()
    await expect(mainWindow.locator(`[data-task-pane-id="${idleId}"]`)).toBeVisible()
  })

  test('each opening shows another corner, every one exactly as tall', async ({ mainWindow }) => {
    const CORNERS = ['ring', 'tile', 'combo', 'neon', 'blade', 'badge', 'stack', 'ember', 'prompt']
    const title = mainWindow.getByTestId('superslay-title')
    const seen: string[] = []
    for (let i = 0; i < 6; i++) {
      await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
      await expect(superslay(mainWindow)).toBeVisible()
      seen.push((await title.getAttribute('data-corner')) ?? '')
      await mainWindow.getByTestId('superslay-exit').click()
      await expect(superslay(mainWindow)).toBeHidden()
    }
    for (const c of seen) expect(CORNERS).toContain(c)
    for (let i = 1; i < seen.length; i++) expect(seen[i]).not.toBe(seen[i - 1])

    // Every look, in turn: the corner and the header keep their height.
    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(superslay(mainWindow)).toBeVisible()
    const header = superslay(mainWindow).locator(':scope > header')
    const heights = new Set<number>()
    for (const corner of CORNERS) {
      await mainWindow.evaluate((c) => {
        ;(
          window as unknown as {
            __slayzone_superSlayStore: { set: (p: { corner: string }) => void }
          }
        ).__slayzone_superSlayStore.set({ corner: c })
      }, corner)
      await expect(title).toHaveAttribute('data-corner', corner)
      const box = (await title.boundingBox())!
      const look = (await title.locator('.ssc-look').boundingBox())!
      expect(box.height, corner).toBe(32)
      expect(look.height, corner).toBeLessThanOrEqual(32)
      heights.add(Math.round((await header.boundingBox())!.height))
    }
    expect([...heights]).toHaveLength(1)
    await mainWindow.getByTestId('superslay-exit').click()
  })

  test('the rate limit bars sit right of the title, and open their popover', async ({
    mainWindow
  }) => {
    await button(mainWindow).click()
    await expect(superslay(mainWindow)).toBeVisible()
    const title = (await mainWindow.getByTestId('superslay-title').boundingBox())!
    const usage = superslay(mainWindow).getByTestId('superslay-usage')
    const bars = usage.getByRole('button')
    await expect(bars).toBeVisible()
    const box = (await bars.boundingBox())!
    expect(box.x).toBeGreaterThan(title.x + title.width)
    // Centered on the title's line.
    expect(Math.abs(box.y + box.height / 2 - (title.y + title.height / 2))).toBeLessThanOrEqual(2)
    // The shared bars, popover and all: hovering opens it.
    await bars.hover()
    await expect(
      mainWindow
        .getByRole('dialog')
        .getByText(/Updated|Resets in|Not logged in/)
        .first()
    ).toBeVisible()
    await mainWindow.getByTestId('superslay-exit').click()
  })

  test('a reload keeps SuperSlay open, and closed', async ({ mainWindow }) => {
    const savedOpen = () =>
      mainWindow.evaluate(async () => {
        const raw = await window.getTrpcVanillaClient().settings.get.query({ key: 'viewState' })
        return raw ? JSON.parse(raw).superSlayOpen === true : false
      })
    const reload = async () => {
      await mainWindow.reload({ waitUntil: 'domcontentloaded' })
      await mainWindow.waitForSelector('#root', { timeout: 10_000 })
    }

    await button(mainWindow).click()
    await expect(superslay(mainWindow)).toBeVisible()
    await expect.poll(savedOpen).toBe(true)
    await reload()
    await expect(superslay(mainWindow)).toBeVisible({ timeout: 15_000 })
    // A new session: nothing slain yet, the clock from the top.
    await expect(mainWindow.getByTestId('superslay-slain-value')).toHaveText('0')

    await mainWindow.getByTestId('superslay-exit').click()
    await expect(superslay(mainWindow)).toBeHidden()
    await expect.poll(savedOpen).toBe(false)
    await reload()
    await expect(button(mainWindow)).toBeVisible({ timeout: 15_000 })
    await expect(superslay(mainWindow)).toBeHidden()
  })
})
