/**
 * What an orchestrator waits for: the main agents of the tasks it controls settling,
 * read from the agent state history.
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/domains/task/src/server/controls.test.ts
 */
import { describe, expect, it } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import { closeOpenAgentStates, recordAgentState } from './agent-states'
import { controlledSettles, setController } from './controls'

const h = await createTestHarness()
const projectId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
  .run(projectId, 'Alpha', '#000', '/tmp/alpha')
const task = (title: string): string => {
  const id = crypto.randomUUID()
  h.db
    .prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(id, projectId, title, 'in_progress', 3, 0)
  return id
}
const T0 = Date.parse('2026-12-10T10:00:00.000Z')
const at = (s: number) => new Date(T0 + s * 1000).toISOString()
const main = (id: string) => `${id}:${id}`

describe('controlledSettles', () => {
  it('turn ends after since, the latest per task, oldest first; other tabs and tasks ignored', async () => {
    const orch = task('Orch')
    const a = task('A')
    const b = task('B')
    const stranger = task('Not controlled')
    await setController(h.slayDb, a, orch)
    await setController(h.slayDb, b, orch)
    await recordAgentState(h.slayDb, main(a), 'running', at(0))
    await recordAgentState(h.slayDb, main(a), 'idle', at(5))
    await recordAgentState(h.slayDb, main(b), 'running', at(1))
    await recordAgentState(h.slayDb, main(b), 'idle', at(3))
    await recordAgentState(h.slayDb, `${a}:tab2`, 'idle', at(4))
    await recordAgentState(h.slayDb, main(stranger), 'idle', at(4))

    expect(await controlledSettles(h.slayDb, orch, at(0))).toEqual([
      { taskId: b, taskTitle: 'B', state: 'idle', at: at(3) },
      { taskId: a, taskTitle: 'A', state: 'idle', at: at(5) }
    ])
    // The cursor: what settled after it only.
    expect((await controlledSettles(h.slayDb, orch, at(3))).map((s) => s.taskId)).toEqual([a])
    expect(await controlledSettles(h.slayDb, orch, at(5))).toEqual([])
    // Running again then idle again: the latest settle.
    await recordAgentState(h.slayDb, main(a), 'running', at(6))
    await recordAgentState(h.slayDb, main(a), 'error', at(7))
    expect(await controlledSettles(h.slayDb, orch, at(0))).toContainEqual({
      taskId: a,
      taskTitle: 'A',
      state: 'error',
      at: at(7)
    })
  })

  it('an agent that exits mid-turn is a dead settle; one that exits idle is not', async () => {
    const orch = task('Orch 2')
    const c = task('C')
    const d = task('D')
    await setController(h.slayDb, c, orch)
    await setController(h.slayDb, d, orch)
    await recordAgentState(h.slayDb, main(c), 'running', at(10))
    await recordAgentState(h.slayDb, main(c), 'dead', at(12))
    await recordAgentState(h.slayDb, main(d), 'idle', at(10))
    await recordAgentState(h.slayDb, main(d), 'dead', at(12))
    expect(await controlledSettles(h.slayDb, orch, at(11))).toEqual([
      { taskId: c, taskTitle: 'C', state: 'dead', at: at(12) }
    ])
  })

  it('a span ended by a hub restart reads as an exit (the caller confirms it live)', async () => {
    const orch = task('Orch 3')
    const e = task('E')
    await setController(h.slayDb, e, orch)
    await recordAgentState(h.slayDb, main(e), 'running', at(20))
    await closeOpenAgentStates(h.slayDb, at(21))
    expect(await controlledSettles(h.slayDb, orch, at(20))).toEqual([
      { taskId: e, taskTitle: 'E', state: 'dead', at: at(21) }
    ])
    // Its next change begins a new span: no longer an exit.
    await recordAgentState(h.slayDb, main(e), 'running', at(22))
    expect(await controlledSettles(h.slayDb, orch, at(20))).toEqual([])
  })
})
