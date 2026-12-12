/**
 * An issue archived or closed on its provider archives its task the way every archive
 * does (`archiveTaskIfIdleOp`: agents stopped, tab closed) — but never while one of the
 * task's agents is mid-reply: the next sync tries again. Reopened, the task comes back.
 * Neither leaves the task looking locally edited (its `updated_at` stays pinned).
 * Driven through a fake provider adapter — no network.
 * Run with: vitest (packages/shared/test-utils/vitest.harness.config.ts).
 */
import crypto, { randomBytes } from 'node:crypto'
import { afterAll, describe, expect, test } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import { configureTaskRuntimeAdapters, setTaskCompletionDeps } from '@slayzone/task/server'
import type { NormalizedIssue } from '../shared'
import { getAdapter, registerAdapter, type ProviderAdapter } from './adapters'
import { setCredentialKeyRing, storeCredential } from './credentials.js'
import { ensureIntegrationSchema } from './handlers-store.js'
import { runProviderSync } from './sync.js'

const h = await createTestHarness()
await ensureIntegrationSchema(h.slayDb)
setCredentialKeyRing({ current: randomBytes(32) })
const root = h.tmpDir()
configureTaskRuntimeAdapters({
  getDataRoot: () => root,
  killPtysByTaskId: () => {},
  removeTaskProcesses: () => {},
  worktreeRootForTask: async () => null
})

const remote = new Map<string, NormalizedIssue>()
const real = getAdapter('linear')
registerAdapter({
  ...real,
  parseExternalKey: () => null,
  getIssuesBatch: async (_c: string, refs: { id: string }[]) =>
    new Map(refs.flatMap((r) => (remote.has(r.id) ? [[r.id, remote.get(r.id)!] as const] : []))),
  getIssue: async (_c: string, id: string) => remote.get(id) ?? null
} as ProviderAdapter)
afterAll(() => {
  registerAdapter(real)
  setTaskCompletionDeps({})
  h.cleanup()
})

const LOCAL_AT = '2026-01-02 00:00:00'
/** A one-way linked task (no pull: the issue is older; no push: one-way). */
async function seed(): Promise<{ taskId: string; issueId: string }> {
  const projectId = crypto.randomUUID()
  const taskId = crypto.randomUUID()
  const connectionId = crypto.randomUUID()
  const issueId = crypto.randomUUID()
  const ref = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
    .run(projectId, `P-${projectId.slice(0, 4)}`, '#000', '/tmp/p')
  h.db
    .prepare(
      "INSERT INTO tasks (id, project_id, title, status, updated_at) VALUES (?, ?, 'T', 'in_progress', ?)"
    )
    .run(taskId, projectId, LOCAL_AT)
  await storeCredential(h.slayDb, ref, 'secret')
  h.db
    .prepare(
      "INSERT INTO integration_connections (id, provider, credential_ref, enabled) VALUES (?, 'linear', ?, 1)"
    )
    .run(connectionId, ref)
  h.db
    .prepare(
      `INSERT INTO integration_project_mappings
       (id, project_id, provider, connection_id, external_team_id, external_team_key, sync_mode, status_setup_complete)
       VALUES (?, ?, 'linear', ?, 'team', 'ENG', 'one_way', 1)`
    )
    .run(crypto.randomUUID(), projectId, connectionId)
  h.db
    .prepare(
      `INSERT INTO external_links (id, provider, connection_id, external_type, external_id, external_key, task_id)
       VALUES (?, 'linear', ?, 'issue', ?, 'ENG-1', ?)`
    )
    .run(crypto.randomUUID(), connectionId, issueId, taskId)
  return { taskId, issueId }
}
const issue = (id: string, isArchived: boolean): NormalizedIssue => ({
  id,
  key: 'ENG-1',
  title: 'T',
  description: null,
  status: { id: 's', name: 'Todo', type: 'unstarted' },
  updatedAt: '2026-01-01T00:00:00.000Z',
  url: '',
  isArchived,
  assignee: null,
  extras: {}
})
const row = (id: string) =>
  h.db.prepare('SELECT archived_at, updated_at FROM tasks WHERE id = ?').get(id) as {
    archived_at: string | null
    updated_at: string
  }
const sync = (taskId: string) => runProviderSync(h.slayDb, 'linear', { taskId })

describe('an issue archived on its provider', () => {
  test('archives the task, closes its tab, keeps it in sync; reopened, it comes back', async () => {
    const { taskId, issueId } = await seed()
    const closed: string[] = []
    setTaskCompletionDeps({
      midReplySessionIds: async () => [],
      closeTaskTab: (id) => closed.push(id)
    })
    remote.set(issueId, issue(issueId, true))
    await sync(taskId)
    expect(row(taskId)).toMatchObject({ updated_at: LOCAL_AT })
    expect(row(taskId).archived_at).not.toBeNull()
    expect(closed).toEqual([taskId])

    remote.set(issueId, issue(issueId, false))
    await sync(taskId)
    expect(row(taskId)).toEqual({ archived_at: null, updated_at: LOCAL_AT })
  })

  test('waits while an agent is mid-reply, and archives on the next sync after', async () => {
    const { taskId, issueId } = await seed()
    let busy = true
    setTaskCompletionDeps({ midReplySessionIds: async () => (busy ? [`${taskId}:${taskId}`] : []) })
    remote.set(issueId, issue(issueId, true))
    await sync(taskId)
    expect(row(taskId).archived_at).toBeNull()
    busy = false
    await sync(taskId)
    expect(row(taskId).archived_at).not.toBeNull()
  })

  test('a deleted issue archives the task too', async () => {
    const { taskId } = await seed()
    setTaskCompletionDeps({ midReplySessionIds: async () => [] })
    await sync(taskId)
    expect(row(taskId).archived_at).not.toBeNull()
  })
})
