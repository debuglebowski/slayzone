import { describe, expect, it } from 'vitest'
import { PR_VIEW_DEFAULTS } from '@slayzone/ui'
import type {
  GhPrDetail,
  GhPrDetailCommit,
  GhPrReviewThread,
  GhPrTimelineEvent
} from '../../shared/types'
import {
  buildActivity,
  checkDuration,
  checksSummary,
  classifyFile,
  commitRuns,
  diffBars,
  fileListRows,
  foldAll,
  isFolded,
  isFoldable,
  orderFiles,
  readyToMerge,
  runLabel,
  sinceLastReview,
  canReapprove,
  startsMinimized,
  threadKey,
  threadsByLine,
  isDraftOnly,
  unresolvedCount
} from './pr-view-model'

const commit = (oid: string, parentOid: string | null): GhPrDetailCommit => ({
  oid,
  abbreviatedOid: oid.slice(0, 7),
  parentOid,
  messageHeadline: oid,
  messageBody: '',
  author: 'kalle',
  committedDate: '2026-12-01T00:00:00Z',
  additions: 1,
  deletions: 0
})

const thread = (id: string, over: Partial<GhPrReviewThread> = {}): GhPrReviewThread => ({
  id,
  isResolved: false,
  isOutdated: false,
  path: 'a.ts',
  line: 3,
  originalLine: 3,
  startLine: null,
  diffSide: 'RIGHT',
  comments: [
    { id: `${id}c`, databaseId: 1, author: 'philip', body: 'hm', createdAt: '2026-12-02T00:00:00Z' }
  ],
  ...over
})

describe('classifyFile', () => {
  it.each([
    ['pnpm-lock.yaml', 'generated'],
    ['packages/x/dist/index.js', 'generated'],
    ['src/__snapshots__/a.snap', 'generated'],
    ['src/a.test.ts', 'test'],
    ['e2e/fixtures/index.ts', 'test'],
    ['pkg/foo_test.go', 'test'],
    ['src/a.ts', 'source'],
    ['.bogus/BOGUS.md', 'source']
  ])('%s → %s', (path, kind) => expect(classifyFile(path)).toBe(kind))
})

describe('startsMinimized', () => {
  it('viewed files and minimized kinds start collapsed', () => {
    expect(startsMinimized('src/a.ts', true, PR_VIEW_DEFAULTS)).toBe(true)
    expect(startsMinimized('pnpm-lock.yaml', false, PR_VIEW_DEFAULTS)).toBe(true)
    expect(startsMinimized('src/a.test.ts', false, PR_VIEW_DEFAULTS)).toBe(false)
    expect(
      startsMinimized('src/a.test.ts', false, { ...PR_VIEW_DEFAULTS, minimizeTests: true })
    ).toBe(true)
    expect(startsMinimized('src/a.ts', false, PR_VIEW_DEFAULTS)).toBe(false)
  })
})

describe('orderFiles / fileListRows', () => {
  const files = [
    { path: 'src/b.ts', additions: 1, deletions: 0 },
    { path: 'pnpm-lock.yaml', additions: 90, deletions: 9 },
    { path: 'src/a.test.ts', additions: 5, deletions: 0 },
    { path: 'src/lib/c.ts', additions: 20, deletions: 1 }
  ]
  it('path order by default; changes order by size', () => {
    expect(orderFiles(files, PR_VIEW_DEFAULTS).map((f) => f.path)).toEqual([
      'pnpm-lock.yaml',
      'src/a.test.ts',
      'src/b.ts',
      'src/lib/c.ts'
    ])
    expect(
      orderFiles(files, { ...PR_VIEW_DEFAULTS, fileOrder: 'changes' }).map((f) => f.path)
    ).toEqual(['pnpm-lock.yaml', 'src/lib/c.ts', 'src/a.test.ts', 'src/b.ts'])
  })
  it('kind grouping puts source, tests, generated under headers', () => {
    const prefs = { ...PR_VIEW_DEFAULTS, fileGrouping: 'kind' as const }
    const rows = fileListRows(orderFiles(files, prefs), prefs)
    expect(
      rows.map((r) => (r.kind === 'group' ? `#${r.label}` : r.kind === 'file' ? r.name : r.name))
    ).toEqual([
      '#Source',
      'src/b.ts',
      'src/lib/c.ts',
      '#Tests',
      'src/a.test.ts',
      '#Generated',
      'pnpm-lock.yaml'
    ])
  })
  it('tree mode emits a directory row each time the directory changes', () => {
    const prefs = { ...PR_VIEW_DEFAULTS, fileListMode: 'tree' as const }
    const rows = fileListRows(orderFiles(files, prefs), prefs)
    expect(
      rows.map(
        (r) =>
          `${'  '.repeat(r.kind === 'group' ? 0 : r.depth)}${r.kind === 'group' ? r.label : r.name}`
      )
    ).toEqual(['pnpm-lock.yaml', 'src', '  a.test.ts', '  b.ts', '  lib', '    c.ts'])
  })
})

describe('commitRuns', () => {
  const commits = [
    commit('aaaaaaa1', 'base0000'),
    commit('bbbbbbb2', 'aaaaaaa1'),
    commit('ccccccc3', 'bbbbbbb2')
  ]
  it('null for none or all', () => {
    expect(commitRuns(commits, null, 'main')).toBeNull()
    expect(commitRuns(commits, new Set(), 'main')).toBeNull()
    expect(commitRuns(commits, new Set(commits.map((c) => c.oid)), 'main')).toBeNull()
  })
  it('contiguous selection = one run from the first parent', () => {
    expect(commitRuns(commits, new Set(['aaaaaaa1', 'bbbbbbb2']), 'main')).toEqual([
      { base: 'base0000', head: 'bbbbbbb2', oids: ['aaaaaaa1', 'bbbbbbb2'] }
    ])
  })
  it('gap splits into runs; labels name them', () => {
    const runs = commitRuns(commits, new Set(['aaaaaaa1', 'ccccccc3']), 'main')!
    expect(runs.map((r) => [r.base, r.head])).toEqual([
      ['base0000', 'aaaaaaa1'],
      ['bbbbbbb2', 'ccccccc3']
    ])
    expect(runLabel(runs[0])).toBe('aaaaaaa')
    expect(runLabel({ base: 'x', head: 'bbbbbbb2', oids: ['aaaaaaa1', 'bbbbbbb2'] })).toBe(
      'aaaaaaa..bbbbbbb'
    )
  })
  it('root commit falls back to the base branch', () => {
    expect(commitRuns([commit('r', null), commit('s', 'r')], new Set(['r']), 'main')![0].base).toBe(
      'main'
    )
  })
})

describe("draft-only threads (the viewer's pending review)", () => {
  const draft = () => {
    const t = thread('d')
    t.comments = t.comments.map((c) => ({ ...c, pending: true }))
    return t
  }

  it('isDraftOnly: every comment pending; a published thread with a pending reply is not', () => {
    expect(isDraftOnly(draft())).toBe(true)
    expect(isDraftOnly(thread('a'))).toBe(false)
    const mixed = thread('m')
    mixed.comments = [...mixed.comments, { ...mixed.comments[0], id: 'm2', pending: true }]
    expect(isDraftOnly(mixed)).toBe(false)
    expect(isDraftOnly(thread('e', { comments: [] }))).toBe(false)
  })

  it('unresolvedCount: open threads others can see; resolved and draft-only do not count', () => {
    expect(unresolvedCount([thread('a'), thread('r', { isResolved: true }), draft()])).toBe(1)
  })
})

describe('threadsByLine', () => {
  it('keys current threads by side + line, skips outdated', () => {
    const map = threadsByLine([
      thread('t1'),
      thread('t2', { diffSide: 'LEFT', line: 7 }),
      thread('t3', { line: null, isOutdated: true })
    ])
    expect(map.get(threadKey('a.ts', 'new', 3))?.map((t) => t.id)).toEqual(['t1'])
    expect(map.get(threadKey('a.ts', 'old', 7))?.map((t) => t.id)).toEqual(['t2'])
    expect(map.size).toBe(2)
  })
})

describe('buildActivity', () => {
  it('orders everything, folds adjacent commits, drops body-less COMMENTED reviews', () => {
    const events: GhPrTimelineEvent[] = [
      {
        type: 'commit',
        oid: 'k1',
        messageHeadline: 'one',
        author: 'kalle',
        createdAt: '2026-12-01T01:00:00Z'
      },
      {
        type: 'commit',
        oid: 'k2',
        messageHeadline: 'two',
        author: 'kalle',
        createdAt: '2026-12-01T02:00:00Z'
      },
      {
        id: 'c1',
        type: 'comment',
        author: 'philip',
        body: 'nice',
        createdAt: '2026-12-01T03:00:00Z'
      },
      {
        id: 'r1',
        type: 'review',
        author: 'philip',
        body: '',
        reviewState: 'COMMENTED',
        createdAt: '2026-12-02T00:00:00Z'
      },
      {
        id: 'r2',
        type: 'review',
        author: 'philip',
        body: '',
        reviewState: 'APPROVED',
        createdAt: '2026-12-03T00:00:00Z'
      }
    ]
    const entries = buildActivity({ author: 'kalle', createdAt: '2026-12-01T00:00:00Z' }, events, [
      thread('t1')
    ])
    expect(
      entries.map((e) => (e.kind === 'commits' ? `commits:${e.commits.length}` : e.key))
    ).toEqual(['opened', 'commits:2', 'c:c1', 't:t1', 'r:r2'])
  })
})

describe('activity folding', () => {
  const events: GhPrTimelineEvent[] = [
    {
      id: 'c1',
      type: 'comment',
      author: 'philip',
      body: 'nice',
      createdAt: '2026-12-01T03:00:00Z'
    },
    {
      id: 'r1',
      type: 'review',
      author: 'philip',
      body: '',
      reviewState: 'APPROVED',
      createdAt: '2026-12-02T00:00:00Z'
    },
    {
      id: 'r2',
      type: 'review',
      author: 'maria',
      body: 'ok',
      reviewState: 'APPROVED',
      createdAt: '2026-12-03T00:00:00Z'
    }
  ]
  const entries = buildActivity({ author: 'kalle', createdAt: '2026-12-01T00:00:00Z' }, events, [
    thread('t1'),
    thread('t2', { isResolved: true })
  ])
  const byKey = (k: string) => entries.find((e) => e.key === k)!

  it('folds the opening (its description), comments, reviews with a body and threads; nothing else', () => {
    expect(entries.filter(isFoldable).map((e) => e.key)).toEqual([
      'opened',
      'c:c1',
      't:t1',
      't:t2',
      'r:r2'
    ])
  })
  it('resolved threads start folded, the rest open; an explicit fold wins', () => {
    expect(isFolded(byKey('t:t2'), {})).toBe(true)
    expect(isFolded(byKey('t:t1'), {})).toBe(false)
    expect(isFolded(byKey('c:c1'), {})).toBe(false)
    expect(isFolded(byKey('t:t2'), { 't:t2': false })).toBe(false)
    expect(isFolded(byKey('c:c1'), { 'c:c1': true })).toBe(true)
  })
  it('foldAll sets every foldable entry', () => {
    expect(foldAll(entries, true)).toEqual({
      opened: true,
      'c:c1': true,
      't:t1': true,
      't:t2': true,
      'r:r2': true
    })
    const open = foldAll(entries, false)
    expect(entries.filter(isFoldable).some((e) => isFolded(e, open))).toBe(false)
  })
})

describe('diffBars', () => {
  it('splits five blocks by the share of additions and deletions', () => {
    expect(diffBars(0, 0)).toEqual(['none', 'none', 'none', 'none', 'none'])
    expect(diffBars(1, 0)).toEqual(['add', 'add', 'add', 'add', 'add'])
    expect(diffBars(0, 7)).toEqual(['del', 'del', 'del', 'del', 'del'])
    expect(diffBars(10, 10)).toEqual(['add', 'add', 'add', 'del', 'del'])
    expect(diffBars(100, 1)).toEqual(['add', 'add', 'add', 'add', 'del'])
  })
})

describe('readyToMerge', () => {
  const pr = (over: Partial<GhPrDetail>): GhPrDetail =>
    ({
      state: 'OPEN',
      isDraft: false,
      mergeable: 'MERGEABLE',
      mergeStateStatus: 'CLEAN',
      reviewDecision: '',
      checks: [],
      ...over
    }) as GhPrDetail
  it('only an open PR with nothing in the way', () => {
    expect(readyToMerge(pr({}))).toBe(true)
    expect(readyToMerge(pr({ mergeable: 'CONFLICTING' }))).toBe(false)
    expect(readyToMerge(pr({ isDraft: true }))).toBe(false)
    expect(readyToMerge(pr({ state: 'MERGED' }))).toBe(false)
    expect(readyToMerge(pr({ reviewDecision: 'REVIEW_REQUIRED' }))).toBe(false)
  })
})

describe('checks', () => {
  it('summary counts and duration', () => {
    const base = { workflow: undefined, url: null, startedAt: null, completedAt: null }
    expect(
      checksSummary([
        { ...base, name: 'a', state: 'SUCCESS' },
        { ...base, name: 'b', state: 'PENDING' },
        { ...base, name: 'c', state: 'SKIPPED' }
      ])
    ).toEqual({ label: '1 running', tone: 'warn', passed: 1, total: 2 })
    expect(
      checkDuration({
        ...base,
        name: 'a',
        state: 'SUCCESS',
        startedAt: '2026-12-01T00:00:00Z',
        completedAt: '2026-12-01T00:04:03Z'
      })
    ).toBe('4m 03s')
  })
})

describe('sinceLastReview', () => {
  const commits = [
    commit('aaaaaaa1', 'base0000'),
    commit('bbbbbbb2', 'aaaaaaa1'),
    commit('ccccccc3', 'bbbbbbb2'),
    commit('ddddddd4', 'ccccccc3')
  ]
  const detail = (review: { commitOid: string; state?: string } | null, head = 'ddddddd4') => ({
    commits,
    headRefOid: head,
    viewerLastReview: review
      ? {
          commitOid: review.commitOid,
          state: (review.state ?? 'APPROVED') as 'APPROVED',
          submittedAt: null
        }
      : null
  })

  it('null when the viewer never reviewed, or nothing landed since', () => {
    expect(sinceLastReview(detail(null))).toBeNull()
    expect(sinceLastReview({ commits, headRefOid: 'ddddddd4' })).toBeNull()
    expect(sinceLastReview(detail({ commitOid: 'ddddddd4' }))).toBeNull()
  })

  it('base = the head the review was on, head = the current head, with the commits that landed since', () => {
    expect(sinceLastReview(detail({ commitOid: 'bbbbbbb2' }))).toEqual({
      base: 'bbbbbbb2',
      head: 'ddddddd4',
      oids: ['ccccccc3', 'ddddddd4'],
      newCommits: 2,
      rewritten: false,
      reviewState: 'APPROVED'
    })
  })

  it('a reviewed head no longer in the PR (force-push) still compares, marked rewritten', () => {
    expect(sinceLastReview(detail({ commitOid: 'old0000' }))).toEqual({
      base: 'old0000',
      head: 'ddddddd4',
      oids: [],
      newCommits: null,
      rewritten: true,
      reviewState: 'APPROVED'
    })
  })
})

describe('canReapprove', () => {
  const base = {
    state: 'OPEN' as const,
    author: 'alice',
    viewerLogin: 'me',
    reviewers: [{ login: 'me', requestAs: 'me', isTeam: false, state: 'APPROVED' as const }]
  }
  it('an approval with new commits since can be given again; without, not', () => {
    expect(canReapprove(base, { newCommits: 2 })).toBe(true)
    expect(canReapprove(base, null)).toBe(false)
    expect(canReapprove({ ...base, state: 'MERGED' as const }, { newCommits: 2 })).toBe(false)
    expect(canReapprove({ ...base, reviewers: [] }, { newCommits: 2 })).toBe(false)
  })
})
