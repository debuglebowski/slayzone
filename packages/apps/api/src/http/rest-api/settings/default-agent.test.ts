/**
 * REST: the default agent setting (`slay settings default-agent`) — read, set the
 * hub's (an agent or a random pool), set/clear a project's own, and the refusals.
 */
import { afterAll, describe, expect, test } from 'vitest'
import express from 'express'
import { createTestHarness } from '../../../../../../shared/test-utils/ipc-harness.js'
import { mountRestApp } from '../../../../../../shared/test-utils/rest-harness.js'
import { registerDefaultAgentRoutes } from './default-agent.js'

const h = await createTestHarness()
const projectId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
  .run(projectId, 'RandomProj', '#000', '/tmp/randomproj')

const app = express()
app.use(express.json())
registerDefaultAgentRoutes(app, { db: h.slayDb, notifyRenderer: () => undefined })
const rest = await mountRestApp(app)

interface Body {
  ok: boolean
  error?: string
  data: {
    value: string | null
    source: string
    locked: boolean
    kind: 'agent' | 'random'
    agentId?: string
    pool?: string[]
    odds?: string
    skipAt?: number | null
  }
}
const get = (project?: string) =>
  rest.request<Body>(
    'GET',
    `/api/settings/default-agent${project ? `?project=${encodeURIComponent(project)}` : ''}`
  )
const putHub = (value: unknown) =>
  rest.request<Body>('PUT', '/api/settings/default-agent', { value })
const putProject = (value: unknown) =>
  rest.request<Body>('PUT', `/api/projects/${projectId}/default-agent`, { value })

afterAll(async () => {
  await rest.close()
  h.cleanup()
})

describe('default agent REST', () => {
  test('unset reads as claude-code from the built-in default', async () => {
    const res = await get()
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({
      source: 'default',
      kind: 'agent',
      agentId: 'claude-code'
    })
  })

  test('the hub takes a random pool (normalized) and reads it back', async () => {
    const res = await putHub('random: codex,claude-chat,codex')
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({
      value: 'random:codex,claude-chat',
      source: 'hub',
      kind: 'random',
      pool: ['codex', 'claude-chat']
    })
    expect((await get()).body.data.pool).toEqual(['codex', 'claude-chat'])
  })

  test('the random rules are read back, and a bad one is refused', async () => {
    const res = await putHub('random:codex,claude-chat;skip=80;odds=equal')
    expect(res.body.data).toMatchObject({
      value: 'random:codex,claude-chat;odds=equal;skip=80',
      pool: ['codex', 'claude-chat'],
      odds: 'equal',
      skipAt: 80
    })
    expect((await putHub('random:codex;skip=120')).status).toBe(400)
    const back = await putHub('random:codex,claude-chat')
    expect(back.body.data).toMatchObject({ odds: 'limits', skipAt: 95 })
  })

  test('refused: an empty pool, an unknown agent, no value', async () => {
    const empty = await putHub('random:')
    expect(empty.status).toBe(400)
    expect(empty.body.error).toMatch(/at least one/)
    const unknown = await putHub('random:codex,codx')
    expect(unknown.status).toBe(400)
    expect(unknown.body.error).toMatch(/Unknown agent: codx/)
    expect((await putHub(undefined)).status).toBe(400)
    // Nothing changed.
    expect((await get()).body.data.value).toBe('random:codex,claude-chat')
  })

  test("a project's own value wins; clearing it returns to the hub's", async () => {
    const set = await putProject('gemini')
    expect(set.status).toBe(200)
    expect(set.body.data).toMatchObject({ source: 'project', kind: 'agent', agentId: 'gemini' })
    expect((await get('RandomProj')).body.data.agentId).toBe('gemini')
    expect((await putProject('random:')).status).toBe(400)
    const cleared = await rest.request<Body>('DELETE', `/api/projects/${projectId}/default-agent`)
    expect(cleared.body.data).toMatchObject({ source: 'hub', kind: 'random' })
  })

  test('an unknown project is a 404', async () => {
    expect((await get('no-such-project-xyz')).status).toBe(404)
  })
})
