/**
 * Consolidated terminal core behavior tests.
 * Merged from: 31-buffer-restore, 32-state-transitions, 34-mode-switch-teardown,
 *              35-tab-rename-persistence, 37-clear-buffer, 55-trailing-output
 */
import { test, expect, seed, clickProject, goHome, resetApp } from '../fixtures/electron'
import { TEST_PROJECT_PATH } from '../fixtures/electron'
import {
  getMainSessionId,
  openTaskTerminal,
  readFullBuffer,
  runCommand,
  switchAgent,
  waitForBufferContains,
  waitForNoPtySession,
  waitForPtySession,
  waitForPtyState
} from '../fixtures/terminal'

// ── Buffer restore ──────────────────────────────────────────────────────────

test.describe('Terminal buffer restore', () => {
  let projectAbbrev: string
  let taskId: string

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const p = await s.createProject({
      name: 'Charlie Restore',
      color: '#f97316',
      path: TEST_PROJECT_PATH
    })
    projectAbbrev = p.name.slice(0, 2).toUpperCase()

    const t = await s.createTask({
      projectId: p.id,
      title: 'Buffer restore task',
      status: 'in_progress'
    })
    taskId = t.id

    await mainWindow.evaluate(
      (id) => window.getTrpcVanillaClient().task.update.mutate({ id, agentId: 'terminal' }),
      taskId
    )
    await s.refreshData()
  })

  test('restores terminal output after navigating away and back', async ({ mainWindow }) => {
    const marker = `RESTORE_${Date.now()}`

    await openTaskTerminal(mainWindow, { projectAbbrev, taskTitle: 'Buffer restore task' })

    const sessionId = getMainSessionId(taskId)
    await waitForPtySession(mainWindow, sessionId)
    await runCommand(mainWindow, sessionId, `echo ${marker}`)
    await waitForBufferContains(mainWindow, sessionId, marker)

    await goHome(mainWindow)
    await clickProject(mainWindow, projectAbbrev)
    await mainWindow.getByText('Buffer restore task').first().click()
    await expect(mainWindow.locator('[data-testid="agent-trigger"]:visible').first()).toBeVisible()

    await waitForPtySession(mainWindow, sessionId)
    const restoredBuffer = await readFullBuffer(mainWindow, sessionId)
    expect(restoredBuffer).toContain(marker)
  })
})

// ── State transitions ───────────────────────────────────────────────────────

test.describe('Terminal state transitions', () => {
  let projectAbbrev: string
  let taskId: string

  test.beforeAll(async ({ mainWindow }) => {
    const s = seed(mainWindow)
    const p = await s.createProject({
      name: 'Delta State',
      color: '#eab308',
      path: TEST_PROJECT_PATH
    })
    projectAbbrev = p.name.slice(0, 2).toUpperCase()

    const t = await s.createTask({
      projectId: p.id,
      title: 'State transition task',
      status: 'in_progress'
    })
    taskId = t.id

    await mainWindow.evaluate(
      (id) => window.getTrpcVanillaClient().task.update.mutate({ id, agentId: 'terminal' }),
      taskId
    )
    await s.refreshData()
  })

  test('reaches idle after startup and stays healthy after command execution', async ({
    mainWindow
  }) => {
    const marker = `STATE_${Date.now()}`

    await openTaskTerminal(mainWindow, { projectAbbrev, taskTitle: 'State transition task' })

    const sessionId = getMainSessionId(taskId)
    await waitForPtySession(mainWindow, sessionId)

    const initialState = await mainWindow.evaluate(
      (id) => window.getTrpcVanillaClient().pty.getState.query({ sessionId: id }),
      sessionId
    )
    expect(['starting', 'idle']).toContain(initialState)

    await waitForPtyState(mainWindow, sessionId, 'idle')

    await runCommand(mainWindow, sessionId, `echo ${marker}`)
    await waitForBufferContains(mainWindow, sessionId, marker)

    await expect
      .poll(async () =>
        mainWindow.evaluate(
          (id) => window.getTrpcVanillaClient().pty.getState.query({ sessionId: id }),
          sessionId
        )
      )
      .toBe('idle')
  })
})

// ── Mode switch teardown ────────────────────────────────────────────────────

test.describe('Agent switch teardown', () => {
  let projectAbbrev: string
  let taskId: string

  test.beforeAll(async ({ mainWindow }) => {
    const s = seed(mainWindow)
    const p = await s.createProject({
      name: 'Mode Teardown',
      color: '#14b8a6',
      path: TEST_PROJECT_PATH
    })
    projectAbbrev = p.name.slice(0, 2).toUpperCase()

    const t = await s.createTask({
      projectId: p.id,
      title: 'Mode teardown task',
      status: 'in_progress'
    })
    taskId = t.id

    await mainWindow.evaluate(
      (id) => window.getTrpcVanillaClient().task.update.mutate({ id, agentId: 'terminal' }),
      taskId
    )
    // AI-mode terminals are idle-gated (TerminalStarter): after the switch to
    // codex, the remounted terminal would show the "Open Codex" gate instead of
    // spawning — seed the `instant` startup mode so the remount spawns directly. The gate
    // itself is 93/97's subject, not this spec's.
    await mainWindow.evaluate(() =>
      window
        .getTrpcVanillaClient()
        .settings.set.mutate({ key: 'terminal_agent_startup', value: 'instant' })
    )
    await s.refreshData()
  })

  test.afterAll(async ({ mainWindow }) => {
    await mainWindow
      .evaluate(() =>
        window
          .getTrpcVanillaClient()
          .settings.set.mutate({ key: 'terminal_agent_startup', value: 'manual' })
      )
      .catch(() => {})
  })

  test('kills previous session and issues create for the new mode', async ({ mainWindow }) => {
    const sessionId = getMainSessionId(taskId)
    const marker = `BEFORE_SWITCH_${Date.now()}`

    await openTaskTerminal(mainWindow, { projectAbbrev, taskTitle: 'Mode teardown task' })
    await waitForPtySession(mainWindow, sessionId)
    await runCommand(mainWindow, sessionId, `echo ${marker}`)
    await waitForBufferContains(mainWindow, sessionId, marker)

    await switchAgent(mainWindow, 'codex')

    const task = await mainWindow.evaluate(
      (id) => window.getTrpcVanillaClient().task.get.query({ id }),
      taskId
    )
    expect(task?.agent_id).toBe('codex')

    await waitForPtySession(mainWindow, sessionId)
    const postSwitchBuffer = await readFullBuffer(mainWindow, sessionId)
    expect(postSwitchBuffer).not.toContain(marker)

    await switchAgent(mainWindow, 'terminal')
    await waitForPtySession(mainWindow, sessionId)
  })
})

// ── Tab rename persistence ──────────────────────────────────────────────────

test.describe('Terminal tab rename persistence', () => {
  let projectAbbrev: string
  let taskId: string

  test.beforeAll(async ({ mainWindow }) => {
    const s = seed(mainWindow)
    const p = await s.createProject({
      name: 'Tab Rename',
      color: '#3b82f6',
      path: TEST_PROJECT_PATH
    })
    projectAbbrev = p.name.slice(0, 2).toUpperCase()

    const t = await s.createTask({ projectId: p.id, title: 'Tab rename task', status: 'todo' })
    taskId = t.id

    await mainWindow.evaluate(
      (id) => window.getTrpcVanillaClient().task.update.mutate({ id, agentId: 'terminal' }),
      taskId
    )
    await s.refreshData()
  })

  test('renamed non-main tab persists in DB and after navigation', async ({ mainWindow }) => {
    const label = `Renamed ${Date.now()}`

    await openTaskTerminal(mainWindow, { projectAbbrev, taskTitle: 'Tab rename task' })
    await mainWindow
      .locator('[data-testid="terminal-tabbar"]:visible [data-testid="terminal-tab-add"]')
      .first()
      .click()
    // + opens its quick menu: a new terminal.
    await mainWindow.getByTestId('terminal-new-terminal').click()

    await expect
      .poll(async () => {
        const tabs = await mainWindow.evaluate(
          (id) => window.getTrpcVanillaClient().taskTerminals.list.query({ taskId: id }),
          taskId
        )
        const nonMain = tabs.find((tab: { id: string; isMain: boolean }) => !tab.isMain)
        return nonMain?.id ?? null
      })
      .not.toBeNull()

    const tabs = await mainWindow.evaluate(
      (id) => window.getTrpcVanillaClient().taskTerminals.list.query({ taskId: id }),
      taskId
    )
    const nonMainTab = tabs.find((tab: { id: string; isMain: boolean }) => !tab.isMain)
    expect(nonMainTab).toBeTruthy()
    const nonMainTabId = nonMainTab!.id

    const tab = mainWindow.getByTestId(`terminal-tab-${nonMainTabId}`)
    await tab.dblclick()
    const input = tab.locator('input')
    await expect(input).toBeVisible()
    await input.fill(label)
    await input.press('Enter')

    await expect(tab.getByText(label)).toBeVisible()

    await expect
      .poll(async () => {
        const list = await mainWindow.evaluate(
          (id) => window.getTrpcVanillaClient().taskTerminals.list.query({ taskId: id }),
          taskId
        )
        const renamed = list.find((t: { id: string }) => t.id === nonMainTabId)
        return renamed?.label ?? null
      })
      .toBe(label)

    await goHome(mainWindow)
    await clickProject(mainWindow, projectAbbrev)
    await mainWindow.getByText('Tab rename task').first().click()
    await expect(
      mainWindow.locator('[data-testid="terminal-tabbar"]:visible').first()
    ).toBeVisible()

    await expect(
      mainWindow.getByTestId(`terminal-tab-${nonMainTabId}`).getByText(label)
    ).toBeVisible()
  })
})

// ── Clear buffer ────────────────────────────────────────────────────────────

test.describe('Terminal clear buffer', () => {
  let projectAbbrev: string
  let taskId: string

  test.beforeAll(async ({ mainWindow }) => {
    const s = seed(mainWindow)
    const p = await s.createProject({
      name: 'Delta Clear',
      color: '#0ea5e9',
      path: TEST_PROJECT_PATH
    })
    projectAbbrev = p.name.slice(0, 2).toUpperCase()

    const t = await s.createTask({
      projectId: p.id,
      title: 'Clear buffer task',
      status: 'in_progress'
    })
    taskId = t.id

    await mainWindow.evaluate(
      (id) => window.getTrpcVanillaClient().task.update.mutate({ id, agentId: 'terminal' }),
      taskId
    )
    await s.refreshData()
  })

  test('clears buffer without killing PTY', async ({ mainWindow }) => {
    const markerA = `CLEAR_A_${Date.now()}`
    const markerB = `CLEAR_B_${Date.now()}`

    await openTaskTerminal(mainWindow, { projectAbbrev, taskTitle: 'Clear buffer task' })

    const sessionId = getMainSessionId(taskId)
    await waitForPtySession(mainWindow, sessionId)

    // Build the marker in the shell: its literal must never occur in input
    // echo, which arrives before command output (and can still look idle).
    await runCommand(
      mainWindow,
      sessionId,
      `printf 'CLEAR_A_%s\\n' '${markerA.slice('CLEAR_A_'.length)}'`
    )
    await waitForBufferContains(mainWindow, sessionId, `${markerA}\r\n`)
    // Wait for shell to be idle (prompt displayed = all PTY output flushed)
    await waitForPtyState(mainWindow, sessionId, 'idle')

    // Clear buffer and capture the seq AT clear time. Anything after this seq
    // is *post-clear* output — markerA cannot appear there regardless of any
    // late PTY redraw, eliminating the race the previous re-clear loop tried
    // to paper over.
    const cleared = (await mainWindow.evaluate(
      (id) => window.getTrpcVanillaClient().pty.clearBuffer.mutate({ sessionId: id }),
      sessionId
    )) as { success: boolean; clearedSeq: number | null }
    expect(cleared.success).toBe(true)
    expect(cleared.clearedSeq).not.toBeNull()

    await expect
      .poll(async () =>
        mainWindow.evaluate(
          (id) => window.getTrpcVanillaClient().pty.exists.query({ sessionId: id }),
          sessionId
        )
      )
      .toBe(true)

    await runCommand(mainWindow, sessionId, `echo ${markerB}`)
    await waitForBufferContains(mainWindow, sessionId, markerB)

    const buffer = await readFullBuffer(mainWindow, sessionId)
    expect(buffer).toContain(markerB)
    // markerA must not appear in any post-clear buffer view.
    expect(buffer).not.toContain(markerA)
  })
})

// ── Restart via shortcut ────────────────────────────────────────────────────

test.describe('Terminal restart shortcut', () => {
  let projectAbbrev: string
  let taskId: string

  test.beforeAll(async ({ mainWindow }) => {
    const s = seed(mainWindow)
    const p = await s.createProject({
      name: 'Qr Restart',
      color: '#a855f7',
      path: TEST_PROJECT_PATH
    })
    projectAbbrev = p.name.slice(0, 2).toUpperCase()

    const t = await s.createTask({
      projectId: p.id,
      title: 'Restart shortcut task',
      status: 'in_progress'
    })
    taskId = t.id

    await mainWindow.evaluate(
      (id) => window.getTrpcVanillaClient().task.update.mutate({ id, agentId: 'terminal' }),
      taskId
    )
    await s.refreshData()
  })

  test('Cmd+Alt+R kills PTY and spawns a fresh session', async ({ mainWindow }) => {
    const marker = `PRE_RESTART_${Date.now()}`

    await openTaskTerminal(mainWindow, { projectAbbrev, taskTitle: 'Restart shortcut task' })

    const sessionId = getMainSessionId(taskId)
    await waitForPtySession(mainWindow, sessionId)
    await runCommand(mainWindow, sessionId, `echo ${marker}`)
    await waitForBufferContains(mainWindow, sessionId, marker)
    await waitForPtyState(mainWindow, sessionId, 'idle')

    // Focus terminal so shortcut reaches the handler
    await mainWindow.evaluate(() => {
      const textareas = document.querySelectorAll('.xterm-helper-textarea')
      const target = textareas[textareas.length - 1] as HTMLTextAreaElement | null
      target?.focus()
    })

    await mainWindow.keyboard.press('Meta+Alt+r')

    // PTY should respawn — wait for a fresh session
    await waitForPtySession(mainWindow, sessionId)
    await waitForPtyState(mainWindow, sessionId, 'idle')

    // Old buffer content should be gone. Allow a beat for the remount to flush
    // the old serialized buffer; assertion polls the in-process buffer.
    await expect
      .poll(async () => (await readFullBuffer(mainWindow, sessionId)).includes(marker), {
        timeout: 5_000
      })
      .toBe(false)
  })
})

// ── Trailing output on exit ─────────────────────────────────────────────────

test.describe('Trailing PTY output on exit', () => {
  let projectAbbrev: string
  let taskId: string

  test.beforeAll(async ({ mainWindow }) => {
    const s = seed(mainWindow)
    const p = await s.createProject({
      name: 'Ux Trailing',
      color: '#f97316',
      path: TEST_PROJECT_PATH
    })
    projectAbbrev = p.name.slice(0, 2).toUpperCase()

    const t = await s.createTask({
      projectId: p.id,
      title: 'Trailing output task',
      status: 'in_progress'
    })
    taskId = t.id

    await mainWindow.evaluate(
      (id) => window.getTrpcVanillaClient().task.update.mutate({ id, agentId: 'terminal' }),
      taskId
    )
    await s.refreshData()
  })

  test('captures final output from a fast-exiting process', async ({ mainWindow }) => {
    const token = String(Date.now())
    const marker = `TRAILING_${token}`

    await openTaskTerminal(mainWindow, { projectAbbrev, taskTitle: 'Trailing output task' })

    const sessionId = getMainSessionId(taskId)
    await waitForPtySession(mainWindow, sessionId)

    // Subscribe before the exit: the hub's short drain buffer may already be
    // reaped when a polling RPC arrives. The delivered stream must retain it.
    await mainWindow.evaluate(
      (id) =>
        new Promise<void>((resolve, reject) => {
          const w = window as unknown as {
            __trailingOutput: string
            __stopTrailingOutput: () => void
          }
          w.__trailingOutput = ''
          const sub = window.getTrpcVanillaClient().pty.onData.subscribe(
            { sessionIds: [id] },
            {
              onStarted: () => resolve(),
              onError: reject,
              onData: ({ data }) => {
                w.__trailingOutput += data
              }
            }
          )
          w.__stopTrailingOutput = () => sub.unsubscribe()
        }),
      sessionId
    )
    const delivered = () =>
      mainWindow.evaluate(
        () => (window as unknown as { __trailingOutput: string }).__trailingOutput
      )
    try {
      // Prove the shell executes input, rather than matching echoed command text.
      await runCommand(mainWindow, sessionId, `printf 'TRAILING_READY_%s\\n' '${token}'`)
      await expect.poll(delivered, { timeout: 10_000 }).toContain(`TRAILING_READY_${token}`)
      await runCommand(mainWindow, sessionId, `printf 'TRAILING_%s\\n' '${token}' && exit 0`)
      await expect.poll(delivered, { timeout: 10_000 }).toContain(marker)
      await waitForNoPtySession(mainWindow, sessionId)
    } finally {
      await mainWindow.evaluate(() =>
        (window as unknown as { __stopTrailingOutput: () => void }).__stopTrailingOutput()
      )
    }
  })
})
