/**
 * task-terminals router contract tests — exercise the procedures via tRPC
 * `createCaller` against the in-memory harness DB. Ports the coverage from the
 * legacy terminal-tabs IPC-handler test
 * (domains/task-terminals/src/electron/handlers.test.ts).
 * Run with: vitest, packages/shared/test-utils/vitest.harness.config.ts (see run-all.sh).
 */
import crypto from 'node:crypto'
import { test, expect } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import { taskTerminalsRouter } from './task-terminals-router.js'
import { tabsEvents } from './events.js'

const h = await createTestHarness()
const ctx = { db: h.slayDb, dataRoot: '' }
const caller = taskTerminalsRouter.createCaller(ctx)

const projectId = crypto.randomUUID()
h.db.prepare('INSERT INTO projects (id, name, color) VALUES (?, ?, ?)').run(projectId, 'P', '#000')
const taskId = crypto.randomUUID()
h.db
  .prepare(
    'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
  )
  .run(taskId, projectId, 'T1', 'inbox', 3, 0)

test('task-terminals router: ensureMain creates → idempotent → mode update', async () => {
  const main = await caller.ensureMain({ taskId, mode: 'claude-code' })
  expect(main.isMain).toBe(true)
  expect(main.mode).toBe('claude-code')
  expect(main.position).toBe(0)
  expect(main.id).toBe(taskId)

  const again = await caller.ensureMain({ taskId, mode: 'claude-code' })
  expect(again.id).toBe(taskId)
  expect(again.isMain).toBe(true)

  const remoded = await caller.ensureMain({ taskId, mode: 'codex' })
  expect(remoded.mode).toBe('codex')
})

test('task-terminals router: list ordered by position', async () => {
  const tabs = await caller.list({ taskId })
  expect(tabs).toHaveLength(1)
  expect(tabs[0].position).toBe(0)
})

test('task-terminals router: create non-main (auto position) + custom label + default mode', async () => {
  const t1 = await caller.create({ taskId, mode: 'terminal' })
  expect(t1.isMain).toBe(false)
  expect(t1.position).toBe(1)
  expect(t1.label).toBeNull()
  expect(t1.mode).toBe('terminal')

  const t2 = await caller.create({ taskId, label: 'Build', mode: 'terminal' })
  expect(t2.label).toBe('Build')
  expect(t2.position).toBe(2)

  const t3 = await caller.create({ taskId })
  expect(t3.mode).toBe('terminal')
})

test('task-terminals router: update label set/clear, mode, null for missing', async () => {
  const nonMain = (await caller.list({ taskId })).find((t) => t.id !== taskId)!
  expect((await caller.update({ id: nonMain.id, label: 'Renamed' }))!.label).toBe('Renamed')
  expect((await caller.update({ id: nonMain.id, label: null }))!.label).toBeNull()
  expect((await caller.update({ id: nonMain.id, mode: 'codex' }))!.mode).toBe('codex')
  expect(await caller.update({ id: 'nope' })).toBeNull()
})

test('task-terminals router: per-chat font size defaults to null, sets, survives other updates, clears', async () => {
  const tab = await caller.create({ taskId, mode: 'claude-chat' })
  expect(tab.chatFontSize).toBeNull()
  expect((await caller.update({ id: tab.id, chatFontSize: 17 }))!.chatFontSize).toBe(17)
  // An update that names other fields keeps the override.
  expect((await caller.update({ id: tab.id, label: 'Chat' }))!.chatFontSize).toBe(17)
  expect((await caller.list({ taskId })).find((t) => t.id === tab.id)!.chatFontSize).toBe(17)
  expect((await caller.update({ id: tab.id, chatFontSize: null }))!.chatFontSize).toBeNull()
})

test('task-terminals router: a deleted tab is announced, so its computer forgets its output', async () => {
  // QA 2026-11-06 → task 5decc957: a terminal's saved output must go with its tab,
  // including a tab deleted after a restart (no live process to kill).
  const tab = await caller.create({ taskId, mode: 'terminal' })
  const seen: Array<{ taskId: string; tabId: string }> = []
  const on = (p: { taskId: string; tabId: string }) => seen.push(p)
  tabsEvents.on('tab:deleted', on)
  try {
    expect(await caller.delete({ tabId: tab.id })).toBe(true)
    expect(await caller.delete({ tabId: taskId })).toBe(false)
  } finally {
    tabsEvents.off('tab:deleted', on)
  }
  expect(seen).toEqual([{ taskId, tabId: tab.id }])
})

test('task-terminals router: delete non-main true, main false, missing false', async () => {
  const nonMain = (await caller.list({ taskId })).find((t) => t.id !== taskId)!
  expect(await caller.delete({ tabId: nonMain.id })).toBe(true)
  expect(await caller.delete({ tabId: taskId })).toBe(false)
  expect(await caller.delete({ tabId: 'nope' })).toBe(false)
})

test('task-terminals router: listAutoRestoreTasks — running agents only', async () => {
  const mkTask = (title: string, deletedAt: string | null = null) => {
    const id = crypto.randomUUID()
    h.db
      .prepare(
        'INSERT INTO tasks (id, project_id, title, status, priority, "order", deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(id, projectId, title, 'inbox', 3, 0, deletedAt)
    return id
  }
  const setTab = (id: string, state: 'new' | 'running' | 'auto_stopped' | 'stopped') =>
    h.db.prepare('UPDATE terminal_tabs SET agent_state = ? WHERE id = ?').run(state, id)

  const active = mkTask('active')
  await caller.ensureMain({ taskId: active, mode: 'claude-code' })
  setTab(active, 'running')

  const hibernated = mkTask('hibernated')
  await caller.ensureMain({ taskId: hibernated, mode: 'claude-code' })
  setTab(hibernated, 'auto_stopped')

  const neverSpawned = mkTask('never-spawned')
  await caller.ensureMain({ taskId: neverSpawned, mode: 'claude-code' })
  setTab(neverSpawned, 'new')

  const plainShell = mkTask('plain-shell')
  await caller.ensureMain({ taskId: plainShell, mode: 'terminal' })
  setTab(plainShell, 'running')

  const deleted = mkTask('deleted', new Date().toISOString())
  await caller.ensureMain({ taskId: deleted, mode: 'claude-code' })
  setTab(deleted, 'running')

  // Regression: a task reaching 'done' with `agent_state` stuck at `running` (e.g. an
  // undetected agent exit) must not keep reopening as a background tab forever.
  const done = mkTask('done')
  h.db.prepare('UPDATE tasks SET status = ? WHERE id = ?').run('done', done)
  await caller.ensureMain({ taskId: done, mode: 'claude-code' })
  setTab(done, 'running')

  // Archived tasks are out of sight: reopening one as a background tab (and resuming
  // its agent) on every boot is never what "auto-restore" means.
  const archived = mkTask('archived')
  h.db
    .prepare('UPDATE tasks SET archived_at = ? WHERE id = ?')
    .run(new Date().toISOString(), archived)
  await caller.ensureMain({ taskId: archived, mode: 'claude-code' })
  setTab(archived, 'running')

  const ids = await caller.listAutoRestoreTasks()
  expect(ids).toContain(active)
  expect(ids).not.toContain(hibernated)
  expect(ids).not.toContain(neverSpawned)
  expect(ids).not.toContain(plainShell)
  expect(ids).not.toContain(deleted)
  expect(ids).not.toContain(done)
  expect(ids).not.toContain(archived)

  // `manual` startup mode: nothing restores — those agents would only show Start.
  h.db
    .prepare("INSERT INTO settings (key, value) VALUES ('terminal_agent_startup', 'manual')")
    .run()
  expect(await caller.listAutoRestoreTasks()).toEqual([])
  h.db.prepare("DELETE FROM settings WHERE key = 'terminal_agent_startup'").run()
})

test('task-terminals router: split adds a pane to the group, a terminal unless a mode is given', async () => {
  const main = await caller.ensureMain({ taskId, mode: 'claude-code' })
  const term = await caller.split({ tabId: main.id })
  expect(term).toMatchObject({ groupId: main.groupId, mode: 'terminal', isMain: false })
  const agent = await caller.split({ tabId: main.id, mode: 'claude-code' })
  expect(agent).toMatchObject({ groupId: main.groupId, mode: 'claude-code', isMain: false })
  const rows = await caller.list({ taskId })
  expect(rows.find((t) => t.id === agent?.id)?.mode).toBe('claude-code')
})
