/**
 * Slay Mode's keys, the cases beside the plain steering keys (276, 279): ⌘[ / ⌘] in
 * either mode and at the queue's ends; in the task every key is the task's but ⇧Esc; on
 * Slay Mode a single key steers even with focus in the task's terminal, and no key
 * reaches it; a key with a modifier never steers; a field of Slay Mode's own (the Agent
 * panel's terminal) keeps its keys until ⇧Esc; nothing steers under a dialog, menu or
 * popover, nor on a synthetic key, but a popover holding no focus (the usage bars' card)
 * leaves the keys; a press in a browser view hands the task the keys; ⏎ presses a
 * control focused by keyboard; the tab keys leave the tabs under Slay Mode alone and ⌘⇧D
 * marks the task shown done, not the tab's; the Task panel back on shows the task again;
 * ? lists the keys that work either way; a rebound key moves and the old one no longer
 * does.
 *
 * A key that must NOT act is followed by one that must (a sentinel): keys are handled in
 * order, so once the sentinel's effect shows, the key before it was handled too.
 */
import type { Page } from '@playwright/test'
import { formatKeysForDisplay, shortcutDefinitions } from '@slayzone/shortcuts'
import {
  test,
  expect,
  seed,
  resetApp,
  enableSlayModeLab,
  openTaskById,
  TEST_PROJECT_PATH
} from '../fixtures/electron'
import { shortcutKey } from '../fixtures/shortcuts'
import { getMainSessionId, readFullBuffer, waitForPtySession } from '../fixtures/terminal'

const slayMode = (page: Page) => page.getByTestId('slay-mode')
const taskPage = (page: Page) => page.getByTestId('slay-mode-task')
const shownTaskId = (page: Page) => taskPage(page).getAttribute('data-task-id')
const panel = (page: Page, p: string) => page.locator(`[data-panel-id="slay-mode:${p}"]`)
const mode = (page: Page) => slayMode(page).getAttribute('data-mode')
const PREV = shortcutKey('slay-mode-prev')
const NEXT = shortcutKey('slay-mode-next')
const TOGGLE = shortcutKey('slay-mode')
/** A registry shortcut's default binding, as stored (`mod+bracketleft`). */
const shortcutDefaultKeys = (id: string): string =>
  shortcutDefinitions.find((d) => d.id === id)?.defaultKeys ?? ''
// The rebind: free in the registry (no default uses it).
const REBOUND = 'ControlOrMeta+Alt+j'
const REBOUND_KEYS = 'mod+alt+j'

/**
 * Back to Slay Mode's keys (⇧Esc from the task), focus on Slay Mode itself (not a control
 * of it: ⏎ would press that), then the key.
 */
async function press(page: Page, key: string): Promise<void> {
  if ((await mode(page)) === 'task') {
    await page.keyboard.press('Shift+Escape')
    await expect(slayMode(page)).toHaveAttribute('data-mode', 'control')
  }
  await slayMode(page).focus()
  await page.keyboard.press(key)
}

/** Where the tabs under Slay Mode stand. */
const tabState = (page: Page) =>
  page.evaluate(() => {
    const s = (
      window as unknown as {
        __slayzone_tabStore: {
          getState: () => { activeTabIndex: number; activeView: string; tabs: unknown[] }
        }
      }
    ).__slayzone_tabStore.getState()
    return { index: s.activeTabIndex, view: s.activeView, tabs: s.tabs.length }
  })

/** The task page here (not "Shown in its task tab"), its terminal up. */
async function pageHere(page: Page): Promise<void> {
  await expect(taskPage(page).locator('.xterm')).toBeVisible({ timeout: 15_000 })
  await expect(taskPage(page).getByTestId('task-page-elsewhere')).toHaveCount(0)
}

/**
 * The sentinel on Slay Mode's keys: ? opens the shortcuts, Esc closes them. Every key
 * pressed before has been handled once the dialog shows.
 */
async function settle(page: Page): Promise<void> {
  await press(page, '?')
  await expect(page.getByTestId('slay-mode-keys')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('slay-mode-keys')).toBeHidden()
  await expect(slayMode(page)).toBeVisible()
}

async function openSlayMode(page: Page): Promise<void> {
  if (await slayMode(page).isVisible()) return
  await page.keyboard.press(TOGGLE)
  await expect(slayMode(page)).toBeVisible()
  await expect.poll(() => shownTaskId(page)).not.toBeNull()
}

/** To the queue's first, wherever Slay Mode opened (three wait: at most two before it). */
async function toFirst(page: Page): Promise<string> {
  for (let i = 0; i < 2; i++) {
    await press(page, PREV)
    await settle(page)
  }
  return (await shownTaskId(page))!
}

/** ⏎: the keys are the task's, focus on its terminal. */
async function intoTask(page: Page): Promise<void> {
  await press(page, 'Enter')
  await expect(slayMode(page)).toHaveAttribute('data-mode', 'task')
  await expect(taskPage(page).locator('.xterm-helper-textarea')).toBeFocused({ timeout: 15_000 })
}

/** The terminal's buffer comes to hold `text`: the keys typing it reached the shell. */
async function echoed(page: Page, taskId: string, text: string): Promise<string> {
  let buffer = ''
  await expect
    .poll(
      async () => {
        buffer = await readFullBuffer(page, getMainSessionId(taskId))
        return buffer.includes(text)
      },
      { timeout: 10_000 }
    )
    .toBe(true)
  return buffer
}

const panelsShown = async (page: Page) =>
  Promise.all(
    ['queue', 'task', 'agent'].map((p) =>
      page.getByTestId(`slay-mode-toggle-${p}`).getAttribute('aria-pressed')
    )
  )

const openShortcutsDialog = async (page: Page) => {
  await page.locator('button[aria-label="Keyboard Shortcuts"]').click()
  await expect(page.getByRole('dialog')).toBeVisible({ timeout: 3_000 })
}

const closeDialog = async (page: Page) => {
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).not.toBeVisible({ timeout: 3_000 })
}

/** Rebind a shortcut in the Keyboard Shortcuts dialog (as 237 does). */
async function rebind(page: Page, label: string, keys: string): Promise<void> {
  await openShortcutsDialog(page)
  const dialog = page.getByRole('dialog')
  const labelSpan = dialog.locator(`span.text-sm:text-is("${label}")`).first()
  if (!(await labelSpan.isVisible({ timeout: 300 }).catch(() => false))) {
    const groups = dialog.locator('button[data-state]')
    const count = await groups.count()
    for (let i = 0; i < count; i++) {
      await groups.nth(i).click()
      if (await labelSpan.isVisible({ timeout: 300 }).catch(() => false)) break
    }
  }
  await labelSpan.locator('..').locator('span.cursor-pointer').first().click()
  await expect(page.getByText('Press keys...')).toBeVisible({ timeout: 2_000 })
  await page.keyboard.press(keys)
  await closeDialog(page)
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

test.describe('Slay Mode shortcuts', () => {
  const ids: string[] = []
  // A task not waiting, its tab the one under Slay Mode.
  let underId = ''

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    await enableSlayModeLab(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Slay Keys',
      color: '#a855f7',
      path: TEST_PROJECT_PATH
    })
    for (const title of ['Keys A', 'Keys B', 'Keys C']) {
      // A plain shell: its main session settles at `idle` (a stopped agent, waiting on you).
      const t = await s.createTask({
        projectId: project.id,
        title,
        status: 'in_progress',
        agentId: 'terminal'
      })
      await s.updateTask({ id: t.id, acknowledged: false })
      ids.push(t.id)
    }
    const under = await s.createTask({
      projectId: project.id,
      title: 'Under Slay Mode',
      status: 'todo',
      agentId: 'terminal'
    })
    underId = under.id
    // Manually: typing into a task's shell may take it out of the queue; the task shown
    // stays shown, so every move below is the keys' doing.
    await s.setSetting('slay-mode', JSON.stringify({ advance: 'manual' }))
    await s.refreshData()
    for (const id of ids) {
      await openTaskById(mainWindow, id)
      await waitForPtySession(mainWindow, getMainSessionId(id))
      await expect.poll(() => mainState(mainWindow, id)).toBe('idle')
    }
    // Every waiting task has a tab (mounted, its page there until Slay Mode takes it).
    await openTaskById(mainWindow, underId)
  })

  test.afterAll(async ({ mainWindow }) => {
    await mainWindow.keyboard.press('Escape').catch(() => undefined)
    if (
      await slayMode(mainWindow)
        .isVisible()
        .catch(() => false)
    )
      await mainWindow.getByTestId('slay-mode-exit').click()
    await openShortcutsDialog(mainWindow)
      .then(async () => {
        await mainWindow.getByText('Reset to Defaults').click()
        await closeDialog(mainWindow)
      })
      .catch(() => undefined)
    await seed(mainWindow).setSetting('slay-mode', '{}')
  })

  test('⌘[ / ⌘] walk the queue and stop at its ends', async ({ mainWindow }) => {
    await openSlayMode(mainWindow)
    await expect(mainWindow.getByTestId('slay-mode-waiting-value')).toHaveText('3')
    const first = await toFirst(mainWindow)
    const order = [first]

    // ⌘[ on the first: none before it (no wrap to the last), so ⌘] then shows the second.
    await press(mainWindow, PREV)
    await press(mainWindow, NEXT)
    await expect.poll(() => shownTaskId(mainWindow)).not.toBe(first)
    order.push((await shownTaskId(mainWindow))!)
    await press(mainWindow, NEXT)
    await expect.poll(() => shownTaskId(mainWindow)).not.toBe(order[1])
    order.push((await shownTaskId(mainWindow))!)
    expect(new Set(order).size).toBe(3)
    expect([...order].sort()).toEqual([...ids].sort())

    // ⌘] on the last: none after it (no wrap to the first), so ⌘[ then shows the second.
    await press(mainWindow, NEXT)
    await press(mainWindow, PREV)
    await expect.poll(() => shownTaskId(mainWindow)).toBe(order[1])
    await press(mainWindow, PREV)
    await expect.poll(() => shownTaskId(mainWindow)).toBe(order[0])
  })

  test('a key with a modifier does not steer', async ({ mainWindow }) => {
    await openSlayMode(mainWindow)
    // From the first: K has nowhere to go, J would show the second.
    const first = await toFirst(mainWindow)
    const panelsBefore = await panelsShown(mainWindow)

    // J moves, Q switches the Queue panel: not with ⌃ or ⌥ held.
    for (const key of ['Control+j', 'Alt+j', 'Control+q', 'Alt+q', 'Control+g', 'Alt+t'])
      await press(mainWindow, key)
    await settle(mainWindow)
    expect(await panelsShown(mainWindow)).toEqual(panelsBefore)
    expect(await shownTaskId(mainWindow)).toBe(first)
    await expect(panel(mainWindow, 'queue')).toBeVisible()
  })

  test('nothing steers under a dialog, a menu or a popover, nor on a synthetic key', async ({
    mainWindow
  }) => {
    await openSlayMode(mainWindow)
    const first = await toFirst(mainWindow)

    // The shortcuts (?): J and ⌘] are not Slay Mode's while it is open.
    await press(mainWindow, '?')
    await expect(mainWindow.getByTestId('slay-mode-keys')).toBeVisible()
    await mainWindow.keyboard.press('j')
    await mainWindow.keyboard.press(NEXT)
    await mainWindow.keyboard.press('Escape')
    await expect(mainWindow.getByTestId('slay-mode-keys')).toBeHidden()
    expect(await shownTaskId(mainWindow)).toBe(first)

    // The ⋯ menu.
    await mainWindow.getByTestId('slay-mode-menu').click()
    await expect(mainWindow.getByRole('menu')).toBeVisible()
    await mainWindow.keyboard.press('j')
    await mainWindow.keyboard.press(NEXT)
    await mainWindow.keyboard.press('Escape')
    await expect(mainWindow.getByRole('menu')).toBeHidden()
    expect(await shownTaskId(mainWindow)).toBe(first)
    await expect(slayMode(mainWindow)).toBeVisible()

    // The page's Snooze (H): its field takes J; ⌘] is not Slay Mode's either.
    await press(mainWindow, 'h')
    const input = mainWindow.getByTestId('snooze-input')
    await expect(input).toBeVisible()
    await mainWindow.keyboard.press('j')
    await mainWindow.keyboard.press(NEXT)
    await expect(input).toHaveValue(/j/)
    await mainWindow.keyboard.press('Escape')
    await expect(input).toBeHidden()
    expect(await shownTaskId(mainWindow)).toBe(first)
    await expect(slayMode(mainWindow)).toBeVisible()

    // A key the page made up (`isTrusted` false) is not the user's.
    await mainWindow.getByTestId('slay-mode-exit').focus()
    await mainWindow.evaluate(() => {
      for (const key of ['j', 'q'])
        document.activeElement?.dispatchEvent(
          new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
        )
    })
    await settle(mainWindow)
    expect(await shownTaskId(mainWindow)).toBe(first)
    await expect(panel(mainWindow, 'queue')).toBeVisible()
  })

  test('a popover holding no focus leaves the keys: the pointer resting on the usage bars', async ({
    mainWindow
  }) => {
    await openSlayMode(mainWindow)
    const first = await toFirst(mainWindow)
    await slayMode(mainWindow).focus()
    const bars = slayMode(mainWindow).getByTestId('slay-mode-usage').getByRole('button')
    const card = mainWindow
      .getByRole('dialog')
      .filter({ hasText: /Updated|Resets in|Not logged in/ })
    const keys = mainWindow.getByTestId('slay-mode-keys')

    // The pointer onto the bars from off them (a slide can take them from under it).
    const hoverBars = async (): Promise<void> => {
      await taskPage(mainWindow).hover()
      await expect(card).toBeHidden()
      await bars.hover()
      await expect(card).toBeVisible()
    }

    // Hovering opens the card and moves no focus: ? and J are still Slay Mode's.
    await hoverBars()
    await expect(slayMode(mainWindow)).toBeFocused()
    await mainWindow.keyboard.press('?')
    await expect(keys).toBeVisible()
    await mainWindow.keyboard.press('Escape')
    await expect(keys).toBeHidden()
    await hoverBars()
    await mainWindow.keyboard.press('j')
    await expect.poll(() => shownTaskId(mainWindow)).not.toBe(first)

    // Esc closes the card first, not Slay Mode.
    await hoverBars()
    await mainWindow.keyboard.press('Escape')
    await expect(card).toBeHidden()
    await expect(slayMode(mainWindow)).toBeVisible()
    await taskPage(mainWindow).hover()
  })

  test('a press in a page of its own (a browser view) hands the task the keys', async ({
    mainWindow
  }) => {
    await openSlayMode(mainWindow)
    await pageHere(mainWindow)
    if ((await mode(mainWindow)) === 'task') await mainWindow.keyboard.press('Shift+Escape')
    await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'control')
    // A web contents of its own taking the keyboard is never a DOM press: the app relays
    // it as a made-up focusin on its panel (useAppIpcListeners).
    await taskPage(mainWindow)
      .locator('[data-panel-id]')
      .first()
      .evaluate((el) => el.dispatchEvent(new FocusEvent('focusin', { bubbles: true })))
    await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'task')
    await mainWindow.keyboard.press('Shift+Escape')
    await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'control')
  })

  test('? lists the keys that work either way, as bound', async ({ mainWindow }) => {
    await openSlayMode(mainWindow)
    await press(mainWindow, '?')
    const dialog = mainWindow.getByTestId('slay-mode-keys')
    await expect(dialog).toBeVisible()
    for (const id of [
      'slay-mode-prev',
      'slay-mode-next',
      'slay-mode-open-task',
      'complete-close-tab',
      'slay-mode'
    ])
      await expect(dialog).toContainText(formatKeysForDisplay(shortcutDefaultKeys(id))!)
    await mainWindow.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  })

  test('the tab keys leave the tabs under Slay Mode alone', async ({ mainWindow }) => {
    await openSlayMode(mainWindow)
    const before = await tabState(mainWindow)
    const shown = await shownTaskId(mainWindow)
    for (const key of [
      'ControlOrMeta+1',
      'ControlOrMeta+Shift+1',
      shortcutKey('next-tab'),
      shortcutKey('prev-tab'),
      shortcutKey('next-task-tab'),
      shortcutKey('prev-task-tab'),
      shortcutKey('nav-back'),
      shortcutKey('nav-forward'),
      shortcutKey('reopen-closed-tab')
    ])
      await press(mainWindow, key)
    await settle(mainWindow)
    expect(await tabState(mainWindow)).toEqual(before)
    expect(await shownTaskId(mainWindow)).toBe(shown)
  })

  test('⏎ presses a control reached by keyboard; after a click it still goes into the task', async ({
    mainWindow
  }) => {
    await openSlayMode(mainWindow)
    const first = await toFirst(mainWindow)

    // A queue row: Tab to the next one, ⏎ shows its task.
    const rows = mainWindow.locator('[data-testid^="slay-mode-queue-row-"]')
    await rows.first().focus()
    await mainWindow.keyboard.press('Tab')
    const focused = await mainWindow.evaluate(
      () => document.activeElement?.closest('[data-testid]')?.getAttribute('data-testid') ?? ''
    )
    expect(focused).toMatch(/^slay-mode-queue-row-/)
    const picked = focused.replace('slay-mode-queue-row-', '')
    expect(picked).not.toBe(first)
    await mainWindow.keyboard.press('Enter')
    await expect.poll(() => shownTaskId(mainWindow)).toBe(picked)
    await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'control')

    // A clicked toggle keeps focus but no ring: ⏎ is Slay Mode's, into the task.
    const queueToggle = mainWindow.getByTestId('slay-mode-toggle-queue')
    await queueToggle.click()
    await queueToggle.click()
    await expect(queueToggle).toBeFocused()
    await expect(queueToggle).toHaveAttribute('aria-pressed', 'true')
    await mainWindow.keyboard.press('Enter')
    await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'task')
    await expect(queueToggle).toHaveAttribute('aria-pressed', 'true')
    await mainWindow.keyboard.press('Shift+Escape')
    await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'control')

    // Exit: Shift+Tab to it from the menu button, ⏎ leaves.
    await mainWindow.getByTestId('slay-mode-menu').focus()
    await mainWindow.keyboard.press('Shift+Tab')
    await expect(mainWindow.getByTestId('slay-mode-exit')).toBeFocused()
    await mainWindow.keyboard.press('Enter')
    await expect(slayMode(mainWindow)).toBeHidden()
  })

  test('the Task panel off and on shows the task again, not "Shown in its task tab"', async ({
    mainWindow
  }) => {
    await openSlayMode(mainWindow)
    await pageHere(mainWindow)
    const toggle = mainWindow.getByTestId('slay-mode-toggle-task')
    await press(mainWindow, 't')
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await press(mainWindow, 't')
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await pageHere(mainWindow)
  })

  test('in the task: ⌘[ / ⌘] still move (the next task shows unfocused); plain keys and Esc are the task’s; only ⇧Esc comes back', async ({
    mainWindow
  }) => {
    await openSlayMode(mainWindow)
    const first = await toFirst(mainWindow)
    await intoTask(mainWindow)

    // Each task shows unfocused: the move hands the keys back to Slay Mode.
    const term = taskPage(mainWindow).locator('.xterm-helper-textarea')
    await mainWindow.keyboard.press(NEXT)
    await expect.poll(() => shownTaskId(mainWindow)).not.toBe(first)
    await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'control')
    await expect(slayMode(mainWindow)).toBeFocused()
    await intoTask(mainWindow)
    await mainWindow.keyboard.press(PREV)
    await expect.poll(() => shownTaskId(mainWindow)).toBe(first)
    await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'control')
    await expect(term).toBeAttached()
    await expect(term).not.toBeFocused()

    // ⏎: into the task again, its terminal focused.
    await intoTask(mainWindow)
    // J, Q, a digit: typed into the shell, none steers.
    await mainWindow.keyboard.type('jq5slzA')
    await echoed(mainWindow, first, 'jq5slzA')
    expect(await shownTaskId(mainWindow)).toBe(first)
    await expect(panel(mainWindow, 'queue')).toBeVisible()

    // Esc with ⌃ or ⌘ is not Unfocus (⇧Esc); plain Esc is the terminal's (Slay Mode stays).
    for (const key of ['Escape', 'Control+Escape', 'Meta+Escape']) {
      await mainWindow.keyboard.press(key)
      await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'task')
    }
    // Clear the shell's line (Esc may have left a prefix pending).
    await mainWindow.keyboard.press('Control+C')
    await mainWindow.keyboard.type('slzB')
    await echoed(mainWindow, first, 'slzB')
    await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'task')
    await mainWindow.keyboard.press('Control+C')

    await mainWindow.keyboard.press('Shift+Escape')
    await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'control')

    // A browser panel passes ⇧Esc on as a synthetic key: it comes back too, keys and all.
    await intoTask(mainWindow)
    await mainWindow.evaluate(() =>
      document.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          code: 'Escape',
          shiftKey: true,
          bubbles: true,
          cancelable: true
        })
      )
    )
    await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'control')
    await expect(slayMode(mainWindow)).toBeFocused()
  })

  test('⇧Esc only leaves the task: on Slay Mode it does nothing (⏎ goes in)', async ({
    mainWindow
  }) => {
    await openSlayMode(mainWindow)
    await pageHere(mainWindow)
    const shown = (await shownTaskId(mainWindow))!
    const term = taskPage(mainWindow).locator('.xterm-helper-textarea')
    const keys = mainWindow.getByTestId('slay-mode-keys')
    /**
     * ⇧Esc on Slay Mode, then ? (the sentinel): the shortcuts open only while the keys are
     * still Slay Mode's. Had ⇧Esc gone into the task, ? would be the task's.
     */
    const shiftEscStays = async (): Promise<void> => {
      await mainWindow.keyboard.press('Shift+Escape')
      await mainWindow.keyboard.press('?')
      await expect(keys).toBeVisible()
      await mainWindow.keyboard.press('Escape')
      await expect(keys).toBeHidden()
      await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'control')
      expect(await shownTaskId(mainWindow)).toBe(shown)
    }

    // Focus on Slay Mode itself, on a control of it, in the task's terminal (no press in it).
    await slayMode(mainWindow).focus()
    await shiftEscStays()
    await mainWindow.getByTestId('slay-mode-exit').focus()
    await shiftEscStays()
    await term.focus()
    await shiftEscStays()

    // From the task: out once, and a second ⇧Esc stays out.
    await intoTask(mainWindow)
    await mainWindow.keyboard.press('Shift+Escape')
    await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'control')
    await shiftEscStays()
    await expect(term).not.toBeFocused()
  })

  test('on Slay Mode with focus in the task’s terminal: J steers, no other key reaches it', async ({
    mainWindow
  }) => {
    await openSlayMode(mainWindow)
    await pageHere(mainWindow)
    const shown = (await shownTaskId(mainWindow))!
    const term = taskPage(mainWindow).locator('.xterm-helper-textarea')
    // A command typed in the task: it prints 421 only if it runs exactly as typed.
    await intoTask(mainWindow)
    await mainWindow.keyboard.type('echo $((40+2))1')
    await mainWindow.keyboard.press('Shift+Escape')
    await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'control')
    // Focus in the terminal without a press in the task (a press hands it the keys).
    await term.focus()
    await expect(term).toBeFocused()
    await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'control')

    // W (no key of Slay Mode's), 7 (digits answer nothing), Backspace, Delete, an arrow,
    // Tab: none reaches the shell.
    for (const key of ['w', '7', 'Backspace', 'Delete', 'ArrowLeft', 'Tab'])
      await mainWindow.keyboard.press(key)
    // ⏎ hands the task the keys; ⏎ again runs the command.
    await mainWindow.keyboard.press('Enter')
    await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'task')
    await expect(term).toBeFocused()
    await mainWindow.keyboard.press('Enter')
    await expect
      .poll(async () => readFullBuffer(mainWindow, getMainSessionId(shown)), { timeout: 10_000 })
      .toMatch(/\r\n421\r\n/)

    await mainWindow.keyboard.press('Shift+Escape')
    await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'control')
    await term.focus()
    await mainWindow.keyboard.press('j')
    await expect.poll(() => shownTaskId(mainWindow)).not.toBe(shown)
    await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'control')
  })

  test('the Agent panel’s terminal keeps its keys: Q types, Esc does not leave', async ({
    mainWindow
  }) => {
    await openSlayMode(mainWindow)
    if ((await mode(mainWindow)) === 'task') await mainWindow.keyboard.press('Shift+Escape')
    const shown = (await shownTaskId(mainWindow))!
    const other = ids.find((id) => id !== shown)!
    const agent = mainWindow.getByTestId('slay-mode-agent')
    if ((await agent.getByTestId('slay-mode-agent-picker').textContent()) !== 'Pick a task')
      await agent.getByTestId('slay-mode-agent-picker').click()
    await mainWindow.getByTestId(`orchestrator-pick-${other}`).first().click()
    const agentTerm = agent.locator('.xterm')
    await expect(agentTerm).toBeVisible({ timeout: 20_000 })

    // A press there is not in the task: Slay Mode's keys, but the terminal is the focus.
    await agentTerm.click()
    await expect(agent.locator('.xterm-helper-textarea')).toBeFocused()
    await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'control')
    await mainWindow.keyboard.type('qslzD')
    await echoed(mainWindow, other, 'qslzD')
    await expect(panel(mainWindow, 'queue')).toBeVisible()
    await mainWindow.keyboard.press('Escape')
    await mainWindow.keyboard.press('Control+C')
    await mainWindow.keyboard.type('slzE')
    await echoed(mainWindow, other, 'slzE')
    await expect(slayMode(mainWindow)).toBeVisible()
    await mainWindow.keyboard.press('Control+C')
    expect(await shownTaskId(mainWindow)).toBe(shown)

    // ⇧Esc there hands the keys back to Slay Mode (not into the task); so after M, which
    // takes the line in the Agent panel's own composer.
    const keys = mainWindow.getByTestId('slay-mode-keys')
    for (const into of ['click', 'm'] as const) {
      if (into === 'click') await agentTerm.click()
      else await mainWindow.keyboard.press('m')
      await expect(agent.locator('.xterm-helper-textarea')).toBeFocused()
      await mainWindow.keyboard.press('Shift+Escape')
      await expect(agent.locator('.xterm-helper-textarea')).not.toBeFocused()
      await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'control')
      await mainWindow.keyboard.press('?')
      await expect(keys).toBeVisible()
      await mainWindow.keyboard.press('Escape')
      await expect(keys).toBeHidden()
    }
    expect(await shownTaskId(mainWindow)).toBe(shown)
  })

  test('the toggle key leaves Slay Mode from the task too', async ({ mainWindow }) => {
    await openSlayMode(mainWindow)
    await intoTask(mainWindow)
    await mainWindow.keyboard.press(TOGGLE)
    await expect(slayMode(mainWindow)).toBeHidden()
  })

  test('a rebound Next Task moves; its old key no longer does', async ({ mainWindow }) => {
    await expect(slayMode(mainWindow)).toBeHidden()
    await rebind(mainWindow, 'Next Task', REBOUND)

    await openSlayMode(mainWindow)
    // From the first, so there is a next.
    const first = await toFirst(mainWindow)

    await press(mainWindow, NEXT)
    await settle(mainWindow)
    expect(await shownTaskId(mainWindow)).toBe(first)
    await press(mainWindow, REBOUND)
    await expect.poll(() => shownTaskId(mainWindow)).not.toBe(first)

    // The ⋯ menu and ? show the new key.
    const rebound = formatKeysForDisplay(REBOUND_KEYS)!
    await mainWindow.getByTestId('slay-mode-menu').click()
    await expect(mainWindow.getByTestId('slay-mode-next')).toContainText(rebound)
    await mainWindow.keyboard.press('Escape')
    await expect(mainWindow.getByRole('menu')).toBeHidden()
    await press(mainWindow, '?')
    await expect(mainWindow.getByTestId('slay-mode-keys')).toContainText(rebound)
    await mainWindow.keyboard.press('Escape')
    await expect(mainWindow.getByTestId('slay-mode-keys')).toBeHidden()
  })

  test('⌘⇧D marks the task shown done, not the one in the tab under Slay Mode', async ({
    mainWindow
  }) => {
    if (await slayMode(mainWindow).isVisible())
      await mainWindow.getByTestId('slay-mode-exit').click()
    await openTaskById(mainWindow, underId)
    await openSlayMode(mainWindow)
    await pageHere(mainWindow)
    const shown = (await shownTaskId(mainWindow))!
    await expect(mainWindow.getByTestId('slay-mode-done-value')).toHaveText('0')

    const tasks = (await seed(mainWindow).getTasks()) as Array<{ id: string; title: string }>
    const shownTitle = tasks.find((t) => t.id === shown)!.title

    await press(mainWindow, shortcutKey('complete-close-tab'))
    // Slay Mode asks first (294-slay-mode-confirm), naming the task shown; ⏎ runs it.
    await expect(mainWindow.getByTestId('slay-mode-confirm')).toContainText(shownTitle)
    await expect(mainWindow.getByTestId('slay-mode-confirm-ok')).toBeFocused()
    await mainWindow.keyboard.press('Enter')
    await expect(mainWindow.getByTestId('slay-mode-confirm')).toHaveCount(0)
    await expect(mainWindow.getByTestId('slay-mode-done-value')).toHaveText('1')
    const status = async (id: string) =>
      ((await seed(mainWindow).getTasks()) as Array<{ id: string; status: string }>).find(
        (t) => t.id === id
      )?.status
    await expect.poll(() => status(shown)).toBe('done')
    expect(await status(underId)).toBe('todo')
    await expect(mainWindow.getByRole('alertdialog')).toHaveCount(0)
  })
})
