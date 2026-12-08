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

const sw = (branch: string, from: string) => ({
  kind: 'branch_switch' as const,
  source: 'hook' as const,
  payload: { branch, from, folder: '/p' }
})

let delivered: { taskId: string; text: string }[] = []
let changed: string[] = []
let failDelivery = false
let gitCalls: { op: string; input: Record<string, unknown> }[] = []
let failOp: string | null = null
let failWorktree = false
beforeEach(() => {
  delivered = []
  changed = []
  failDelivery = false
  gitCalls = []
  failOp = null
  failWorktree = false
  setFindingsRouterDeps({
    gitOp: async (_taskId, op, input) => {
      gitCalls.push({ op, input })
      if (op === failOp) throw new Error(`${op} refused`)
      if (op === 'listChangedFiles') return [{ path: 'a.ts', status: 'M' }]
      if (op === 'uncommitLast') return true
      return undefined
    },
    createWorktree: async () => {
      if (failWorktree) throw new Error('already has a worktree')
      return { worktreePath: '/wt' }
    },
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
    expect(delivered[0].text).toMatch(
      /\[[\w-]+\] PR #7 .*https:\/\/github\.com\/acme\/app\/pull\/7 → link/
    )
    expect(delivered[0].text).toContain('slay tasks findings link <id>')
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

  it('a branch switch: dropped for a task with its own worktree', async () => {
    const t = task()
    h.db.prepare('UPDATE tasks SET has_worktree = 1 WHERE id = ?').run(t)
    expect(await recordFindings(h.slayDb, t, [sw('feat/x', 'main')])).toBe(0)
  })

  it('a branch switch: switching on chains, switching back resolves it', async () => {
    const t = task()
    expect(await recordFindings(h.slayDb, t, [sw('feat/x', 'main')])).toBe(1)
    // main → feat/x → feat/y: one finding, from main.
    expect(await recordFindings(h.slayDb, t, [sw('feat/y', 'feat/x')])).toBe(1)
    let list = await findings.listForTask({ taskId: t })
    expect(list.map((f) => f.payload)).toEqual([{ branch: 'feat/y', from: 'main', folder: '/p' }])
    // Back on main: nothing left to offer.
    expect(await recordFindings(h.slayDb, t, [sw('main', 'feat/y')])).toBe(0)
    list = await findings.listForTask({ taskId: t })
    expect(list).toEqual([])
  })

  describe('branch actions', () => {
    const switched = async () => {
      const t = task()
      await recordFindings(h.slayDb, t, [sw('feat/x', 'main')])
      const [f] = await findings.listForTask({ taskId: t })
      return { t, id: f.id }
    }

    it('switch back: the folder goes back to where it was; resolved', async () => {
      const { t, id } = await switched()
      await findings.switchBack({ taskId: t, id })
      expect(gitCalls).toEqual([{ op: 'checkoutBranch', input: { path: '/p', branch: 'main' } }])
      expect(await findings.listForTask({ taskId: t })).toEqual([])
    })

    it('move with picked files: carry commit, folder back, worktree, carry undone there', async () => {
      const { t, id } = await switched()
      expect(await findings.changedFiles({ taskId: t, id })).toEqual([
        { path: 'a.ts', status: 'M' }
      ])
      gitCalls = []
      expect(await findings.moveToWorktree({ taskId: t, id, files: ['a.ts'] })).toEqual({
        worktreePath: '/wt',
        carryUndone: true
      })
      expect(gitCalls.map((c) => [c.op, c.input.repoPath ?? c.input.path])).toEqual([
        ['commitPaths', '/p'],
        ['checkoutBranch', '/p'],
        ['uncommitLast', '/wt']
      ])
      expect(await findings.listForTask({ taskId: t })).toEqual([])
    })

    it('move with nothing picked: no carry commit', async () => {
      const { t, id } = await switched()
      await findings.moveToWorktree({ taskId: t, id, files: [] })
      expect(gitCalls.map((c) => c.op)).toEqual(['checkoutBranch'])
    })

    it('a failed checkout undoes the carry commit and keeps the finding', async () => {
      const { t, id } = await switched()
      failOp = 'checkoutBranch'
      await expect(findings.moveToWorktree({ taskId: t, id, files: ['a.ts'] })).rejects.toThrow(
        /checkoutBranch refused/
      )
      expect(gitCalls.map((c) => [c.op, c.input.repoPath ?? c.input.path])).toEqual([
        ['commitPaths', '/p'],
        ['checkoutBranch', '/p'],
        ['uncommitLast', '/p']
      ])
      expect((await findings.listForTask({ taskId: t }))[0].state).toBe('open')
    })

    it('a failed worktree puts the folder back on the agent’s branch, carry undone', async () => {
      const { t, id } = await switched()
      failWorktree = true
      await expect(findings.moveToWorktree({ taskId: t, id, files: ['a.ts'] })).rejects.toThrow(
        /already has a worktree/
      )
      expect(gitCalls.map((c) => [c.op, c.input.branch ?? c.input.repoPath])).toEqual([
        ['commitPaths', '/p'],
        ['checkoutBranch', 'main'],
        ['checkoutBranch', 'feat/x'],
        ['uncommitLast', '/p']
      ])
    })
  })

  it('a worktree: offered while the task has none, resolved once it has one', async () => {
    const t = task()
    const wt = {
      kind: 'worktree' as const,
      source: 'hook' as const,
      payload: { path: '/wt/x', branch: 'x', parent: 'main' }
    }
    expect(await recordFindings(h.slayDb, t, [wt])).toBe(1)
    h.db.prepare('UPDATE tasks SET has_worktree = 1 WHERE id = ?').run(t)
    expect(await findings.listForTask({ taskId: t })).toEqual([])
    expect(
      await recordFindings(h.slayDb, t, [{ ...wt, payload: { ...wt.payload, path: '/wt/y' } }])
    ).toBe(0)
  })

  it('a URL: an issue resolves once linked; a printed PR link of a PR finding is not offered twice', async () => {
    const t = task()
    const link = (url: string, category: 'issue' | 'pr' | 'local' | 'other') => ({
      kind: 'url' as const,
      source: 'hook' as const,
      payload: { url, category }
    })
    await recordFindings(h.slayDb, t, [pr(5)])
    expect(
      await recordFindings(h.slayDb, t, [
        link('https://github.com/acme/app/issues/4', 'issue'),
        link('https://github.com/acme/app/pull/5', 'pr'),
        link('http://localhost:5173', 'local')
      ])
    ).toBe(2)
    h.db
      .prepare('UPDATE tasks SET issue_url = ? WHERE id = ?')
      .run('https://github.com/acme/app/issues/4', t)
    const pending = await findings.listForTask({ taskId: t })
    expect(pending.map((f) => f.key).sort()).toEqual([
      'http://localhost:5173',
      'https://github.com/acme/app/pull/5'
    ])
    // Linked already when found: stored resolved.
    expect(
      await recordFindings(h.slayDb, t, [link('https://github.com/acme/app/issues/4', 'issue')])
    ).toBe(0)
  })

  it('a kind turned off is neither stored nor shown', async () => {
    const t = task()
    await recordFindings(h.slayDb, t, [pr(11)])
    h.db
      .prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
      .run('task_findings_off', 'pr')
    try {
      expect(await findings.listForTask({ taskId: t })).toEqual([])
      expect(await recordFindings(h.slayDb, t, [pr(12)])).toBe(0)
    } finally {
      h.db.prepare('DELETE FROM settings WHERE key = ?').run('task_findings_off')
    }
    expect((await findings.listForTask({ taskId: t })).map((f) => f.key)).toEqual([
      'https://github.com/acme/app/pull/11'
    ])
  })
})
