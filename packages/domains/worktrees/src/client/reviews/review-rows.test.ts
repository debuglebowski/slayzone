/**
 * The review inbox's derivation: PR → project (by repo), → task (linked url, else the
 * branch of a worktree in THAT project), → section; hidden PRs left out; counts.
 */
import { describe, expect, it } from 'vitest'
import fixture from '../../server/__fixtures__/review-prs-search.json'
import { parseReviewSearch } from '../../server/review-prs-gh'
import type { ReviewProjectRepo, ReviewTaskLink } from '../../server/review-links'
import { deriveReviewRows, indexReviewLinks, reviewWorktreeProbes } from './review-rows'

const NOW = new Date(2026, 11, 6, 12, 0, 0)
const { prs } = parseReviewSearch(fixture)

const repos: (ReviewProjectRepo & { hubId: string })[] = [
  { hubId: 'h1', projectId: 'widgets', repo: 'acme/widgets' },
  { hubId: 'h1', projectId: 'api', repo: 'acme/api' },
  { hubId: 'h1', projectId: 'local-only', repo: null },
  // The same repo on another hub: its tasks may own PRs too.
  { hubId: 'h2', projectId: 'widgets-2', repo: 'acme/widgets' }
]

function link(o: Partial<ReviewTaskLink> & { hubId?: string }): ReviewTaskLink & { hubId: string } {
  return {
    hubId: 'h1',
    taskId: 't',
    projectId: 'widgets',
    title: 'task',
    status: 'in_progress',
    prUrl: null,
    hasWorktree: false,
    hasBaseDir: false,
    computerId: null,
    worktreeComputerId: null,
    ...o
  }
}

const links = [
  // Linked by url (another spelling of the canonical url).
  link({ taskId: 'linked', prUrl: 'https://github.com/ACME/widgets/pull/192/files' }),
  // Worktree on fix/trim: claims #193 by branch.
  link({ taskId: 'by-branch', hasWorktree: true }),
  // A worktree on 'feat/x' in the API project must not claim widgets' feat/x PRs.
  link({ taskId: 'api-task', projectId: 'api', hasWorktree: true }),
  // Another hub's task, linked by url to #196.
  link({
    hubId: 'h2',
    taskId: 'remote',
    projectId: 'widgets-2',
    prUrl: 'https://github.com/acme/widgets/pull/196'
  })
]

describe('indexReviewLinks', () => {
  it('needs branches only for projects with an unlinked, non-fork PR', () => {
    const index = indexReviewLinks(prs, repos, links)
    expect([...index.branchProjects.values()].map((p) => p.projectId).sort()).toEqual([
      'api',
      'widgets',
      'widgets-2'
    ])
    expect(index.candidates.map((t) => t.id).sort()).toEqual(['api-task', 'by-branch'])
  })

  it('probes one known worktree per project', () => {
    const index = indexReviewLinks(prs, repos, links)
    const probes = reviewWorktreeProbes(index, new Map([['by-branch', '/wt/trim']]), prs)
    expect(probes).toMatchObject([
      { key: 'h1\0widgets', hubId: 'h1', taskId: 'by-branch', path: '/wt/trim' }
    ])
  })

  // A probe is read again only when its answer could match differently: a PR of its
  // repo waiting for a branch match came or went, or a task's worktree path changed
  // (a row event). Not on a timer, and not when a PR's title or checks change.
  it("a probe's version changes with its repo's branch PRs and its worktree paths only", () => {
    const versionOf = (list: typeof prs, paths: [string, string][]) =>
      reviewWorktreeProbes(indexReviewLinks(list, repos, links), new Map(paths), list)[0]?.version
    const paths: [string, string][] = [['by-branch', '/wt/trim']]
    const base = versionOf(prs, paths)
    expect(base).toBeDefined()
    const widget = prs.find((p) => p.repository === 'acme/widgets' && !p.isCrossRepository)!
    expect(
      versionOf(
        prs.map((p) => (p === widget ? { ...p, title: 'renamed' } : p)),
        paths
      )
    ).toBe(base)
    expect(
      versionOf([...prs, { ...widget, url: `${widget.url}9`, headRefName: 'feat/new' }], paths)
    ).not.toBe(base)
    expect(versionOf(prs, [...paths, ['other', '/wt/other']])).toBe(base)
    expect(versionOf(prs, [['by-branch', '/wt/trim-2']])).not.toBe(base)
  })
})

describe('deriveReviewRows', () => {
  const index = indexReviewLinks(prs, repos, links)
  const derive = (hidden: Record<string, string> = {}) =>
    deriveReviewRows({
      prs,
      index,
      worktreePaths: new Map([
        ['by-branch', '/wt/trim'],
        ['api-task', '/wt/api']
      ]),
      worktreesByProject: new Map([
        ['h1\0widgets', [{ path: '/wt/trim', branch: 'fix/trim', isMain: false }]],
        ['h1\0api', [{ path: '/wt/api', branch: 'feat/x', isMain: false }]]
      ]),
      hidden,
      now: NOW
    })

  it('maps sections, projects and tasks; orders by section', () => {
    const { rows } = derive()
    const view = rows.map((r) => [
      r.pr.number,
      r.section,
      r.project?.projectId ?? null,
      r.task ? `${r.task.hubId}:${r.task.taskId}:${r.task.linkedBy}` : null
    ])
    expect(view).toEqual([
      [3399, 'needs', 'api', 'h1:api-task:branch'],
      [3398, 'needs', 'api', 'h1:api-task:branch'],
      [53, 'needs', null, null],
      [192, 'ret', 'widgets', 'h1:linked:url'],
      [193, 'ready', 'widgets', 'h1:by-branch:branch'],
      [196, 'wait', 'widgets', 'h2:remote:url'],
      [12, 'wait', null, null],
      [195, 'drafts', 'widgets', null],
      [194, 'merging', 'widgets', null],
      [190, 'merging', 'widgets', null]
    ])
  })

  it('counts per section and the actionable count', () => {
    const { counts, actionable, hiddenCount } = derive()
    expect(counts).toEqual({ needs: 3, ret: 1, ready: 1, wait: 2, drafts: 1, merging: 2 })
    expect(actionable).toBe(5)
    expect(hiddenCount).toBe(0)
  })

  it('hides a PR while its updatedAt is unchanged', () => {
    const url = 'https://github.com/acme/widgets/pull/192'
    const hidden = derive({ [url]: '2026-12-06T09:00:00Z' })
    expect(hidden.rows.map((r) => r.pr.number)).not.toContain(192)
    expect(hidden.counts.ret).toBe(0)
    expect(hidden.actionable).toBe(4)
    expect(hidden.hiddenCount).toBe(1)
    expect(derive({ [url]: '2026-12-01T00:00:00Z' }).counts.ret).toBe(1)
  })
})
