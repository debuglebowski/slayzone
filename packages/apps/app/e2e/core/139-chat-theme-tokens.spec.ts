/**
 * Chat colours come from the theme system, not from fixed Tailwind palette
 * classes: status icons, banners, the question / plan cards, avatars, diff lines
 * and the background-jobs banner all resolve through semantic tokens (success,
 * warning, info, agent, diff-*), so they follow the selected theme and the
 * terminal-panel override theme (TerminalContainer sets chrome vars on the chat
 * subtree).
 *
 * No agent subprocess: the history is seeded straight into the chat's event log on its computer (`chat.testSeedEvents`), which
 * chat.hydrate loads without spawning (startup = manual). The render test also
 * attaches screenshots of every coloured row kind in light + dark.
 */
import type { Locator, Page, TestInfo } from '@playwright/test'
import { test, expect, seed, resetApp, TEST_PROJECT_PATH } from '../fixtures/electron'
import { openTaskViaSearch } from '../fixtures/browser-view'
import { seedChatEvents } from '../fixtures/chat-seed'
import { expandActivities } from '../fixtures/chat-activity'

const TASK = 'Chat theme tokens task'
const EMPTY_TASK = 'Chat theme empty task'
const OVERRIDE_THEME = 'dracula'

async function revealFixture(page: Page): Promise<void> {
  const panel = page.locator('[data-chat-panel]:visible')
  // The timeline shows before its history arrives from the chat's computer (after a
  // reload, a cold read): wait for the rows, not just the scroller.
  await expect(panel.getByRole('button', { name: /^Activities / }).first()).toBeVisible({
    timeout: 20_000
  })
  await expandActivities(panel, 'first')
  await expandActivities(panel)
  const ids = await panel
    .locator('[data-tool-use-id]')
    .evaluateAll((cards) => cards.map((card) => card.getAttribute('data-tool-use-id')!))
  for (const id of ids) {
    const toggle = panel.locator(`[data-tool-use-id=${JSON.stringify(id)}] > div > button`).first()
    if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click()
  }
  // A turn's sub-agents sit behind their own collapsed "Sub-agents" toggle.
  for (const toggle of await panel.getByTestId('chat-sub-agents-toggle').all()) {
    if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click()
  }
  const diagnostics = panel.getByRole('button', { name: 'Agent diagnostics' })
  if (await diagnostics.count()) await diagnostics.click()
  const jobs = page
    .getByTestId('background-jobs-banner')
    .getByRole('button', { name: /jobs? running/ })
  if ((await jobs.getAttribute('aria-expanded')) === 'false') await jobs.click()
}

const result = (overrides: Record<string, unknown>) => ({
  kind: 'result',
  subtype: 'success',
  isError: false,
  durationMs: 1500,
  durationApiMs: 1200,
  numTurns: 1,
  totalCostUsd: 0.0123,
  stopReason: null,
  terminalReason: null,
  text: null,
  modelUsage: {},
  usage: {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0
  },
  permissionDenials: [],
  ...overrides
})

/** One of every timeline row that carries a status / tone colour. */
const EVENTS: Record<string, unknown>[] = [
  {
    kind: 'turn-init',
    sessionId: 'theme-fixture',
    model: 'claude-haiku-5-5',
    cwd: TEST_PROJECT_PATH,
    tools: []
  },
  { kind: 'user-message', text: 'theme-fixture-first-message' },
  {
    kind: 'assistant-thinking',
    messageId: 'm0',
    text: 'Thinking fixture',
    hasSignature: false
  },
  { kind: 'assistant-text', messageId: 'm1', text: 'Assistant reply fixture' },
  {
    kind: 'tool-call',
    id: 'read1',
    name: 'Read',
    input: { file_path: '/repo/src/a.ts' }
  },
  {
    kind: 'tool-result',
    toolUseId: 'read1',
    isError: false,
    rawContent: 'const a = 1',
    structured: null
  },
  {
    kind: 'tool-call',
    id: 'edit1',
    name: 'Edit',
    input: {
      file_path: '/repo/src/b.ts',
      old_string: 'seeded-old-string',
      new_string: 'seeded-new-string'
    }
  },
  {
    kind: 'tool-call',
    id: 'edit2',
    name: 'Edit',
    input: { file_path: '/repo/src/c.ts', old_string: 'x', new_string: 'y' }
  },
  {
    kind: 'tool-result',
    toolUseId: 'edit2',
    isError: false,
    rawContent: 'ok',
    structured: {
      filePath: '/repo/src/c.ts',
      structuredPatch: [
        {
          oldStart: 1,
          oldLines: 2,
          newStart: 1,
          newLines: 2,
          lines: [' const keep = 0', '-const removed = 1', '+const added = 2']
        }
      ]
    }
  },
  {
    kind: 'tool-call',
    id: 'bash1',
    name: 'Bash',
    input: {
      command: 'sleep 600',
      run_in_background: true,
      description: 'Background fixture'
    }
  },
  {
    kind: 'tool-call',
    id: 'todo1',
    name: 'TodoWrite',
    input: {
      todos: [
        {
          content: 'Done todo',
          status: 'completed',
          activeForm: 'Doing done todo'
        },
        {
          content: 'Active todo',
          status: 'in_progress',
          activeForm: 'Doing active todo'
        },
        {
          content: 'Later todo',
          status: 'pending',
          activeForm: 'Doing later todo'
        }
      ]
    }
  },
  {
    kind: 'tool-result',
    toolUseId: 'todo1',
    isError: false,
    rawContent: 'ok',
    structured: null
  },
  {
    kind: 'tool-call',
    id: 'agent2',
    name: 'Agent',
    input: { description: 'Finished sub-agent fixture', prompt: 'p' }
  },
  {
    kind: 'sub-agent',
    phase: 'in-flight',
    toolUseId: 'agent2',
    description: 'Finished sub-agent fixture',
    raw: null
  },
  {
    kind: 'tool-result',
    toolUseId: 'agent2',
    isError: false,
    rawContent: 'ok',
    structured: null
  },
  {
    kind: 'tool-call',
    id: 'plan1',
    name: 'ExitPlanMode',
    input: { plan: '## Plan fixture\n\n- step one\n- step two' }
  },
  {
    kind: 'api-retry',
    attempt: 1,
    maxRetries: 5,
    delayMs: 1000,
    error: 'overloaded'
  },
  {
    kind: 'rate-limit',
    status: 'rejected',
    rateLimitType: 'five_hour',
    resetsAt: null,
    overageStatus: null
  },
  { kind: 'stderr', text: 'stderr fixture line' },
  {
    kind: 'agent-plan',
    explanation: 'Plan explanation fixture',
    steps: [
      { step: 'Completed step', status: 'completed' },
      { step: 'Active step', status: 'inProgress' },
      { step: 'Pending step', status: 'pending' }
    ]
  },
  result({ permissionDenials: [{ tool_use_id: 'plan1' }] }),
  { kind: 'user-message', text: 'theme-fixture-interrupted-turn' },
  { kind: 'interrupted' },
  { kind: 'user-message', text: 'theme-fixture-failed-turn' },
  result({
    subtype: 'error_during_execution',
    isError: true,
    totalCostUsd: 0.0456
  }),
  { kind: 'user-message', text: 'theme-fixture-question-turn' },
  {
    kind: 'tool-call',
    id: 'agent1',
    name: 'Agent',
    input: { description: 'In-flight sub-agent fixture', prompt: 'p' }
  },
  {
    kind: 'sub-agent',
    phase: 'in-flight',
    toolUseId: 'agent1',
    description: 'In-flight sub-agent fixture',
    raw: null
  },
  {
    kind: 'tool-call',
    id: 'ask1',
    name: 'AskUserQuestion',
    input: {
      questions: [
        {
          question: 'Pick a colour fixture?',
          header: 'Colour',
          multiSelect: false,
          options: [
            { label: 'Option A', description: 'First option' },
            { label: 'Option B', description: 'Second option' }
          ]
        }
      ]
    }
  }
]

async function createChatTask(mainWindow: Page, projectId: string, title: string): Promise<string> {
  const task = await seed(mainWindow).createTask({
    projectId,
    title,
    status: 'todo'
  })
  await mainWindow.evaluate(
    (id) =>
      window.getTrpcVanillaClient().task.update.mutate({ id, agentId: 'claude-chat' } as never),
    task.id
  )
  return mainWindow.evaluate(async (id) => {
    const tab = await window
      .getTrpcVanillaClient()
      .taskTerminals.ensureMain.mutate({ taskId: id, mode: 'claude-chat' })
    return tab.id
  }, task.id)
}

/** The scroll container of the chat that shows `text`. */
function chatScroller(mainWindow: Page): Locator {
  return mainWindow.locator('[data-chat-panel]:visible').getByTestId('chat-timeline-scroller')
}

/** Screenshot the chat viewport (incl. overlays like the jobs banner) in scroll slices. */
async function captureChat(
  mainWindow: Page,
  scroller: Locator,
  testInfo: TestInfo,
  name: string,
  { fromTop = true, maxSlices = 12 } = {}
): Promise<void> {
  if (fromTop) await scroller.evaluate((el) => (el.scrollTop = 0))
  for (let i = 0; i < maxSlices; i++) {
    await mainWindow.waitForTimeout(150)
    const box = await scroller.boundingBox()
    if (!box) throw new Error('chat scroller has no box')
    const path = testInfo.outputPath(`${name}-${i}.png`)
    await mainWindow.screenshot({
      path,
      clip: box,
      animations: 'disabled',
      caret: 'hide'
    })
    await testInfo.attach(`${name}-${i}`, { path, contentType: 'image/png' })
    const done = await scroller.evaluate((el) => {
      const before = el.scrollTop
      el.scrollTop = before + el.clientHeight - 48
      return el.scrollTop === before
    })
    if (done) break
  }
}

/** Computed `prop` of the element vs. `var(cssVar)` resolved at the same spot. */
async function resolved(
  target: Locator,
  prop: 'color' | 'background-color' | 'background-image',
  cssVar: string
): Promise<{ actual: string; expected: string; atRoot: string }> {
  return target.evaluate(
    (el, [p, v]) => {
      const probeAt = (parent: Element): string => {
        const probe = document.createElement('span')
        probe.style.setProperty('color', `var(${v})`)
        parent.appendChild(probe)
        const value = getComputedStyle(probe).color
        probe.remove()
        return value
      }
      return {
        actual: getComputedStyle(el).getPropertyValue(p),
        expected: probeAt(el.parentElement ?? el),
        atRoot: probeAt(document.body)
      }
    },
    [prop, cssVar] as const
  )
}

test.describe('Chat theme tokens', () => {
  let projectId = ''
  let startedDark = false

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    startedDark = await mainWindow.evaluate(() =>
      document.documentElement.classList.contains('dark')
    )
    await mainWindow.evaluate(() =>
      window.getTrpcVanillaClient().settings.set.mutate({
        key: 'terminal_agent_startup',
        value: 'manual'
      })
    )
    const p = await seed(mainWindow).createProject({
      name: 'Chat Theme',
      color: '#22d3ee',
      path: TEST_PROJECT_PATH
    })
    projectId = p.id
    const tabId = await createChatTask(mainWindow, projectId, TASK)
    await createChatTask(mainWindow, projectId, EMPTY_TASK)
    // Seeded on the chat's computer, where chat history lives (robustness plan §9;
    // the hub's legacy chat tables are gone once nothing is left to migrate).
    await seedChatEvents(mainWindow, tabId, EVENTS)
    await seed(mainWindow).refreshData()
  })

  test.afterAll(async ({ mainWindow }) => {
    await mainWindow.evaluate(() =>
      window
        .getTrpcVanillaClient()
        .settings.set.mutate({ key: 'terminal_override_theme_id', value: '' })
    )
    await seed(mainWindow).setTheme(startedDark ? 'dark' : 'light')
  })

  // One test per theme: both passes in one test ran 10-28 s against its 30 s budget,
  // and a loaded machine ran it out mid-way. The rows are revealed once, for both.
  test.describe('every coloured row kind', () => {
    test.beforeAll(async ({ mainWindow }) => {
      await openTaskViaSearch(mainWindow, EMPTY_TASK)
      await expect(mainWindow.getByText('Chat with Claude Code')).toBeVisible({
        timeout: 10_000
      })
      await openTaskViaSearch(mainWindow, TASK)
      const scroller = chatScroller(mainWindow)
      await expect(scroller).toBeVisible({ timeout: 10_000 })
      await revealFixture(mainWindow)
      for (const text of [
        'Assistant reply fixture',
        '+ seeded-new-string',
        'In-flight sub-agent fixture',
        'Pick a colour fixture?',
        'Final plan',
        'Turn interrupted',
        'stderr fixture line',
        'Plan explanation fixture'
      ]) {
        await expect(mainWindow.getByText(text).first(), text).toBeVisible()
      }
      await expect(mainWindow.getByText(/API request retried once/)).toBeVisible()
      await expect(mainWindow.getByText('rate limit: rejected')).toBeVisible()

      // The question's options open on a click (rendered for the theme pass).
      await scroller.getByText('Pick a colour fixture?').click()
      await expect(scroller.getByText('Option A', { exact: true })).toBeVisible()
    })

    for (const theme of ['light', 'dark'] as const) {
      test(`renders in ${theme}`, async ({ mainWindow }, testInfo) => {
        const scroller = chatScroller(mainWindow)
        await seed(mainWindow).setTheme(theme)
        const dark = mainWindow.locator('html.dark')
        await (theme === 'dark' ? expect(dark).toBeAttached() : expect(dark).not.toBeAttached())
        await captureChat(mainWindow, scroller, testInfo, `chat-${theme}`)

        // Find-in-chat: <mark> hits + the active case-sensitive toggle.
        await scroller.click({ button: 'right', position: { x: 20, y: 20 } })
        await mainWindow.getByRole('menuitem', { name: /Find in chat/ }).click()
        await mainWindow.getByPlaceholder('Find in chat…').fill('fixture')
        await mainWindow.getByTitle('Case sensitive').click()
        await expect(scroller.locator('mark').first()).toBeVisible()
        await captureChat(mainWindow, scroller, testInfo, `search-${theme}`, {
          fromTop: false,
          maxSlices: 1
        })
        await mainWindow.getByTitle('Case sensitive').click()
        await mainWindow.getByTitle('Close (Escape)').click()

        await openTaskViaSearch(mainWindow, EMPTY_TASK)
        const empty = mainWindow
          .getByText('Chat with Claude Code', { exact: true })
          .locator('xpath=ancestor::div[contains(@class, "inset-0")][1]')
        await expect(empty).toBeVisible()
        await captureChat(mainWindow, empty, testInfo, `empty-${theme}`, {
          maxSlices: 1
        })
        await openTaskViaSearch(mainWindow, TASK)
        await expect(scroller).toBeVisible()
      })
    }
  })

  test('colours follow the terminal override theme', async ({ mainWindow }, testInfo) => {
    await mainWindow.evaluate(
      (id) =>
        window.getTrpcVanillaClient().settings.set.mutate({
          key: 'terminal_override_theme_id',
          value: id
        }),
      OVERRIDE_THEME
    )
    await mainWindow.reload({ waitUntil: 'domcontentloaded' })
    await mainWindow.waitForSelector('#root', { timeout: 10_000 })
    await openTaskViaSearch(mainWindow, TASK)
    const scroller = chatScroller(mainWindow)
    await expect(scroller).toBeVisible({ timeout: 10_000 })
    await revealFixture(mainWindow)

    const checks: Array<[string, Locator, 'color' | 'background-color', string]> = [
      [
        'model icon',
        scroller.locator('button', { hasText: '$0.0123' }).locator('svg').first(),
        'color',
        '--agent-foreground'
      ],
      [
        'settled retry text',
        scroller.getByText(/API request retried once/),
        'color',
        '--muted-foreground'
      ],
      [
        'question tag',
        scroller.getByTestId('ask-card').getByText('Colour', { exact: true }),
        'color',
        '--muted-foreground'
      ],
      [
        'diff added line',
        scroller.getByText('+ seeded-new-string'),
        'color',
        '--diff-added-foreground'
      ],
      [
        'pending job dot',
        mainWindow.locator('li', { hasText: 'Starting' }).locator('span.rounded-full').first(),
        'background-color',
        '--info'
      ]
    ]
    for (const [label, target, prop, cssVar] of checks) {
      const r = await resolved(target, prop, cssVar)
      expect(r.actual, `${label} uses ${cssVar}`).toBe(r.expected)
      expect(r.expected, `${label}: override theme differs from app theme`).not.toBe(r.atRoot)
    }

    await expect(scroller.getByTestId('chat-agent-avatar')).toHaveCount(0)

    await captureChat(mainWindow, scroller, testInfo, `chat-${OVERRIDE_THEME}`)
  })
})
