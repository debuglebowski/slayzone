/**
 * MCP: create_subtask tool tests — focused on the parent id. It is passed as an
 * EXPLICIT tool argument (`parent_task_id`, from the agent's own `$SLAYZONE_TASK_ID`)
 * — this handler runs in the shared MCP sidecar process, which has no per-request
 * env to read.
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/apps/api/src/http/mcp-tools/create-subtask.test.ts
 */
import { afterAll, describe, expect, test } from 'vitest'
import { createTestHarness } from '../../../../../shared/test-utils/ipc-harness.js'
import { captureMcpServer } from '../../../../../shared/test-utils/mcp-harness.js'
import { registerCreateSubtaskTool } from './create-subtask.js'

const h = await createTestHarness()
const projectId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
  .run(projectId, 'P', '#000', '/tmp/p')

function seedParent(): string {
  const id = crypto.randomUUID()
  h.db
    .prepare(
      `INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(id, projectId, 'Parent', 'todo', 3, 0)
  return id
}

let notifyCount = 0
/** Pings naming no rows: each one reloads every client's whole board. */
let unscopedCount = 0
const stub = captureMcpServer()
registerCreateSubtaskTool(stub.server as never, {
  db: h.slayDb,
  notifyRenderer: (change?: { taskIds: readonly string[] }) => {
    notifyCount++
    if (!change) unscopedCount++
  }
})

describe('mcp create_subtask', () => {
  test('register: tool registered', () => {
    expect(stub.has('create_subtask')).toBe(true)
  })

  test('takes the parent id only — no session id argument, no mention of one', () => {
    const tool = stub.get('create_subtask')!
    expect('session_id' in tool.schema).toBe(false)
    expect(tool.description.includes('SESSION_ID')).toBe(false)
  })

  test('explicit parent_task_id', async () => {
    const parent = seedParent()
    notifyCount = 0
    unscopedCount = 0
    const res = (await stub.invoke('create_subtask', {
      parent_task_id: parent,
      title: 'Sub'
    })) as { content: { text: string }[]; isError?: boolean }
    expect(res.isError === true).toBe(false)
    const parsed = JSON.parse(res.content[0].text) as { parent_id: string }
    expect(parsed.parent_id).toBe(parent)
    expect(notifyCount).toBeGreaterThanOrEqual(1)
    expect(unscopedCount, 'every ping names its rows').toBe(0)
  })

  test('a created subtask gets its task.created history entry', async () => {
    const parent = seedParent()
    const res = (await stub.invoke('create_subtask', {
      parent_task_id: parent,
      title: 'With history'
    })) as { content: { text: string }[]; isError?: boolean }
    const { id } = JSON.parse(res.content[0].text) as { id: string }
    const events = h.db.prepare(`SELECT kind FROM activity_events WHERE task_id = ?`).all(id) as {
      kind: string
    }[]
    expect(events.map((e) => e.kind).join(',')).toBe('task.created')
  })

  test("assignee_user_id: one of the project's people is assigned; anyone else is an error", async () => {
    h.db.prepare("UPDATE projects SET owner_user_id = 'u_owner' WHERE id = ?").run(projectId)
    const parent = seedParent()
    const ok = (await stub.invoke('create_subtask', {
      parent_task_id: parent,
      title: 'Assigned sub',
      assignee_user_id: 'u_owner'
    })) as { content: { text: string }[]; isError?: boolean }
    expect(ok.isError === true).toBe(false)
    expect((JSON.parse(ok.content[0].text) as { assignee_user_id: string }).assignee_user_id).toBe(
      'u_owner'
    )
    const bad = (await stub.invoke('create_subtask', {
      parent_task_id: parent,
      title: 'Stranger sub',
      assignee_user_id: 'u_stranger'
    })) as { content: { text: string }[]; isError?: boolean }
    expect(bad.isError).toBe(true)
    expect(bad.content[0].text).toMatch(/not in this task's project/i)
    expect(h.db.prepare('SELECT 1 FROM tasks WHERE title = ?').get('Stranger sub')).toBeUndefined()
  })

  test('no parent_task_id → isError', async () => {
    const res = (await stub.invoke('create_subtask', { title: 'Sub' })) as {
      content: { text: string }[]
      isError?: boolean
    }
    expect(res.isError).toBe(true)
  })
})

afterAll(() => h.cleanup())
