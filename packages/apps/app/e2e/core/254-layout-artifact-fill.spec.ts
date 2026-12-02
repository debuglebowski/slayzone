import type { Locator, Page } from '@playwright/test'
import { test, expect, seed, resetApp, TEST_PROJECT_PATH } from '../fixtures/electron'
import { layoutOf, panel } from '../fixtures/task-layout'

// Fill (⋯ → Fill) belongs to the panel, not the file: the Artifacts panel and an
// Artifact panel showing the same file fill independently, and each panel's Fill
// is saved with its own state (tasks.panel_instance_state).

type StoredTask = {
  id: string
  panel_instance_state?: Record<string, Record<string, unknown>> | null
}

async function storedTask(page: Page, taskId: string): Promise<StoredTask | undefined> {
  return ((await seed(page).getTasks()) as StoredTask[]).find((t) => t.id === taskId)
}

const header = (p: Locator): Locator => p.getByTestId('artifacts-header')

async function toggleFill(page: Page, p: Locator): Promise<void> {
  // A filled panel's header slides in from the top edge.
  await p.hover({ position: { x: 40, y: 3 } })
  await header(p).getByRole('button', { name: 'More artifact actions' }).click()
  await page.getByRole('button', { name: 'Fill', exact: true }).click()
}

test.describe('Artifact Fill is per panel', () => {
  test.describe.configure({ timeout: 90_000 })
  let projectId = ''

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const p = await seed(mainWindow).createProject({
      name: 'Artifact fill',
      color: '#a855f7',
      path: TEST_PROJECT_PATH
    })
    projectId = p.id
  })

  test('filling one panel leaves the other showing the same file alone', async ({
    mainWindow: page
  }) => {
    const s = seed(page)
    const t = await s.createTask({ projectId, title: 'Fill per panel', status: 'todo' })
    const notes = (await s.createArtifact({
      taskId: t.id,
      title: 'notes.md',
      content: '# Notes'
    })) as { id: string }
    const pinned = `artifact:${notes.id.slice(0, 8)}`
    const layout = layoutOf(
      [
        { id: 'artifacts', slots: [{ id: 'artifacts', tabs: ['artifacts'] }] },
        { id: pinned, slots: [{ id: pinned, tabs: [pinned] }] }
      ],
      { [pinned]: { artifactId: notes.id } }
    )
    await s.updateTask({ id: t.id, panelLayout: layout, activeArtifactId: notes.id } as Parameters<
      typeof s.updateTask
    >[0])
    await s.refreshData()
    const artifacts = panel(page, 'artifacts')
    const single = panel(page, pinned)
    await expect(async () => {
      await page.evaluate((id) => {
        const fn = (window as Window & { __slayzone_openTask?: (i: string) => void })
          .__slayzone_openTask
        if (!fn) throw new Error('__slayzone_openTask not exposed yet')
        fn(id)
      }, t.id)
      await expect(artifacts.getByRole('heading', { name: 'Notes' })).toBeVisible({
        timeout: 5_000
      })
      await expect(single).toBeVisible({ timeout: 5_000 })
    }).toPass({ timeout: 20_000 })

    await toggleFill(page, single)
    await expect(header(single)).toHaveAttribute('data-fill', 'true')
    await expect(header(artifacts)).not.toHaveAttribute('data-fill', 'true')
    await expect
      .poll(async () => (await storedTask(page, t.id))?.panel_instance_state?.[pinned]?.fill)
      .toBe(true)
    expect((await storedTask(page, t.id))?.panel_instance_state?.artifacts?.fill).toBeUndefined()

    // And the other way round: the Artifacts panel fills on its own.
    await toggleFill(page, artifacts)
    await expect(header(artifacts)).toHaveAttribute('data-fill', 'true')
    await toggleFill(page, single)
    await expect(header(single)).not.toHaveAttribute('data-fill', 'true')
    await expect(header(artifacts)).toHaveAttribute('data-fill', 'true')
  })
})
