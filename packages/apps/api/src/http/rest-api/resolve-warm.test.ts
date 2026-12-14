/**
 * "Task not found" for an id that is a warm agent's: the pool pre-starts an agent per
 * project with a task id of its own (`SLAYZONE_TASK_ID`), and the task is only created
 * when one takes it. So an id read off a running agent can name no task yet — the
 * answer says so instead of a bare "not found".
 */
import crypto from 'node:crypto'
import { afterEach, expect, test, vi } from 'vitest'
import { createTestHarness } from '../../../../../shared/test-utils/ipc-harness.js'

const warm = vi.hoisted(() => ({
  agents: [] as { taskId: string; projectId: string; state: 'booting' | 'ready' | 'reserved' }[]
}))
vi.mock('@slayzone/terminal/hub', async (original) => ({
  ...(await original<typeof import('@slayzone/terminal/hub')>()),
  warmAgentsByTaskIdPrefix: (prefix: string) =>
    warm.agents.filter((a) => a.taskId.startsWith(prefix)).slice(0, 2)
}))

const { isResolveFailure, resolveByIdPrefix } = await import('./resolve.js')

const h = await createTestHarness()
const projectId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color) VALUES (?, ?, ?)')
  .run(projectId, 'Alpha', '#000')
const taskId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO tasks (id, project_id, title) VALUES (?, ?, ?)')
  .run(taskId, projectId, 'T')

afterEach(() => {
  warm.agents = []
})

test('a warm agent id: not found, saying it is a warm agent of its project', async () => {
  const warmId = `abcdef12-${crypto.randomUUID().slice(9)}`
  warm.agents = [{ taskId: warmId, projectId, state: 'ready' }]
  const r = await resolveByIdPrefix(h.slayDb, 'tasks', 'abcdef12', 'Task', 'id')
  expect(isResolveFailure(r) && r.status).toBe(404)
  expect(isResolveFailure(r) && r.error).toBe(
    `Task not found: abcdef12. It is a warm agent: pre-started for the next new task in ` +
      `project "Alpha". Its task exists once a new task takes it.`
  )
})

test('an id that is neither a task nor a warm agent: the plain not-found', async () => {
  const r = await resolveByIdPrefix(h.slayDb, 'tasks', 'ffffffff', 'Task', 'id')
  expect(isResolveFailure(r) && r.error).toBe('Task not found: ffffffff')
})

test('a real task still resolves, and other tables never consult the pool', async () => {
  warm.agents = [{ taskId: `${taskId.slice(0, 8)}-warm`, projectId, state: 'ready' }]
  const r = await resolveByIdPrefix<{ id: string }>(h.slayDb, 'tasks', taskId, 'Task', 'id')
  expect(!isResolveFailure(r) && r.row.id).toBe(taskId)
  warm.agents = [{ taskId: 'abcdef12-x', projectId, state: 'ready' }]
  const p = await resolveByIdPrefix(h.slayDb, 'projects', 'abcdef12', 'Project', 'id')
  expect(isResolveFailure(p) && p.error).toBe('Project not found: abcdef12')
})
