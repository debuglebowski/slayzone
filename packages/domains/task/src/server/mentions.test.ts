/**
 * Backlinks: other tasks' descriptions and reports that mention a task.
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/domains/task/src/server/mentions.test.ts
 */
import { describe, expect, it } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import { findTaskMentions, mentionsTask } from './mentions'
import { addReport } from './reports'

const h = await createTestHarness()
const project = (name: string): string => {
  const id = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
    .run(id, name, '#000', `/tmp/${name}`)
  return id
}
const alpha = project('alpha')
const beta = project('beta')
const task = (projectId: string, title: string, description: string | null = null): string => {
  const id = crypto.randomUUID()
  h.db
    .prepare(
      'INSERT INTO tasks (id, project_id, title, description, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
    .run(id, projectId, title, description, 'in_progress', 3, 0)
  return id
}
const agent = { type: 'agent' as const, id: 'claude-code' }

describe('mentionsTask', () => {
  const id = '1a2b3c4d-0000-4000-8000-000000000001'
  it('finds a prefixed, linked or whole-id reference to the task', () => {
    expect(mentionsTask('see task:1a2b3c4d please', id)).toBe(4)
    expect(mentionsTask('[x](slayzone://task/1a2b3c4d)', id)).toBeGreaterThan(0)
    expect(mentionsTask(`id ${id}`, id)).toBe(3)
  })
  it('ignores the id inside another word, another task, and too-short prefixes', () => {
    expect(mentionsTask('commit 1a2b3c4dff', id)).toBe(-1)
    expect(mentionsTask('task:1a2b3c4e', id)).toBe(-1)
    expect(mentionsTask('task:1a2b', id)).toBe(-1)
  })
})

describe('findTaskMentions', () => {
  it("lists other tasks' descriptions and reports that mention it, newest first", async () => {
    const target = task(alpha, 'Target')
    const short = target.slice(0, 8)
    const byDescription = task(alpha, 'Planner', `Blocked until task:${short} lands.`)
    const byReport = task(alpha, 'Worker')
    await addReport(
      h.slayDb,
      byReport,
      { type: 'note', text: `Handed off to task:${short}` },
      agent
    )
    // Its own report and a near-miss id don't count.
    await addReport(h.slayDb, target, { type: 'note', text: `I am task:${short}` }, agent)
    task(alpha, 'Noise', `hash ${short}ff00 in a log`)

    const found = await findTaskMentions(h.slayDb, target, null)
    expect(found.map((m) => [m.taskId, m.source]).sort()).toEqual(
      [
        [byDescription, 'description'],
        [byReport, 'report']
      ].sort()
    )
    expect(found.find((m) => m.taskId === byReport)?.text).toContain(`task:${short}`)
  })

  it("keeps to the caller's projects", async () => {
    const target = task(alpha, 'Target 2')
    const inBeta = task(beta, 'Elsewhere', `Mentions task:${target.slice(0, 8)}`)
    expect((await findTaskMentions(h.slayDb, target, null)).map((m) => m.taskId)).toEqual([inBeta])
    expect(await findTaskMentions(h.slayDb, target, [alpha])).toEqual([])
    expect(await findTaskMentions(h.slayDb, target, [])).toEqual([])
  })
})
