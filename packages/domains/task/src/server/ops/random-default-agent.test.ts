/**
 * Default agent "Random" (`default_agent_id = random:<pool>`): each new task gets one
 * agent of the pool, picked once at create and stored on the task like a chosen one.
 * Covers the create paths that read the default: board/CLI/automation create
 * (`createTaskOp`, triage intake included), imports (`createImportedTaskOp`), and the
 * resolver the REST/MCP subtask routes and the Slack run use.
 * Run with: vitest (packages/shared/test-utils/vitest.harness.config.ts).
 */
import crypto from 'node:crypto'
import { expect, test } from 'vitest'
import { createTestHarness } from '../../../../../shared/test-utils/ipc-harness.js'
import { createTaskOp } from './create.js'
import { createImportedTaskOp } from './create-imported.js'
import { getTaskOp as getTask } from './get.js'
import { resolveDefaultAgentId, setAgentLimitsReader } from './shared.js'

async function setup(defaultAgent: string) {
  const h = await createTestHarness()
  const projectId = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path, columns_config) VALUES (?, ?, ?, ?, ?)')
    .run(projectId, 'Proj', '#000', '/tmp/proj', JSON.stringify([]))
  h.db
    .prepare(
      "INSERT INTO settings (key, value) VALUES ('default_agent_id', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
    )
    .run(defaultAgent)
  return { h, projectId }
}

test('random: every new task gets an agent of the pool, and over many tasks each of them', async () => {
  const { h, projectId } = await setup('random:codex,claude-chat')
  const seen = new Set<string>()
  for (let i = 0; i < 40; i++) {
    const task = await createTaskOp(h.slayDb, { projectId, title: `T${i}` }, {})
    expect(['codex', 'claude-chat']).toContain(task?.agent_id)
    seen.add(task!.agent_id)
  }
  expect([...seen].sort()).toEqual(['claude-chat', 'codex'])
  h.cleanup()
})

test('random: the pick is stored on the task and does not change later', async () => {
  const { h, projectId } = await setup('random:codex,claude-chat')
  const task = await createTaskOp(h.slayDb, { projectId, title: 'Once' }, {})
  const picked = task!.agent_id
  h.db.prepare("UPDATE settings SET value = 'gemini' WHERE key = 'default_agent_id'").run()
  for (let i = 0; i < 5; i++) {
    expect((await getTask(h.slayDb, task!.id))?.agent_id).toBe(picked)
  }
  h.cleanup()
})

test('random: an explicit agent wins over the pool', async () => {
  const { h, projectId } = await setup('random:codex')
  const task = await createTaskOp(h.slayDb, { projectId, title: 'Mine', agentId: 'gemini' }, {})
  expect(task?.agent_id).toBe('gemini')
  h.cleanup()
})

test('random: imported and triaged (external) tasks pick from the pool too', async () => {
  const { h, projectId } = await setup('random:codex')
  const imported = await createImportedTaskOp(h.slayDb, {
    projectId,
    title: 'Imported',
    descriptionHtml: null,
    status: 'todo',
    priority: 3,
    assignee: null,
    externalUpdatedAt: new Date().toISOString(),
    acknowledged: true
  })
  expect(imported?.agent_id).toBe('codex')
  const external = await createTaskOp(
    h.slayDb,
    { projectId, title: 'From outside', intake: 'external' },
    {}
  )
  expect(external?.agent_id).toBe('codex')
  h.cleanup()
})

test("random: a project's own pool beats the hub's", async () => {
  const { h, projectId } = await setup('random:codex')
  h.db
    .prepare('INSERT INTO project_settings (project_id, key, value) VALUES (?, ?, ?)')
    .run(projectId, 'default_agent_id', 'random:gemini')
  expect(await resolveDefaultAgentId(h.slayDb, projectId)).toBe('gemini')
  expect(await resolveDefaultAgentId(h.slayDb, null)).toBe('codex')
  h.cleanup()
})

test('random: disabled pool agents are skipped while one of the pool is enabled', async () => {
  const { h, projectId } = await setup('random:codex,gemini')
  // The agents table as the hub seeds it: codex off, gemini on.
  h.db.prepare('DELETE FROM agents').run()
  const insert = h.db.prepare(
    'INSERT INTO agents (id, label, type, initial_command, enabled, is_builtin, "order") VALUES (?, ?, \'terminal\', ?, ?, 1, 0)'
  )
  insert.run('codex', 'Codex', 'codex', 0)
  insert.run('gemini', 'Gemini', 'gemini', 1)
  insert.run('claude-code', 'Claude Code', 'claude', 1)
  for (let i = 0; i < 10; i++) {
    expect(await resolveDefaultAgentId(h.slayDb, projectId)).toBe('gemini')
  }
  h.cleanup()
})

test('random: a new task never gets the agent at its limit, unless skipping is off', async () => {
  const { h, projectId } = await setup('random:codex,claude-chat')
  const asked: (readonly string[])[] = []
  setAgentLimitsReader(async (_db, ids) => {
    asked.push(ids)
    return { codex: { used: 100, resetsAt: null }, 'claude-chat': { used: 50, resetsAt: null } }
  })
  try {
    for (let i = 0; i < 15; i++) {
      const task = await createTaskOp(h.slayDb, { projectId, title: `L${i}` }, {})
      expect(task?.agent_id).toBe('claude-chat')
    }
    expect(asked[0]).toEqual(['codex', 'claude-chat'])
    // Rules that ignore limits do not read them.
    const reads = asked.length
    h.db
      .prepare("UPDATE settings SET value = ? WHERE key = 'default_agent_id'")
      .run('random:codex,claude-chat;odds=equal;skip=off')
    const seen = new Set<string>()
    for (let i = 0; i < 40; i++) seen.add(await resolveDefaultAgentId(h.slayDb, projectId))
    expect([...seen].sort()).toEqual(['claude-chat', 'codex'])
    expect(asked.length).toBe(reads)
  } finally {
    setAgentLimitsReader(null)
    h.cleanup()
  }
})

test('a plain default and no default behave as before', async () => {
  const { h, projectId } = await setup('gemini')
  expect(await resolveDefaultAgentId(h.slayDb, projectId)).toBe('gemini')
  h.db.prepare("DELETE FROM settings WHERE key = 'default_agent_id'").run()
  expect(await resolveDefaultAgentId(h.slayDb, projectId)).toBe('claude-code')
  h.cleanup()
})
