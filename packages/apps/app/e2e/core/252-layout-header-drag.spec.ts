import { test, expect, seed, resetApp, TEST_PROJECT_PATH } from '../fixtures/electron'
import {
  box,
  dragTo,
  layoutOf,
  openTaskWithLayout,
  panel,
  settled,
  storedLayout,
  strip,
  stripIds
} from '../fixtures/task-layout'

// A panel alone in its group has no tab strip: its own header is the drag handle
// (the decided design — the whole header drags, no grip). Classic is all such
// panels, so without this no panel of a fresh task could be moved.

/** `[[tabs]]` per column, shown panels only: Classic keeps the panels it hides as columns. */
type Stored = Awaited<ReturnType<typeof storedLayout>>
const visibleShapeOf = (layout: Stored) =>
  (layout?.columns ?? [])
    .map((c) =>
      (c.slots as { hidden?: boolean; tabs: { instanceId: string; hidden?: boolean }[] }[])
        .filter((s) => !s.hidden)
        .map((s) => s.tabs.filter((t) => !t.hidden).map((t) => t.instanceId))
        .filter((tabs) => tabs.length > 0)
    )
    .filter((slots) => slots.length > 0)

/** Agent and Settings, each alone in its own column (only the agent's sessions have a strip). */
const START = layoutOf([
  { id: 'terminal', slots: [{ id: 'terminal', tabs: ['terminal'] }] },
  { id: 'settings', slots: [{ id: 'settings', tabs: ['settings'] }] }
])

test.describe('Layout: drag a panel by its header', () => {
  test.describe.configure({ timeout: 90_000 })
  let projectId = ''
  let n = 0

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const p = await seed(mainWindow).createProject({
      name: 'Header drag',
      color: '#22c55e',
      path: TEST_PROJECT_PATH
    })
    projectId = p.id
  })

  const open = (page: import('@playwright/test').Page) =>
    openTaskWithLayout(page, projectId, `Header drag ${++n}`, START, ['terminal', 'settings'])

  const header = (page: import('@playwright/test').Page, id: string) =>
    panel(page, id).locator('[data-panel-header]').first()

  test('a lone panel dropped on another one by its header merges as a tab', async ({
    mainWindow: page
  }) => {
    const taskId = await open(page)
    await expect.poll(() => stripIds(page)).toEqual(['terminal'])
    const target = await box(panel(page, 'terminal'))
    await dragTo(page, header(page, 'settings'), panel(page, 'terminal'), 0.5, 0.5, async () => {
      await expect(page.locator('[data-testid="layout-drop-indicator"]')).toHaveAttribute(
        'data-drop',
        'merge'
      )
      // The chip follows the pointer, not the dragged panel's left edge.
      const chip = await box(page.locator('[data-testid="layout-drag-chip"]'))
      const px = target.x + target.width * 0.5 + 1
      const py = target.y + target.height * 0.5
      expect(Math.abs(chip.x - px), `chip x ${chip.x} vs pointer ${px}`).toBeLessThan(40)
      expect(Math.abs(chip.y - py), `chip y ${chip.y} vs pointer ${py}`).toBeLessThan(40)
    })
    await expect
      .poll(async () => visibleShapeOf(await storedLayout(page, taskId)))
      .toEqual([[['terminal', 'settings']]])
    await settled(page)
  })

  test("dropped on another panel's header, it joins it in a tab group", async ({
    mainWindow: page
  }) => {
    const taskId = await open(page)
    // The agent's header (its group's session tabs): its top edge, where the body would
    // stack it above.
    const agentHeader = strip(page).getByTestId('terminal-tabbar')
    const target = await box(agentHeader)
    await dragTo(page, header(page, 'settings'), agentHeader, 0.6, 0.5, async () => {
      await expect(page.locator('[data-testid="layout-drop-indicator"]')).toHaveAttribute(
        'data-drop',
        'merge'
      )
      // The header itself lights up, labelled, where the pointer is.
      const band = page.getByTestId('layout-drop-header')
      await expect(band).toHaveText('Add as tab')
      const b = await box(band)
      expect(Math.abs(b.y - target.y)).toBeLessThan(3)
      expect(Math.abs(b.height - target.height)).toBeLessThan(3)
    })
    await expect
      .poll(async () => visibleShapeOf(await storedLayout(page, taskId)))
      .toEqual([[['terminal', 'settings']]])
    await settled(page)
  })

  test('dropped on the bottom of another panel, it stacks below it; terminals stay lit meanwhile', async ({
    mainWindow: page
  }) => {
    const taskId = await open(page)
    await dragTo(page, header(page, 'settings'), panel(page, 'terminal'), 0.5, 0.92, async () => {
      await expect(page.locator('[data-testid="layout-drop-indicator"]')).toHaveAttribute(
        'data-drop',
        'after'
      )
      // Nothing moves while dragging: the agent is not covered or paused.
      await expect(panel(page, 'terminal').getByTestId('agent-resize-cover')).toHaveCount(0)
    })
    await expect
      .poll(async () => visibleShapeOf(await storedLayout(page, taskId)))
      .toEqual([[['terminal'], ['settings']]])
    await settled(page)
    // Stacked on screen too: the same column, Settings below the agent.
    const agent = await box(panel(page, 'terminal'))
    const settings = await box(panel(page, 'settings'))
    expect(Math.abs(agent.x - settings.x)).toBeLessThan(2)
    expect(settings.y).toBeGreaterThan(agent.y + agent.height - 2)
  })

  test('stacked panels go side by side, however many hidden panels Classic keeps', async ({
    mainWindow: page
  }) => {
    const hidden = [
      'browser',
      'editor',
      'diff',
      'artifacts',
      'processes',
      'web:aaaa1111',
      'web:bbbb2222'
    ]
    const stacked = layoutOf([
      {
        id: 'terminal',
        slots: [
          { id: 'terminal', tabs: ['terminal'] },
          { id: 's-settings', tabs: ['settings'] }
        ]
      },
      ...hidden.map((id) => ({ id, slots: [{ id, tabs: [id], hidden: true }] }))
    ])
    const taskId = await openTaskWithLayout(page, projectId, `Header drag ${++n}`, stacked, [
      'terminal',
      'settings'
    ])
    await dragTo(page, header(page, 'settings'), panel(page, 'terminal'), 0.95, 0.5, async () => {
      await expect(page.locator('[data-testid="layout-drop-indicator"]')).toHaveAttribute(
        'data-drop',
        'right'
      )
    })
    await expect
      .poll(async () => visibleShapeOf(await storedLayout(page, taskId)))
      .toEqual([[['terminal']], [['settings']]])
    await settled(page)
    const agent = await box(panel(page, 'terminal'))
    const settings = await box(panel(page, 'settings'))
    expect(settings.x).toBeGreaterThan(agent.x + agent.width - 2)
  })

  test('dropped on the left edge of another panel, it moves to its own column there', async ({
    mainWindow: page
  }) => {
    const taskId = await open(page)
    await dragTo(page, header(page, 'settings'), panel(page, 'terminal'), 0.08, 0.5)
    await expect
      .poll(async () => visibleShapeOf(await storedLayout(page, taskId)))
      .toEqual([[['settings']], [['terminal']]])
    await settled(page)
  })
  test('the panel left alone in a column fills it, whatever its stored weight', async ({
    mainWindow: page
  }) => {
    // Settings stacked under the editor at a quarter of the column; the editor leaves.
    const stacked = layoutOf([
      { id: 'terminal', slots: [{ id: 'terminal', tabs: ['terminal'] }] },
      {
        id: 'right',
        slots: [
          { id: 's-editor', tabs: ['editor'], weight: 0.75 },
          { id: 's-settings', tabs: ['settings'], weight: 0.25 }
        ]
      }
    ])
    const taskId = await openTaskWithLayout(page, projectId, `Header drag ${++n}`, stacked, [
      'terminal',
      'editor',
      'settings'
    ])
    await dragTo(page, header(page, 'editor'), panel(page, 'terminal'), 0.5, 0.5)
    await expect
      .poll(async () => visibleShapeOf(await storedLayout(page, taskId)))
      .toEqual([[['terminal', 'editor']], [['settings']]])
    await settled(page)
    // The merged group shows one of its two tabs; it spans the strip's full height.
    const t = await box(
      strip(page)
        .locator('[data-panel-id="terminal"]:visible, [data-panel-id="editor"]:visible')
        .first()
    )
    await expect
      .poll(async () => Math.abs((await box(panel(page, 'settings'))).height - t.height))
      .toBeLessThan(40)
  })
})
