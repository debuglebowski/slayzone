/**
 * Task findings (tRPC `findings.*` + the store): one per key, a dismissed one stays
 * dismissed, a PR the task links resolves itself, Let agent decide delivers the prompt.
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/domains/task/src/server/findings-router.test.ts
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import { findingsRouter, setFindingsRouterDeps } from './findings-router'
import { recordFindings } from './findings'

const h = await createTestHarness()
const projectId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
  .run(projectId, 'Alpha', '#000', '/tmp/alpha')
const task = (): string => {
  const id = crypto.randomUUID()
  h.db
    .prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(id, projectId, 'T', 'in_progress', 3, 0)
  return id
}
const ctx = { db: h.slayDb, principal: { userId: 'u1', role: 'owner', scopes: ['full'] } } as never
const findings = findingsRouter.createCaller(ctx)

const pr = (n: number, title?: string) => ({
  kind: 'pr' as const,
  source: 'hook' as const,
  payload: {
    url: `https://github.com/acme/app/pull/${n}`,
    number: n,
    repo: 'acme/app',
    ...(title ? { title } : {})
  }
})

let delivered: { taskId: string; text: string }[] = []
let changed: string[] = []
let failDelivery = false
beforeEach(() => {
  delivered = []
  changed = []
  failDelivery = false
  setFindingsRouterDeps({
    deliver: async (taskId, text) => {
      if (failDelivery) throw new Error('The agent is not running')
      delivered.push({ taskId, text })
    },
    changed: (taskId) => changed.push(taskId)
  })
})

describe('findings', () => {
  it('stores a finding once per key and keeps the newer payload', async () => {
    const t = task()
    expect(await recordFindings(h.slayDb, t, [pr(1)])).toBe(1)
    expect(await recordFindings(h.slayDb, t, [pr(1, 'Better title')])).toBe(0)
    const list = await findings.listForTask({ taskId: t })
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ kind: 'pr', state: 'open', payload: { title: 'Better title' } })
  })

  it('skips invalid input', async () => {
    const t = task()
    expect(await recordFindings(h.slayDb, t, [{ kind: 'pr', source: 'hook', payload: {} }])).toBe(0)
    expect(await recordFindings(h.slayDb, 'no-such-task', [pr(1)])).toBe(0)
  })

  it('a dismissed finding stays dismissed when found again', async () => {
    const t = task()
    await recordFindings(h.slayDb, t, [pr(2)])
    const [f] = await findings.listForTask({ taskId: t })
    await findings.dismiss({ taskId: t, ids: [f.id] })
    expect(changed).toEqual([t])
    expect(await recordFindings(h.slayDb, t, [pr(2)])).toBe(0)
    expect(await findings.listForTask({ taskId: t })).toEqual([])
  })

  it('a PR the task links resolves itself, however it was linked', async () => {
    const t = task()
    await recordFindings(h.slayDb, t, [pr(3), pr(4)])
    h.db
      .prepare('UPDATE tasks SET pr_url = ? WHERE id = ?')
      .run('https://github.com/acme/app/pull/3', t)
    const list = await findings.listForTask({ taskId: t })
    expect(list.map((f) => f.key)).toEqual(['https://github.com/acme/app/pull/4'])
    // Found again after linking: stored resolved, not shown.
    const t2 = task()
    h.db
      .prepare('UPDATE tasks SET pr_url = ? WHERE id = ?')
      .run('https://github.com/acme/app/pull/5', t2)
    expect(await recordFindings(h.slayDb, t2, [pr(5)])).toBe(0)
    expect(await findings.listForTask({ taskId: t2 })).toEqual([])
  })

  it('refuses another task’s finding', async () => {
    const a = task()
    const b = task()
    await recordFindings(h.slayDb, a, [pr(6)])
    const [f] = await findings.listForTask({ taskId: a })
    await expect(findings.dismiss({ taskId: b, ids: [f.id] })).rejects.toThrow(/No finding/)
  })

  it('Let agent decide: delivers the prompt, then shows them as deciding', async () => {
    const t = task()
    await recordFindings(h.slayDb, t, [pr(7, 'Fix upload')])
    const r = await findings.delegate({ taskId: t })
    expect(r).toEqual({ delivered: true, deliveryError: null })
    expect(delivered).toHaveLength(1)
    expect(delivered[0].text).toContain('slay tasks update --pr https://github.com/acme/app/pull/7')
    expect(delivered[0].text).toContain('slay tasks findings dismiss')
    const [f] = await findings.listForTask({ taskId: t })
    expect(f.state).toBe('delegated')
  })

  it('Let agent decide: a delivery failure leaves them open and says why', async () => {
    const t = task()
    await recordFindings(h.slayDb, t, [pr(8)])
    failDelivery = true
    expect(await findings.delegate({ taskId: t })).toEqual({
      delivered: false,
      deliveryError: 'The agent is not running'
    })
    const [f] = await findings.listForTask({ taskId: t })
    expect(f.state).toBe('open')
  })

  it('record (the app’s own finding) refreshes only when new', async () => {
    const t = task()
    expect(await findings.record({ taskId: t, finding: { ...pr(9), source: 'branch' } })).toEqual({
      added: 1
    })
    expect(await findings.record({ taskId: t, finding: { ...pr(9), source: 'branch' } })).toEqual({
      added: 0
    })
    expect(changed).toEqual([t])
  })
})
