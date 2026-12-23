import { test, expect, seed, resetApp, TEST_PROJECT_PATH } from '../fixtures/electron'
import { box, layoutOf, panel } from '../fixtures/task-layout'

// Every panel's header is the same height, so headers side by side line up —
// with an artifact open too (its toolbar sits in the header).

const PINNED = 'artifact:aaaa1111'
const KINDS = [
  'terminal',
  'browser',
  'editor',
  'diff',
  'artifacts',
  PINNED,
  'settings',
  'processes'
]

test.describe('Layout: panel headers line up', () => {
  test('each panel header is 40px tall', async ({ mainWindow: page }) => {
    await resetApp(page)
    const s = seed(page)
    const p = await s.createProject({
      name: 'Header heights',
      color: '#f59e0b',
      path: TEST_PROJECT_PATH
    })
    const t = await s.createTask({ projectId: p.id, title: 'Headers', status: 'todo' })
    const notes = (await s.createArtifact({
      taskId: t.id,
      title: 'notes.md',
      content: '# Notes'
    })) as { id: string }
    const layout = layoutOf(
      KINDS.map((id) => ({ id, slots: [{ id: `s-${id}`, tabs: [id] }] })),
      { [PINNED]: { artifactId: notes.id } }
    )
    await s.updateTask({ id: t.id, panelLayout: layout } as Parameters<typeof s.updateTask>[0])
    await s.refreshData()
    await expect(async () => {
      await page.evaluate((id) => {
        const fn = (window as Window & { __slayzone_openTask?: (i: string) => void })
          .__slayzone_openTask
        if (!fn) throw new Error('__slayzone_openTask not exposed yet')
        fn(id)
      }, t.id)
      for (const id of KINDS) await expect(panel(page, id)).toBeVisible({ timeout: 5_000 })
    }).toPass({ timeout: 20_000 })
    // The pinned panel shows its file (its toolbar is in the header).
    await expect(panel(page, PINNED)).toContainText('notes.md')

    const heights: Record<string, number> = {}
    for (const id of KINDS) {
      // The agent's header is its tab group's (sessions stand there as tabs), above the panel.
      const header =
        id === 'terminal'
          ? page.locator('[data-panel-header][data-testid="terminal-tabbar"]:visible')
          : panel(page, id).locator('[data-panel-header]:visible').first()
      await expect(header).toBeVisible()
      heights[id] = Math.round((await box(header)).height)
    }
    expect(heights).toEqual(Object.fromEntries(KINDS.map((id) => [id, 40])))
  })
})
