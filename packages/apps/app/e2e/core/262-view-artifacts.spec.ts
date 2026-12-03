import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { test, expect, resetApp, cliRoot, cliEnv } from '../fixtures/electron'
import { addViewPanel, openViewAddPanel, enableViews } from '../fixtures/views'
import { openChoiceSubmenu } from '../fixtures/task-layout'

// Views own artifacts like tasks do (docs/plans/spaces-and-views.md, phase 2): an agent
// writes one with `slay views artifacts …` (an orchestrator's daily brief); the view's
// Artifacts panel lists and edits it like a task's; an Artifact panel shows one file;
// an agent's later write shows; deleting the view deletes its artifacts.

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SLAY_JS = path.resolve(__dirname, '..', '..', '..', 'cli', 'dist', 'slay.js')

interface ViewStore {
  __slayzone_tabStore: {
    getState: () => {
      views: {
        id: string
        layout: {
          instances: Record<string, { id: string; kind: string; settings: Record<string, unknown> }>
        } | null
      }[]
      createView: (name?: string) => string
      openView: (id: string | null) => void
    }
    setState: (s: object) => void
  }
}

const instancesOf = (page: Page, viewId: string) =>
  page.evaluate((v) => {
    const s = (window as unknown as ViewStore).__slayzone_tabStore.getState()
    return Object.values(s.views.find((x) => x.id === v)?.layout?.instances ?? {})
  }, viewId)

/** The view's artifact on the hub, as an agent reads it. */
const readArtifact = (page: Page, id: string) =>
  page.evaluate(
    (artifactId) => window.getTrpcVanillaClient().artifacts.readContent.query({ id: artifactId }),
    id
  )

test.describe('View artifacts', () => {
  // One story: each test builds on the one before.
  test.describe.configure({ mode: 'serial', timeout: 120_000 })
  let root = ''
  let hub = ''
  let viewId = ''
  let briefId = ''

  /** `slay …` against the app under test, stdin `input`. */
  const slay = (args: string[], input?: string) => {
    const r = spawnSync('node', [SLAY_JS, ...args], {
      env: cliEnv(root),
      input,
      encoding: 'utf8',
      timeout: 30_000
    })
    return { status: r.status, stdout: r.stdout, stderr: r.stderr }
  }

  async function api<T>(route: string): Promise<{ status: number; body: { data: T } }> {
    const res = await fetch(`http://${hub}${route}`, {
      headers: { 'x-slayzone-caller': 'agent' }
    })
    return { status: res.status, body: (await res.json()) as { data: T } }
  }

  test.beforeAll(async ({ electronApp, mainWindow }) => {
    await resetApp(mainWindow)
    await enableViews(mainWindow)
    root = await cliRoot(electronApp)
    hub = cliEnv(root).SLAYZONE_HUB_ADDRESS!
    expect(hub).toBeTruthy()
    await mainWindow.evaluate(() =>
      // The sidebar's view rows are in the Today space (spaces are off by default).
      (window as unknown as ViewStore).__slayzone_tabStore.setState({
        sidebarView: 'tree',
        spacesEnabled: true
      })
    )
  })

  test('an agent writes a daily brief into a view; its Artifacts panel shows and edits it', async ({
    mainWindow: page
  }) => {
    viewId = await page.evaluate(() =>
      (window as unknown as ViewStore).__slayzone_tabStore.getState().createView('Command center')
    )
    const viewPage = page.locator(`[data-testid="view-page"][data-view-id="${viewId}"]`)
    await expect(viewPage).toBeVisible()
    // The view reaches the hub with the saved views (agents name views the hub knows).
    await expect
      .poll(async () => (await api<{ id: string }[]>('/api/views')).body.data.map((v) => v.id), {
        timeout: 15_000
      })
      .toContain(viewId)

    const list = slay(['views', 'list', '--json'])
    expect(list.status, list.stderr).toBe(0)
    expect(JSON.parse(list.stdout)).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: viewId, name: 'Command center' })])
    )
    const created = slay(
      ['views', 'artifacts', 'create', 'daily-brief.md', '--view', 'Command center', '--json'],
      '# Daily brief\n\nShipped v0.9.2.\n'
    )
    expect(created.status, created.stderr).toBe(0)
    const brief = JSON.parse(created.stdout) as { id: string; owner_kind: string }
    expect(brief.owner_kind).toBe('view')
    briefId = brief.id

    // ⋯ Add panel → Artifacts: every file of the view, in the task's own panel.
    await addViewPanel(page, viewPage, 'artifacts')
    const panel = viewPage.getByTestId('view-artifacts-panel')
    await expect(panel).toBeVisible()
    await expect(panel.getByTestId(`artifact-row-${briefId}`)).toBeVisible({ timeout: 15_000 })
    await panel.locator(`[data-testid="artifact-row-${briefId}"] button`).first().click()
    const doc = panel.locator('.ProseMirror').first()
    await expect(doc).toContainText('Shipped v0.9.2.', { timeout: 15_000 })

    // Edit it in place: the editor saves to the hub, as for a task's file.
    await doc.getByText('Shipped v0.9.2.').click()
    await page.keyboard.press('End')
    await page.keyboard.type(' Apple review pending.')
    await expect
      .poll(() => readArtifact(page, briefId), { timeout: 15_000 })
      .toContain('Shipped v0.9.2. Apple review pending.')
    const read = slay(['views', 'artifacts', 'read', briefId.slice(0, 8)])
    expect(read.stdout).toContain('Apple review pending.')

    // The open file is the panel's own, kept with the view's layout.
    await expect
      .poll(async () =>
        (await instancesOf(page, viewId))
          .filter((i) => i.kind === 'artifacts')
          .map((i) => i.settings.activeArtifactId)
      )
      .toEqual([briefId])
  })

  test('Add panel ▸ Artifact opens one file; an agent’s write shows in it', async ({
    mainWindow: page
  }) => {
    const viewPage = page.locator(`[data-testid="view-page"][data-view-id="${viewId}"]`)
    const menu = await openViewAddPanel(page, viewPage)
    const file = page.getByTestId(`view-add-artifact-${briefId}`)
    await openChoiceSubmenu(page, menu.getByTestId('view-add-artifacts'), file)
    await file.click()

    const one = viewPage.getByTestId('view-artifact-panel')
    await expect(one).toBeVisible()
    await expect(one.getByTestId('artifacts-header-title')).toHaveText('daily-brief.md')
    // Just the file: no tree.
    await expect(one.getByTestId('artifacts-sidebar')).toHaveCount(0)
    expect(
      (await instancesOf(page, viewId))
        .filter((i) => i.kind === 'artifact')
        .map((i) => i.settings.artifactId)
    ).toEqual([briefId])

    // The agent rewrites the brief the next day: the open file shows it.
    const write = slay(
      ['views', 'artifacts', 'write', briefId.slice(0, 8)],
      '# Daily brief\n\nTuesday: the remote upload fix landed.\n'
    )
    expect(write.status, write.stderr).toBe(0)
    await expect(one.locator('.ProseMirror').first()).toContainText(
      'Tuesday: the remote upload fix landed.',
      { timeout: 15_000 }
    )
  })

  test('deleting the view deletes its artifacts for good', async ({ mainWindow: page }) => {
    const row = page.locator(`[data-testid="sidebar-view-row"][data-view-id="${viewId}"]`)
    await expect(row).toBeVisible()
    await row.hover()
    await row.getByRole('button', { name: 'Configure Command center' }).click()
    await page.getByTestId('view-config').getByTestId('view-config-more').click()
    await page.getByTestId('view-config-delete').click()
    await page.getByTestId('view-delete-confirm').click()
    await expect(row).toHaveCount(0)

    // Gone on the hub: the file, and the view (once the views are saved).
    await expect
      .poll(async () => (await api<unknown>(`/api/artifacts/${briefId}`)).status, {
        timeout: 15_000
      })
      .toBe(404)
    await expect
      .poll(async () => (await api<{ id: string }[]>('/api/views')).body.data.map((v) => v.id), {
        timeout: 15_000
      })
      .not.toContain(viewId)
  })
})
