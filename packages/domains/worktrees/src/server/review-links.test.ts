/**
 * What a hub gives the review inbox besides PRs: its projects' GitHub repos (origin
 * remote, cached) and the open tasks that may own a PR.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import {
  REPO_CACHE_MS,
  clearReviewRepoCache,
  readProjectRepos,
  readReviewTaskLinks,
  setReviewProjectOriginReader
} from './review-links'

const h = await createTestHarness()
const raw = h.db
afterAll(() => h.cleanup())

beforeEach(() => {
  raw.exec('DELETE FROM tasks; DELETE FROM projects;')
  for (const id of ['p1', 'p2', 'p3'])
    raw.prepare('INSERT INTO projects (id, name, color) VALUES (?, ?, ?)').run(id, id, '#000')
})
afterEach(() => {
  setReviewProjectOriginReader(null)
  clearReviewRepoCache()
})

describe('readProjectRepos', () => {
  it("maps each project's GitHub origin to owner/name; others to null", async () => {
    setReviewProjectOriginReader(async (id) =>
      id === 'p1'
        ? 'git@github.com:Acme/Widgets.git'
        : id === 'p2'
          ? 'https://gitlab.com/acme/x.git'
          : null
    )
    expect(await readProjectRepos(h.slayDb)).toEqual([
      { projectId: 'p1', repo: 'acme/widgets' },
      { projectId: 'p2', repo: null },
      { projectId: 'p3', repo: null }
    ])
  })

  it('caches per project; an unreachable computer keeps the last answer, asked again soon', async () => {
    let fail = false
    const read = vi.fn(async (id: string) => {
      if (fail) throw new Error('computer away')
      return `https://github.com/acme/${id}.git`
    })
    setReviewProjectOriginReader(read)
    let t = 1_000_000
    await readProjectRepos(h.slayDb, () => t)
    expect(read).toHaveBeenCalledTimes(3)
    t += REPO_CACHE_MS - 1
    await readProjectRepos(h.slayDb, () => t)
    expect(read).toHaveBeenCalledTimes(3)
    t += 1
    fail = true
    expect((await readProjectRepos(h.slayDb, () => t))[0]).toEqual({
      projectId: 'p1',
      repo: 'acme/p1'
    })
    expect(read).toHaveBeenCalledTimes(6)
    fail = false
    t += 60_000
    await readProjectRepos(h.slayDb, () => t)
    expect(read).toHaveBeenCalledTimes(9)
  })

  it('nothing wired: null repos', async () => {
    expect((await readProjectRepos(h.slayDb))[0]).toEqual({ projectId: 'p1', repo: null })
  })
})

describe('readReviewTaskLinks', () => {
  function addTask(id: string, over: Record<string, unknown> = {}) {
    const row = {
      project_id: 'p1',
      title: id,
      status: 'in_progress',
      pr_url: null,
      has_worktree: 0,
      archived_at: null,
      deleted_at: null,
      is_temporary: 0,
      ...over
    }
    raw
      .prepare(
        `INSERT INTO tasks (id, project_id, title, status, pr_url, has_worktree, archived_at,
           deleted_at, is_temporary) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        row.project_id,
        row.title,
        row.status,
        row.pr_url,
        row.has_worktree,
        row.archived_at,
        row.deleted_at,
        row.is_temporary
      )
  }

  it('open tasks with a linked PR or a worktree, nothing else', async () => {
    addTask('linked', { pr_url: 'https://github.com/acme/widgets/pull/1' })
    addTask('worktree', { has_worktree: 1, project_id: 'p2' })
    addTask('plain')
    addTask('archived', { pr_url: 'x', archived_at: '2026-12-01' })
    addTask('deleted', { has_worktree: 1, deleted_at: '2026-12-01' })
    addTask('temp', { has_worktree: 1, is_temporary: 1 })
    const links = await readReviewTaskLinks(h.slayDb, null)
    expect(links.map((l) => l.taskId).sort()).toEqual(['linked', 'worktree'])
    expect(links.find((l) => l.taskId === 'worktree')).toEqual({
      taskId: 'worktree',
      projectId: 'p2',
      title: 'worktree',
      status: 'in_progress',
      prUrl: null,
      hasWorktree: true,
      hasBaseDir: false,
      computerId: null,
      worktreeComputerId: null
    })
  })
})
