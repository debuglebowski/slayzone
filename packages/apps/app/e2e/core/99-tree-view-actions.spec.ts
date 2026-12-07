import { test, expect, seed, resetApp, TEST_PROJECT_PATH } from '../fixtures/electron'
import { patchTreeStore, showProjectsTreeOnly } from '../fixtures/tree-store'
import type { Page } from '@playwright/test'

// `tree*` display settings go to the shown space's Projects block; the rest to the store.
const patchStore = patchTreeStore

async function setTabs(page: Page, taskIds: string[]) {
  await page.evaluate((ids) => {
    const store = (
      window as unknown as { __slayzone_tabStore?: { setState: (s: unknown) => void } }
    ).__slayzone_tabStore
    if (!store) throw new Error('__slayzone_tabStore not exposed')
    const tabs: Array<{ type: 'home' } | { type: 'task'; taskId: string; title: string }> = [
      { type: 'home' }
    ]
    for (const id of ids) tabs.push({ type: 'task', taskId: id, title: 'tab' })
    store.setState({ tabs, activeTabIndex: 0 })
  }, taskIds)
}

async function ensureProjectExpanded(page: Page, projectName: string) {
  const trigger = page.getByRole('button', { name: `Expand ${projectName}` }).first()
  if (await trigger.isVisible({ timeout: 200 }).catch(() => false)) {
    await trigger.click({ force: true }).catch(() => {})
  }
}

async function killAllPtys(page: Page) {
  await page.evaluate(async () => {
    const c = window.getTrpcVanillaClient()
    const list = await c.pty.list.query()
    for (const p of list) await c.pty.kill.mutate({ sessionId: p.sessionId }).catch(() => {})
  })
}

function taskRow(page: Page, taskId: string) {
  return page.locator(`[data-sidebar-tree-item="task"][data-task-id="${taskId}"]`)
}

async function rightClickRow(page: Page, taskId: string) {
  const row = taskRow(page, taskId)
  await row.click({ button: 'right' })
}

function menuItem(page: Page, name: RegExp | string) {
  return page.getByRole('menuitem', { name }).first()
}

function radioItem(page: Page, name: RegExp | string) {
  return page.getByRole('menuitemradio', { name }).first()
}

async function confirmAlert(page: Page, action: 'Delete' | 'Archive') {
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toBeVisible({ timeout: 3_000 })
  await dialog.getByRole('button', { name: action, exact: true }).click()
  await expect(dialog).toBeHidden({ timeout: 3_000 })
}

/** Hover a submenu trigger by its visible label. Radix only mounts nested
 * `ContextMenuSubContent` after the parent trigger is hovered. */
async function hoverSubmenu(page: Page, label: string) {
  const trigger = page.getByRole('menuitem', { name: label }).first()
  await trigger.waitFor({ state: 'visible', timeout: 3_000 })
  await trigger.hover()
  await page.waitForTimeout(150)
}

/** The move dialog the "Move to" pick opens: confirm it (a move can't be undone). */
async function confirmMove(page: Page) {
  const dialog = page.getByTestId('move-task-dialog')
  await expect(dialog).toBeVisible({ timeout: 3_000 })
  const confirm = dialog.getByTestId('move-task-confirm')
  await expect(confirm).toBeEnabled({ timeout: 5_000 })
  await confirm.click()
  await expect(dialog).toBeHidden({ timeout: 5_000 })
}

async function getTaskById(page: Page, id: string) {
  const tasks = await seed(page).getTasks()
  return tasks.find((t: { id: string }) => t.id === id)
}

test.describe('TreeView actions', () => {
  let projectId: string
  let otherProjectId: string
  const projectName = 'Tree Actions'
  const otherName = 'Tree Actions Other'

  // Reassigned every beforeEach (wipe + reseed).
  let rootA: string
  let rootB: string
  let rootC: string
  let rootD: string

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    // The project tree alone, so each task row shows once.
    await showProjectsTreeOnly(mainWindow)
    const s = seed(mainWindow)
    const p = await s.createProject({
      name: projectName,
      color: '#9333ea',
      path: TEST_PROJECT_PATH
    })
    projectId = p.id
    const op = await s.createProject({ name: otherName, color: '#16a34a', path: TEST_PROJECT_PATH })
    otherProjectId = op.id
  })

  test.beforeEach(async ({ mainWindow }) => {
    await killAllPtys(mainWindow)

    // Wipe every task in both projects so each test starts identical.
    await mainWindow.evaluate(
      async ({ pid, oid }) => {
        const c = window.getTrpcVanillaClient()
        const all = await c.task.getAll.query()
        const ids = all
          .filter((t: { project_id: string }) => t.project_id === pid || t.project_id === oid)
          .map((t: { id: string }) => t.id)
        if (ids.length > 0) await c.task.deleteMany.mutate({ ids })
      },
      { pid: projectId, oid: otherProjectId }
    )

    const s = seed(mainWindow)
    rootA = (await s.createTask({ projectId, title: 'TA A', status: 'in_progress' })).id
    rootB = (await s.createTask({ projectId, title: 'TA B', status: 'in_progress' })).id
    rootC = (await s.createTask({ projectId, title: 'TA C', status: 'in_progress' })).id
    rootD = (await s.createTask({ projectId, title: 'TA D', status: 'in_progress' })).id
    await mainWindow.evaluate(
      (ids) =>
        window
          .getTrpcVanillaClient()
          .task.reorder.mutate({ taskIds: [ids.a, ids.b, ids.c, ids.d] }),
      {
        a: rootA,
        b: rootB,
        c: rootC,
        d: rootD
      }
    )

    // Remount TreeView with a clean filter set.
    await patchStore(mainWindow, { sidebarView: 'projects' })
    await patchStore(mainWindow, {
      sidebarView: 'tree',
      selectedProjectId: projectId,
      treeStatusFilter: ['in_progress', 'todo', 'done'],
      treeShowSubtasks: true,
      treeShowAllSubtasks: false,
      treeShowOnlyActive: false,
      treeShowClosedTemporary: true,
      treeCrossOutDone: false,
      treeShowStatus: false,
      treeShowPriority: false,
      treeShowWorktree: false,
      treeGroupBy: 'status',
      treeOrderBy: 'manual',
      treeOrderDir: 'asc',
      treeGroupTemporary: true,
      treeShowEmptyGroups: false
    })
    // Tree filters projects to those with open tabs / active session tasks.
    // Without at least one tab, the project doesn't render — pin rootA.
    await setTabs(mainWindow, [rootA])
    await s.refreshData()
    await ensureProjectExpanded(mainWindow, projectName)
    await expect(taskRow(mainWindow, rootA)).toBeVisible({ timeout: 5_000 })
    await expect(taskRow(mainWindow, rootB)).toBeVisible()
  })

  test('bulk delete via context menu removes all selected tasks', async ({ mainWindow }) => {
    await taskRow(mainWindow, rootA).click()
    await taskRow(mainWindow, rootB).click({ modifiers: ['Meta'] })
    await taskRow(mainWindow, rootC).click({ modifiers: ['Meta'] })

    await rightClickRow(mainWindow, rootB)
    await menuItem(mainWindow, /Delete 3 tasks/).click()
    await confirmAlert(mainWindow, 'Delete')

    await expect
      .poll(
        async () => {
          const all = await seed(mainWindow).getTasks()
          const ids = new Set(all.map((t: { id: string }) => t.id))
          return {
            hasA: ids.has(rootA),
            hasB: ids.has(rootB),
            hasC: ids.has(rootC),
            hasD: ids.has(rootD)
          }
        },
        { timeout: 5_000 }
      )
      .toEqual({ hasA: false, hasB: false, hasC: false, hasD: true })
  })

  test('bulk archive via context menu sets archived_at on all selected', async ({ mainWindow }) => {
    await taskRow(mainWindow, rootA).click()
    await taskRow(mainWindow, rootB).click({ modifiers: ['Meta'] })

    await rightClickRow(mainWindow, rootA)
    await menuItem(mainWindow, /Archive 2 tasks/).click()
    await confirmAlert(mainWindow, 'Archive')

    await expect
      .poll(
        async () => {
          const a = await getTaskById(mainWindow, rootA)
          const b = await getTaskById(mainWindow, rootB)
          const c = await getTaskById(mainWindow, rootC)
          return {
            aArchived: !!a?.archived_at,
            bArchived: !!b?.archived_at,
            cArchived: !!c?.archived_at
          }
        },
        { timeout: 5_000 }
      )
      .toEqual({ aArchived: true, bArchived: true, cArchived: false })
  })

  test('bulk status change via context menu submenu sets all selected to todo', async ({
    mainWindow
  }) => {
    await taskRow(mainWindow, rootA).click()
    await taskRow(mainWindow, rootB).click({ modifiers: ['Meta'] })
    await taskRow(mainWindow, rootC).click({ modifiers: ['Meta'] })

    await rightClickRow(mainWindow, rootA)
    await hoverSubmenu(mainWindow, 'Status')
    await radioItem(mainWindow, /Todo/).click()

    await expect
      .poll(
        async () => {
          const a = await getTaskById(mainWindow, rootA)
          const b = await getTaskById(mainWindow, rootB)
          const c = await getTaskById(mainWindow, rootC)
          return [a?.status, b?.status, c?.status]
        },
        { timeout: 5_000 }
      )
      .toEqual(['todo', 'todo', 'todo'])
  })

  test.describe('completing a parent with open subtasks', () => {
    let openSub: string
    let doneSub: string
    let otherOpenSub: string

    test.beforeEach(async ({ mainWindow }) => {
      const s = seed(mainWindow)
      await s.setSetting('complete_task_subtasks', 'ask')
      await s.setSetting('complete_task_pinned', 'ask')
      openSub = (await s.createTask({ projectId, parentId: rootA, title: 'TA A1', status: 'todo' }))
        .id
      doneSub = (await s.createTask({ projectId, parentId: rootA, title: 'TA A2', status: 'done' }))
        .id
      otherOpenSub = (
        await s.createTask({ projectId, parentId: rootA, title: 'TA A3', status: 'in_progress' })
      ).id
      await s.refreshData()
    })

    async function completeRootA(page: Page) {
      await rightClickRow(page, rootA)
      await hoverSubmenu(page, 'Status')
      await radioItem(page, /Done/).click()
      const dialog = page.getByTestId('complete-task-dialog')
      await expect(dialog).toBeVisible({ timeout: 3_000 })
      await expect(dialog).toContainText('Complete “TA A”?')
      await expect(dialog).toContainText('Open subtasks2 of 2')
      return dialog
    }

    const statuses = (page: Page, ids: string[]) =>
      Promise.all(ids.map(async (id) => (await getTaskById(page, id))?.status))

    test('completes the task with only the picked subtasks', async ({ mainWindow }) => {
      const dialog = await completeRootA(mainWindow)
      await dialog.getByTestId(`complete-subtask-${openSub}`).click()
      await expect(dialog).toContainText('Open subtasks1 of 2')
      await expect(dialog.getByTestId('complete-task-main')).toHaveText('Complete + 1')
      await dialog.getByTestId('complete-task-main').click()
      await expect(dialog).toBeHidden({ timeout: 3_000 })

      await expect
        .poll(() => statuses(mainWindow, [rootA, openSub, doneSub, otherOpenSub]), {
          timeout: 5_000
        })
        .toEqual(['done', 'todo', 'done', 'done'])
    })

    test('"Complete the task only" leaves the subtasks as they were', async ({ mainWindow }) => {
      const dialog = await completeRootA(mainWindow)
      await dialog.getByTestId('complete-task-menu').click()
      await mainWindow.getByTestId('complete-task-only').click()
      await expect(dialog).toBeHidden({ timeout: 3_000 })

      await expect
        .poll(async () => (await getTaskById(mainWindow, rootA))?.status, { timeout: 5_000 })
        .toBe('done')
      expect(await statuses(mainWindow, [openSub, otherOpenSub])).toEqual(['todo', 'in_progress'])
    })

    test('Cancel changes nothing', async ({ mainWindow }) => {
      const dialog = await completeRootA(mainWindow)
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
      await expect(dialog).toBeHidden({ timeout: 3_000 })

      expect(await statuses(mainWindow, [rootA, openSub])).toEqual(['in_progress', 'todo'])
    })

    test('a default picked in the dialog applies next time without asking', async ({
      mainWindow
    }) => {
      const dialog = await completeRootA(mainWindow)
      await dialog.getByTestId('complete-settings').click()
      await mainWindow.getByTestId('complete-default-all').click()
      await mainWindow.keyboard.press('Escape')
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
      await expect(dialog).toBeHidden({ timeout: 3_000 })
      expect((await getTaskById(mainWindow, rootA))?.status).toBe('in_progress')

      await rightClickRow(mainWindow, rootA)
      await hoverSubmenu(mainWindow, 'Status')
      await radioItem(mainWindow, /Done/).click()

      await expect
        .poll(() => statuses(mainWindow, [rootA, openSub, otherOpenSub]), { timeout: 5_000 })
        .toEqual(['done', 'done', 'done'])
      await expect(mainWindow.getByTestId('complete-task-dialog')).toBeHidden()
    })

    test('a pinned task: unpinned when completed, unless kept', async ({ mainWindow }) => {
      await mainWindow.evaluate(
        (id) => window.getTrpcVanillaClient().task.update.mutate({ id, pinned: true }),
        rootA
      )
      await seed(mainWindow).refreshData()

      const dialog = await completeRootA(mainWindow)
      await expect(dialog.getByTestId('complete-pinned')).toContainText('This task is pinned')
      await expect(dialog.getByTestId('complete-pin-unpin')).toHaveAttribute('aria-checked', 'true')
      await dialog.getByTestId('complete-task-main').click()
      await expect(dialog).toBeHidden({ timeout: 3_000 })

      await expect
        .poll(
          async () => {
            const t = await getTaskById(mainWindow, rootA)
            return [t?.status, t?.pinned]
          },
          { timeout: 5_000 }
        )
        .toEqual(['done', false])
    })
  })

  test('bulk priority change via context menu submenu sets all selected to urgent', async ({
    mainWindow
  }) => {
    await taskRow(mainWindow, rootA).click()
    await taskRow(mainWindow, rootB).click({ modifiers: ['Meta'] })

    await rightClickRow(mainWindow, rootA)
    await hoverSubmenu(mainWindow, 'Priority')
    await radioItem(mainWindow, /Urgent/).click()

    await expect
      .poll(
        async () => {
          const a = await getTaskById(mainWindow, rootA)
          const b = await getTaskById(mainWindow, rootB)
          return [a?.priority, b?.priority]
        },
        { timeout: 5_000 }
      )
      .toEqual([1, 1])
  })

  test('bulk block toggle via context menu marks all selected blocked', async ({ mainWindow }) => {
    await taskRow(mainWindow, rootA).click()
    await taskRow(mainWindow, rootB).click({ modifiers: ['Meta'] })

    await rightClickRow(mainWindow, rootA)
    await menuItem(mainWindow, /^Block$/).click()

    await expect
      .poll(
        async () => {
          const a = await getTaskById(mainWindow, rootA)
          const b = await getTaskById(mainWindow, rootB)
          const c = await getTaskById(mainWindow, rootC)
          return [!!a?.is_blocked, !!b?.is_blocked, !!c?.is_blocked]
        },
        { timeout: 5_000 }
      )
      .toEqual([true, true, false])
  })

  test('bulk move-to-project via context menu reassigns all selected', async ({ mainWindow }) => {
    await taskRow(mainWindow, rootA).click()
    await taskRow(mainWindow, rootB).click({ modifiers: ['Meta'] })

    await rightClickRow(mainWindow, rootA)
    await hoverSubmenu(mainWindow, 'Move to')
    await radioItem(mainWindow, new RegExp(otherName)).click()
    await confirmMove(mainWindow)

    await expect
      .poll(
        async () => {
          const a = await getTaskById(mainWindow, rootA)
          const b = await getTaskById(mainWindow, rootB)
          const c = await getTaskById(mainWindow, rootC)
          return [a?.project_id, b?.project_id, c?.project_id]
        },
        { timeout: 5_000 }
      )
      .toEqual([otherProjectId, otherProjectId, projectId])
  })

  test('move-to-project brings the subtasks along after the dialog confirms', async ({
    mainWindow
  }) => {
    const child = (
      await seed(mainWindow).createTask({
        projectId,
        title: 'TA A child',
        status: 'in_progress',
        parentId: rootA
      })
    ).id
    await rightClickRow(mainWindow, rootA)
    await hoverSubmenu(mainWindow, 'Move to')
    await radioItem(mainWindow, new RegExp(otherName)).click()

    const dialog = mainWindow.getByTestId('move-task-dialog')
    await expect(dialog.getByText('Bring subtasks (1)')).toBeVisible({ timeout: 5_000 })
    await expect(dialog.getByTestId('move-task-include-subtasks')).toBeChecked()
    // Nothing moves before the confirm.
    expect((await getTaskById(mainWindow, rootA))?.project_id).toBe(projectId)
    await confirmMove(mainWindow)

    await expect
      .poll(
        async () => {
          const a = await getTaskById(mainWindow, rootA)
          const c = await getTaskById(mainWindow, child)
          return [a?.project_id, c?.project_id, c?.parent_id]
        },
        { timeout: 5_000 }
      )
      .toEqual([otherProjectId, otherProjectId, rootA])
  })

  test('moving a subtask alone explains the detach, then detaches it', async ({ mainWindow }) => {
    const child = (
      await seed(mainWindow).createTask({
        projectId,
        title: 'TA lone child',
        status: 'in_progress',
        parentId: rootB
      })
    ).id
    await seed(mainWindow).refreshData()
    await expect(taskRow(mainWindow, child)).toBeVisible({ timeout: 5_000 })
    await rightClickRow(mainWindow, child)
    await hoverSubmenu(mainWindow, 'Move to')
    await radioItem(mainWindow, new RegExp(otherName)).click()

    const notice = mainWindow.getByTestId('move-task-detach-notice')
    await expect(notice).toBeVisible({ timeout: 5_000 })
    await expect(notice).toContainText('TA B')
    // Enter confirms (focus starts on the dialog's form, not the project picker).
    const dialog = mainWindow.getByTestId('move-task-dialog')
    await expect(dialog.getByTestId('move-task-confirm')).toBeEnabled({ timeout: 5_000 })
    await mainWindow.keyboard.press('Enter')
    await expect(dialog).toBeHidden({ timeout: 5_000 })

    await expect
      .poll(
        async () => {
          const c = await getTaskById(mainWindow, child)
          return [c?.project_id, c?.parent_id]
        },
        { timeout: 5_000 }
      )
      .toEqual([otherProjectId, null])
  })

  test('single delete via context menu removes only that row', async ({ mainWindow }) => {
    await rightClickRow(mainWindow, rootB)
    await menuItem(mainWindow, /^Delete$/).click()
    await confirmAlert(mainWindow, 'Delete')

    await expect
      .poll(
        async () => {
          const all = await seed(mainWindow).getTasks()
          const ids = new Set(all.map((t: { id: string }) => t.id))
          return { hasA: ids.has(rootA), hasB: ids.has(rootB), hasC: ids.has(rootC) }
        },
        { timeout: 5_000 }
      )
      .toEqual({ hasA: true, hasB: false, hasC: true })
  })

  test('single archive via context menu sets archived_at only on that row', async ({
    mainWindow
  }) => {
    await rightClickRow(mainWindow, rootC)
    await menuItem(mainWindow, /^Archive$/).click()
    await confirmAlert(mainWindow, 'Archive')

    await expect
      .poll(
        async () => {
          const a = await getTaskById(mainWindow, rootA)
          const c = await getTaskById(mainWindow, rootC)
          return { aArchived: !!a?.archived_at, cArchived: !!c?.archived_at }
        },
        { timeout: 5_000 }
      )
      .toEqual({ aArchived: false, cArchived: true })
  })

  test('duplicate via context menu creates a fresh follow-up in the picked project and opens it', async ({
    mainWindow
  }) => {
    await rightClickRow(mainWindow, rootA)
    await menuItem(mainWindow, /^Duplicate…$/).click()

    const dialog = mainWindow.getByTestId('duplicate-task-dialog')
    await expect(dialog).toBeVisible({ timeout: 3_000 })
    await dialog.getByTestId('duplicate-task-title').fill('TA A follow-up')
    await dialog.getByTestId('duplicate-task-project-select').click()
    await mainWindow.getByRole('option', { name: otherName }).click()
    await dialog.getByTestId('duplicate-task-confirm').click()
    await expect(dialog).toBeHidden({ timeout: 5_000 })

    await expect
      .poll(
        async () => {
          const all = await seed(mainWindow).getTasks()
          const copy = all.find((t: { title: string }) => t.title === 'TA A follow-up')
          return copy ? [copy.project_id, copy.parent_id] : null
        },
        { timeout: 5_000 }
      )
      .toEqual([otherProjectId, null])
    // The source is untouched.
    expect((await getTaskById(mainWindow, rootA))?.project_id).toBe(projectId)
    // The copy opens in a tab.
    const copyId = (await seed(mainWindow).getTasks()).find(
      (t: { title: string }) => t.title === 'TA A follow-up'
    )!.id
    await expect
      .poll(
        () =>
          mainWindow.evaluate((id) => {
            const store = (
              window as unknown as {
                __slayzone_tabStore: {
                  getState: () => { tabs: Array<{ type: string; taskId?: string }> }
                }
              }
            ).__slayzone_tabStore
            return store.getState().tabs.some((t) => t.type === 'task' && t.taskId === id)
          }, copyId),
        { timeout: 5_000 }
      )
      .toBe(true)
  })

  test('inline rename persists to DB and survives a data refresh', async ({ mainWindow }) => {
    const row = taskRow(mainWindow, rootB)
    await row.scrollIntoViewIfNeeded().catch(() => {})

    // Double-click the title text to enter edit mode.
    await row.getByText('TA B', { exact: true }).dblclick()
    const input = row.locator('input[type="text"]')
    await expect(input).toBeVisible({ timeout: 3_000 })

    // The row is a dnd-sortable <button> that owns this input, and an
    // unrelated autoFocus button (TerminalStarter) mounting in a background
    // tab can steal focus shortly after edit mode opens. Drive the whole
    // rename synchronously in one evaluate so nothing can interleave: set the
    // value via React's native setter + input event (React flushes the
    // controlled update for this discrete event before dispatchEvent returns),
    // then dispatch Enter — onKeyDown now closes over the new value and commits.
    await input.evaluate((el: HTMLInputElement) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(el, 'TA B renamed')
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })

    // Root cause: the new title must reach the DB, not just optimistic state.
    await expect
      .poll(async () => (await getTaskById(mainWindow, rootB))?.title, { timeout: 5_000 })
      .toBe('TA B renamed')

    // Reported symptom: a refresh reloaded stale rows and reverted the title.
    await seed(mainWindow).refreshData()
    await expect(row.getByText('TA B renamed', { exact: true })).toBeVisible({ timeout: 5_000 })
  })
})
