/**
 * The PR panel's rich read (`getPrDetail`, one `gh api graphql` call plus cursor
 * follow-ups) and its mutations — all through the routed gh executor.
 *
 * Run with: npx vitest run src/server/gh-pr-detail.test.ts (from packages/domains/worktrees)
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@slayzone/diagnostics/server', () => ({ recordDiagnosticEvent: () => undefined }))

const {
  addPrDraftComment,
  addPrLineComment,
  deletePrReviewComment,
  discardPrPendingReview,
  getPrBehindBy,
  getPrComments,
  getPrDetail,
  getPrRangeDiff,
  parseGhPrDetail,
  replyToPrThread,
  requestPrReviewers,
  setGhExecutor,
  setPrAutoMerge,
  markPrReady,
  setPrFileViewed,
  setPrThreadResolved,
  submitPrReview,
  updatePrBranch
} = await import('./gh-cli')
type GhExecutor = import('./gh-cli').GhExecutor
type RawGhPrDetailData = import('./gh-cli').RawGhPrDetailData

type Call = { args: string[]; cwd?: string; timeout?: number; stdin?: string }
type Reply = { status: number | null; stdout: string; stderr?: string }

/** A fake gh: `route` answers each call (by argv); every call is recorded. */
function fakeGh(route: (args: string[]) => Reply) {
  const calls: Call[] = []
  const exec: GhExecutor = async (args, opts) => {
    calls.push({
      args,
      cwd: opts.cwd,
      timeout: opts.timeout,
      ...(opts.stdin === undefined ? {} : { stdin: opts.stdin })
    })
    return { stderr: '', ...route(args) }
  }
  setGhExecutor(exec)
  return calls
}

/** The GraphQL document of a `gh api graphql` call. */
const queryOf = (args: string[]) => args.find((a) => a.startsWith('query='))?.slice(6) ?? ''
const ok = (data: unknown): Reply => ({ status: 0, stdout: JSON.stringify({ data }) })
const page = <T>(nodes: T[], next: string | null = null) => ({
  pageInfo: { hasNextPage: next !== null, endCursor: next },
  nodes
})
/** The value passed for `-f name=` / `-F name=`. */
function fieldOf(args: string[], name: string): string | undefined {
  for (let i = 0; i < args.length - 1; i++) {
    if ((args[i] === '-f' || args[i] === '-F') && args[i + 1].startsWith(`${name}=`)) {
      return args[i + 1].slice(name.length + 1)
    }
  }
  return undefined
}

const thread = (id: string, path: string) => ({
  id,
  isResolved: false,
  isOutdated: false,
  path,
  line: 12,
  originalLine: 10,
  startLine: null,
  diffSide: 'RIGHT',
  comments: {
    nodes: [
      {
        id: `${id}-c1`,
        databaseId: 1001,
        author: { login: 'bob' },
        body: 'nit',
        createdAt: '2026-12-01T10:00:00Z'
      }
    ]
  }
})

const commit = (oid: string, parent: string | null, login: string | null, name = 'Some One') => ({
  commit: {
    oid,
    abbreviatedOid: oid.slice(0, 7),
    messageHeadline: `commit ${oid}`,
    messageBody: '',
    committedDate: '2026-12-01T09:00:00Z',
    additions: 3,
    deletions: 1,
    parents: { nodes: parent ? [{ oid: parent }] : [] },
    author: { name, user: login ? { login } : null }
  }
})

const checkRun = (
  name: string,
  status: string,
  conclusion: string | null,
  workflow: string | null = null
) => ({
  __typename: 'CheckRun',
  name,
  status,
  conclusion,
  startedAt: '2026-12-01T09:01:00Z',
  completedAt: status === 'COMPLETED' ? '2026-12-01T09:05:00Z' : null,
  detailsUrl: `https://github.com/o/r/runs/${name}`,
  checkSuite: { workflowRun: workflow ? { workflow: { name: workflow } } : null }
})
const statusContext = (context: string, state: string) => ({
  __typename: 'StatusContext',
  context,
  state,
  targetUrl: `https://ci.example/${context}`,
  createdAt: '2026-12-01T09:02:00Z'
})

function prNode(over: Record<string, unknown> = {}) {
  return {
    id: 'PR_kw42',
    number: 42,
    title: 'Add thing',
    body: 'body',
    url: 'https://github.com/o/r/pull/42',
    state: 'OPEN',
    headRefName: 'feature',
    headRefOid: 'ccc3333',
    baseRefName: 'main',
    isCrossRepository: false,
    isDraft: false,
    author: { login: 'alice' },
    createdAt: '2026-12-01T08:00:00Z',
    reviewDecision: 'REVIEW_REQUIRED',
    additions: 30,
    deletions: 5,
    changedFiles: 2,
    mergeable: 'MERGEABLE',
    mergeStateStatus: 'BEHIND',
    autoMergeRequest: { mergeMethod: 'SQUASH', enabledBy: { login: 'alice' } },
    labels: { nodes: [{ name: 'bug' }, { name: 'ui' }] },
    reviewRequests: {
      nodes: [
        { requestedReviewer: { __typename: 'User', login: 'bob' } },
        {
          requestedReviewer: {
            __typename: 'Team',
            name: 'Core',
            slug: 'core',
            combinedSlug: 'acme/core'
          }
        },
        // Re-requested after reviewing: awaiting their review again, as on GitHub.
        { requestedReviewer: { __typename: 'User', login: 'carol' } }
      ]
    },
    latestReviews: {
      nodes: [
        { author: { login: 'carol' }, state: 'APPROVED' },
        { author: { login: 'dave' }, state: 'CHANGES_REQUESTED' },
        // The author's own replies are not a review of their PR.
        { author: { login: 'alice' }, state: 'COMMENTED' }
      ]
    },
    headCommit: {
      nodes: [
        {
          commit: {
            statusCheckRollup: {
              state: 'FAILURE',
              contexts: page([
                checkRun('build', 'COMPLETED', 'SUCCESS', 'CI'),
                checkRun('lint', 'IN_PROGRESS', null, 'CI'),
                checkRun('queued', 'QUEUED', null),
                checkRun('e2e', 'COMPLETED', 'TIMED_OUT', 'CI'),
                checkRun('needs-ok', 'COMPLETED', 'ACTION_REQUIRED'),
                checkRun('boot', 'COMPLETED', 'STARTUP_FAILURE'),
                checkRun('docs', 'COMPLETED', 'SKIPPED'),
                checkRun('info', 'COMPLETED', 'NEUTRAL'),
                checkRun('old', 'COMPLETED', 'STALE'),
                checkRun('stopped', 'COMPLETED', 'CANCELLED'),
                checkRun('broken', 'COMPLETED', 'FAILURE'),
                statusContext('ci/legacy', 'SUCCESS'),
                statusContext('ci/expected', 'EXPECTED'),
                statusContext('ci/err', 'ERROR')
              ])
            }
          }
        }
      ]
    },
    commits: page([commit('aaa1111', 'base000', 'alice'), commit('bbb2222', 'aaa1111', null)]),
    reviewThreads: page([thread('T1', 'src/a.ts')]),
    files: page([
      { path: 'src/a.ts', additions: 20, deletions: 5, viewerViewedState: 'VIEWED' },
      { path: 'src/b.ts', additions: 10, deletions: 0, viewerViewedState: 'UNVIEWED' }
    ]),
    ...over
  }
}

/** Wire JSON: enum fields are plain strings here, as they are on the wire. */
const detailData = (pr = prNode()) =>
  ({
    viewer: { login: 'me' },
    repository: { pullRequest: pr }
  }) as unknown as RawGhPrDetailData

afterEach(() => setGhExecutor(null))

describe('parseGhPrDetail', () => {
  const d = parseGhPrDetail(detailData())

  it('carries every GhPullRequest field with parseGhPr semantics', () => {
    expect(d).toMatchObject({
      number: 42,
      title: 'Add thing',
      body: 'body',
      url: 'https://github.com/o/r/pull/42',
      state: 'OPEN',
      headRefName: 'feature',
      baseRefName: 'main',
      isCrossRepository: false,
      isDraft: false,
      author: 'alice',
      createdAt: '2026-12-01T08:00:00Z',
      reviewDecision: 'REVIEW_REQUIRED',
      statusCheckRollup: 'FAILURE'
    })
  })

  it('carries the detail scalars', () => {
    expect(d).toMatchObject({
      id: 'PR_kw42',
      headRefOid: 'ccc3333',
      additions: 30,
      deletions: 5,
      changedFiles: 2,
      mergeable: 'MERGEABLE',
      mergeStateStatus: 'BEHIND',
      autoMerge: { method: 'squash', enabledBy: 'alice' },
      labels: ['bug', 'ui'],
      viewerLogin: 'me'
    })
  })

  it('merges latest reviews with requests: reviewed shows its review, else REQUESTED', () => {
    expect(d.reviewers).toEqual([
      { login: 'carol', requestAs: 'carol', isTeam: false, state: 'REQUESTED' },
      { login: 'dave', requestAs: 'dave', isTeam: false, state: 'CHANGES_REQUESTED' },
      { login: 'bob', requestAs: 'bob', isTeam: false, state: 'REQUESTED' },
      // A team shows its name; GitHub requests it as `org/slug`.
      { login: 'Core', requestAs: 'acme/core', isTeam: true, state: 'REQUESTED' }
    ])
  })

  it('normalises check runs and status contexts to GhPrCheckState', () => {
    const byName = Object.fromEntries(d.checks.map((c) => [c.name, c.state]))
    expect(byName).toEqual({
      build: 'SUCCESS',
      lint: 'PENDING',
      queued: 'PENDING',
      e2e: 'FAILURE',
      'needs-ok': 'FAILURE',
      boot: 'FAILURE',
      docs: 'SKIPPED',
      info: 'NEUTRAL',
      old: 'CANCELLED',
      stopped: 'CANCELLED',
      broken: 'FAILURE',
      'ci/legacy': 'SUCCESS',
      'ci/expected': 'PENDING',
      'ci/err': 'FAILURE'
    })
    expect(d.checks[0]).toEqual({
      name: 'build',
      workflow: 'CI',
      state: 'SUCCESS',
      startedAt: '2026-12-01T09:01:00Z',
      completedAt: '2026-12-01T09:05:00Z',
      url: 'https://github.com/o/r/runs/build'
    })
    expect(d.checks.find((c) => c.name === 'queued')?.workflow).toBeUndefined()
    expect(d.checks.find((c) => c.name === 'ci/legacy')).toEqual({
      name: 'ci/legacy',
      workflow: undefined,
      state: 'SUCCESS',
      startedAt: '2026-12-01T09:02:00Z',
      completedAt: '2026-12-01T09:02:00Z',
      url: 'https://ci.example/ci/legacy'
    })
    expect(d.checks.find((c) => c.name === 'ci/expected')?.completedAt).toBeNull()
  })

  it('commits oldest first with first parent and login || name', () => {
    expect(d.commits).toEqual([
      {
        oid: 'aaa1111',
        abbreviatedOid: 'aaa1111',
        parentOid: 'base000',
        messageHeadline: 'commit aaa1111',
        messageBody: '',
        author: 'alice',
        committedDate: '2026-12-01T09:00:00Z',
        additions: 3,
        deletions: 1
      },
      expect.objectContaining({ oid: 'bbb2222', parentOid: 'aaa1111', author: 'Some One' })
    ])
  })

  it('threads and files', () => {
    expect(d.threads).toEqual([
      {
        id: 'T1',
        isResolved: false,
        isOutdated: false,
        path: 'src/a.ts',
        line: 12,
        originalLine: 10,
        startLine: null,
        diffSide: 'RIGHT',
        comments: [
          {
            id: 'T1-c1',
            databaseId: 1001,
            author: 'bob',
            body: 'nit',
            createdAt: '2026-12-01T10:00:00Z',
            pending: false
          }
        ]
      }
    ])
    expect(d.files).toEqual([
      { path: 'src/a.ts', additions: 20, deletions: 5, viewed: 'VIEWED' },
      { path: 'src/b.ts', additions: 10, deletions: 0, viewed: 'UNVIEWED' }
    ])
  })

  it('tolerates a ghost author, no rollup, no auto-merge, a root commit', () => {
    const bare = parseGhPrDetail(
      detailData(
        prNode({
          author: null,
          autoMergeRequest: null,
          headCommit: { nodes: [{ commit: { statusCheckRollup: null } }] },
          commits: page([commit('aaa1111', null, null)]),
          reviewDecision: null
        })
      )
    )
    expect(bare.author).toBe('ghost')
    expect(bare.autoMerge).toBeNull()
    expect(bare.checks).toEqual([])
    expect(bare.statusCheckRollup).toBe('')
    expect(bare.reviewDecision).toBe('')
    expect(bare.commits[0].parentOid).toBeNull()
  })

  it("the viewer's latest submitted review: the head it reviewed (base of 'since my last review')", () => {
    expect(d.viewerLastReview).toBeNull()
    const reviewed = (node: Record<string, unknown>) =>
      parseGhPrDetail(
        detailData(
          prNode({
            latestReviews: {
              nodes: [{ author: { login: 'carol' }, state: 'APPROVED', commit: { oid: 'x' } }, node]
            }
          })
        )
      ).viewerLastReview
    expect(
      reviewed({
        author: { login: 'me' },
        state: 'APPROVED',
        commit: { oid: 'bbb2222' },
        submittedAt: '2026-12-02T10:00:00Z'
      })
    ).toEqual({ commitOid: 'bbb2222', state: 'APPROVED', submittedAt: '2026-12-02T10:00:00Z' })
    // A pending review is an unsent draft; a review without its commit says nothing.
    expect(
      reviewed({ author: { login: 'me' }, state: 'PENDING', commit: { oid: 'bbb2222' } })
    ).toBeNull()
    expect(reviewed({ author: { login: 'me' }, state: 'COMMENTED', commit: null })).toBeNull()
  })

  it("the viewer's pending (unsent) review, and which thread comments are its drafts", () => {
    expect(d.pendingReview).toBeNull()
    const draft = {
      ...thread('T9', 'src/b.ts'),
      comments: {
        nodes: [
          {
            id: 'T9-c1',
            databaseId: 9001,
            author: { login: 'me' },
            body: 'draft',
            createdAt: '2026-12-02T10:00:00Z',
            state: 'PENDING'
          }
        ]
      }
    }
    const withPending = parseGhPrDetail(
      detailData(
        prNode({
          reviewThreads: page([thread('T1', 'src/a.ts'), draft]),
          pendingReview: {
            nodes: [
              // Another user's pending review is never visible; guard anyway.
              {
                id: 'PRR_x',
                author: { login: 'eve' },
                commit: { oid: 'x' },
                comments: { totalCount: 9 }
              },
              {
                id: 'PRR_me',
                author: { login: 'me' },
                commit: { oid: 'ccc3333' },
                comments: { totalCount: 1 }
              }
            ]
          }
        })
      )
    )
    expect(withPending.pendingReview).toEqual({ id: 'PRR_me', commitOid: 'ccc3333', comments: 1 })
    expect(withPending.threads.map((t) => t.comments.map((c) => [c.id, c.pending]))).toEqual([
      [['T1-c1', false]],
      [['T9-c1', true]]
    ])
  })

  it('has no behindBy: that is its own read (getPrBehindBy)', () => {
    expect('behindBy' in d).toBe(false)
  })

  it('throws when the PR is missing from the payload', () => {
    expect(() =>
      parseGhPrDetail({ viewer: { login: 'me' }, repository: { pullRequest: null } })
    ).toThrow(/not found/i)
  })
})

describe('getPrDetail', () => {
  it('one graphql read with gh placeholders and cursor follow-ups; no compare', async () => {
    const calls = fakeGh((args) => {
      const q = queryOf(args)
      if (q.includes('query PrDetail(')) {
        return ok(
          detailData(
            prNode({
              reviewThreads: page([thread('T1', 'src/a.ts')], 'thr-1'),
              files: page(
                [{ path: 'src/a.ts', additions: 1, deletions: 0, viewerViewedState: 'VIEWED' }],
                'file-1'
              ),
              commits: page([commit('aaa1111', 'base000', 'alice')], 'com-1')
            })
          )
        )
      }
      if (q.includes('query PrReviewThreadsPage(')) {
        return ok({
          repository: { pullRequest: { reviewThreads: page([thread('T2', 'src/b.ts')]) } }
        })
      }
      if (q.includes('query PrFilesPage(')) {
        const cursor = fieldOf(args, 'cursor')
        return ok({
          repository: {
            pullRequest: {
              files:
                cursor === 'file-1'
                  ? page(
                      [
                        {
                          path: 'src/b.ts',
                          additions: 2,
                          deletions: 1,
                          viewerViewedState: 'DISMISSED'
                        }
                      ],
                      'file-2'
                    )
                  : page([
                      {
                        path: 'src/c.ts',
                        additions: 0,
                        deletions: 3,
                        viewerViewedState: 'UNVIEWED'
                      }
                    ])
            }
          }
        })
      }
      if (q.includes('query PrCommitsPage(')) {
        return ok({
          repository: { pullRequest: { commits: page([commit('bbb2222', 'aaa1111', 'bob')]) } }
        })
      }
      throw new Error(`unexpected gh call: ${args.join(' ')}`)
    })

    const d = await getPrDetail('/repo', 42)

    expect(d.threads.map((t) => t.id)).toEqual(['T1', 'T2'])
    expect(d.files.map((f) => [f.path, f.viewed])).toEqual([
      ['src/a.ts', 'VIEWED'],
      ['src/b.ts', 'DISMISSED'],
      ['src/c.ts', 'UNVIEWED']
    ])
    expect(d.commits.map((c) => c.oid)).toEqual(['aaa1111', 'bbb2222'])
    expect(d.complete).toBe(true)
    expect('behindBy' in d).toBe(false)

    const main = calls[0]
    expect(main.cwd).toBe('/repo')
    expect(main.args.slice(0, 2)).toEqual(['api', 'graphql'])
    expect(queryOf(main.args)).toContain('query PrDetail(')
    expect(fieldOf(main.args, 'owner')).toBe('{owner}')
    expect(fieldOf(main.args, 'name')).toBe('{repo}')
    expect(fieldOf(main.args, 'number')).toBe('42')
    // Placeholders and ints are typed fields (-F); the query is a raw string (-f).
    expect(main.args[main.args.indexOf('owner={owner}') - 1]).toBe('-F')
    expect(main.args[main.args.indexOf('number=42') - 1]).toBe('-F')

    const threadsPage = calls.find((c) => queryOf(c.args).includes('query PrReviewThreadsPage('))
    expect(fieldOf(threadsPage!.args, 'cursor')).toBe('thr-1')
    expect(threadsPage!.args[threadsPage!.args.indexOf('cursor=thr-1') - 1]).toBe('-f')
    expect(calls.filter((c) => queryOf(c.args).includes('query PrFilesPage('))).toHaveLength(2)

    // Every call goes through the checkout's executor.
    expect(calls.every((c) => c.cwd === '/repo')).toBe(true)
  })

  it("pages: 'first' reads only the first page of each connection, marked incomplete", async () => {
    const calls = fakeGh((args) => {
      if (queryOf(args).includes('query PrDetail(')) {
        return ok(
          detailData(
            prNode({
              reviewThreads: page([thread('T1', 'src/a.ts')], 'thr-1'),
              files: page(
                [{ path: 'src/a.ts', additions: 1, deletions: 0, viewerViewedState: 'VIEWED' }],
                'file-1'
              )
            })
          )
        )
      }
      throw new Error(`unexpected gh call: ${args.join(' ')}`)
    })
    const d = await getPrDetail('/repo', 42, { pages: 'first' })
    expect(calls).toHaveLength(1)
    expect(d.complete).toBe(false)
    expect(d.threads.map((t) => t.id)).toEqual(['T1'])
    expect(d.files.map((f) => f.path)).toEqual(['src/a.ts'])
  })

  it("pages: 'first' with nothing more to follow is complete", async () => {
    const calls = fakeGh((args) => {
      if (queryOf(args).includes('query PrDetail(')) return ok(detailData())
      throw new Error(`unexpected gh call: ${args.join(' ')}`)
    })
    const d = await getPrDetail('/repo', 42, { pages: 'first' })
    expect(calls).toHaveLength(1)
    expect(d.complete).toBe(true)
  })

  it('graphql errors with exit 0 are a failure', async () => {
    fakeGh(() => ({
      status: 0,
      stdout: JSON.stringify({
        data: { viewer: { login: 'me' }, repository: { pullRequest: null } },
        errors: [{ message: 'Could not resolve to a PullRequest with the number of 999.' }]
      })
    }))
    await expect(getPrDetail('/repo', 999)).rejects.toThrow(
      /gh api graphql failed: Could not resolve to a PullRequest/
    )
  })

  it('a non-zero exit throws with gh stderr', async () => {
    fakeGh(() => ({ status: 1, stdout: '', stderr: 'HTTP 401: Bad credentials' }))
    await expect(getPrDetail('/repo', 42)).rejects.toThrow(
      /gh api graphql failed: HTTP 401: Bad credentials/
    )
  })

  it('a failing follow-up page fails the read (no silently partial list)', async () => {
    fakeGh((args) => {
      const q = queryOf(args)
      if (q.includes('query PrDetail(')) {
        return ok(detailData(prNode({ files: page([], 'file-1') })))
      }
      return { status: 1, stdout: '', stderr: 'rate limited' }
    })
    await expect(getPrDetail('/repo', 42)).rejects.toThrow(/rate limited/)
  })
})

describe('getPrBehindBy', () => {
  it("the base repo's compare of the head ref, by gh placeholders", async () => {
    const calls = fakeGh((args) =>
      queryOf(args).includes('query PrBehindBy(')
        ? ok({ repository: { pullRequest: { baseRef: { compare: { behindBy: 4 } } } } })
        : { status: 1, stdout: '', stderr: `unexpected gh call: ${args.join(' ')}` }
    )
    expect(await getPrBehindBy('/repo', 42, 'feature')).toBe(4)
    expect(calls).toHaveLength(1)
    expect(calls[0].cwd).toBe('/repo')
    expect(fieldOf(calls[0].args, 'owner')).toBe('{owner}')
    expect(fieldOf(calls[0].args, 'number')).toBe('42')
    expect(fieldOf(calls[0].args, 'head')).toBe('feature')
  })

  it('best-effort: any failure is unknown (null), never a throw', async () => {
    for (const fail of [
      { status: 1, stdout: '', stderr: 'gh: Could not resolve to a Ref' },
      {
        status: 0,
        stdout: JSON.stringify({
          data: { repository: { pullRequest: { baseRef: { compare: null } } } },
          errors: [{ message: 'boom' }]
        })
      },
      ok({ repository: { pullRequest: { baseRef: null } } })
    ]) {
      fakeGh(() => fail as Reply)
      expect(await getPrBehindBy('/repo', 42, 'feature')).toBeNull()
    }
  })
})

describe('getPrComments', () => {
  it('no repo lookup first: every call starts at once, REST paths by gh placeholders', async () => {
    const calls = fakeGh((args) => {
      if (args[0] === 'pr' && args[1] === 'view') {
        return {
          status: 0,
          stdout: JSON.stringify({
            comments: [
              { id: 'IC1', author: { login: 'bob' }, body: 'hi', createdAt: '2026-12-01T10:00:00Z' }
            ],
            reviews: [
              {
                id: 'R1',
                author: { login: 'carol' },
                body: '',
                state: 'APPROVED',
                submittedAt: '2026-12-01T11:00:00Z'
              }
            ],
            commits: []
          })
        }
      }
      if (args[1] === 'repos/{owner}/{repo}/pulls/42/comments') {
        return { status: 0, stdout: JSON.stringify([{ path: 'src/a.ts', review_id: 7 }]) }
      }
      if (args[1] === 'repos/{owner}/{repo}/pulls/42/reviews') {
        return {
          status: 0,
          stdout: JSON.stringify([{ id: 7, submitted_at: '2026-12-01T11:00:00Z' }])
        }
      }
      return { status: 1, stdout: '', stderr: `unexpected gh call: ${args.join(' ')}` }
    })
    const events = await getPrComments('/repo', 42)
    expect(calls.some((c) => c.args[0] === 'repo')).toBe(false)
    expect(calls).toHaveLength(3)
    expect(calls.every((c) => c.cwd === '/repo')).toBe(true)
    expect(events.map((e) => e.type)).toEqual(['comment', 'review'])
    expect(events[1]).toMatchObject({ reviewState: 'APPROVED', reviewFiles: ['src/a.ts'] })
  })
})

describe('PR mutations: argv', () => {
  const okAll = () => fakeGh(() => ({ status: 0, stdout: '{"data":{}}' }))

  it('setPrThreadResolved: resolve / unresolve mutations by thread id', async () => {
    const calls = okAll()
    await setPrThreadResolved({ repoPath: '/repo', threadId: 'T1', resolved: true })
    await setPrThreadResolved({ repoPath: '/repo', threadId: 'T1', resolved: false })
    expect(calls[0].args.slice(0, 2)).toEqual(['api', 'graphql'])
    expect(queryOf(calls[0].args)).toContain('resolveReviewThread(')
    expect(queryOf(calls[1].args)).toContain('unresolveReviewThread(')
    expect(fieldOf(calls[0].args, 'threadId')).toBe('T1')
    expect(calls[0].args[calls[0].args.indexOf('threadId=T1') - 1]).toBe('-f')
  })

  it('replyToPrThread: addPullRequestReviewThreadReply with a raw body', async () => {
    const calls = okAll()
    await replyToPrThread({ repoPath: '/repo', threadId: 'T1', body: '@file 42' })
    expect(queryOf(calls[0].args)).toContain('addPullRequestReviewThreadReply(')
    expect(fieldOf(calls[0].args, 'threadId')).toBe('T1')
    // -f: a body starting with "@" or looking like a number stays a literal string.
    expect(calls[0].args[calls[0].args.indexOf('body=@file 42') - 1]).toBe('-f')
  })

  it('graphql mutation errors with exit 0 throw', async () => {
    fakeGh(() => ({
      status: 0,
      stdout: JSON.stringify({ data: null, errors: [{ message: 'Resource not accessible' }] })
    }))
    await expect(
      setPrThreadResolved({ repoPath: '/repo', threadId: 'T1', resolved: true })
    ).rejects.toThrow(/Resource not accessible/)
  })

  it('addPrLineComment: REST pulls/N/comments, line as a number, strings raw', async () => {
    const calls = okAll()
    await addPrLineComment({
      repoPath: '/repo',
      prNumber: 42,
      commitId: 'ccc3333',
      path: 'src/a.ts',
      line: 12,
      side: 'RIGHT',
      body: 'nit'
    })
    expect(calls[0].args).toEqual([
      'api',
      '--method',
      'POST',
      'repos/{owner}/{repo}/pulls/42/comments',
      '-f',
      'commit_id=ccc3333',
      '-f',
      'path=src/a.ts',
      '-F',
      'line=12',
      '-f',
      'side=RIGHT',
      '-f',
      'body=nit'
    ])
  })

  it('addPrLineComment: refuses a bad side or line before gh', async () => {
    const calls = okAll()
    const base = {
      repoPath: '/repo',
      prNumber: 42,
      commitId: 'c',
      path: 'a',
      body: 'x'
    }
    await expect(addPrLineComment({ ...base, line: 0, side: 'RIGHT' })).rejects.toThrow(/line/)
    await expect(addPrLineComment({ ...base, line: 1, side: 'UP' as never })).rejects.toThrow(
      /side/
    )
    expect(calls).toEqual([])
  })

  it('updatePrBranch', async () => {
    const calls = okAll()
    await updatePrBranch('/repo', 42)
    expect(calls[0].args).toEqual(['pr', 'update-branch', '42'])
  })

  it('setPrAutoMerge: enable with a strategy, disable', async () => {
    const calls = okAll()
    await setPrAutoMerge('/repo', 42, true, 'squash')
    await setPrAutoMerge('/repo', 42, true, 'rebase')
    await setPrAutoMerge('/repo', 42, false, 'squash')
    expect(calls.map((c) => c.args)).toEqual([
      ['pr', 'merge', '42', '--auto', '--squash'],
      ['pr', 'merge', '42', '--auto', '--rebase'],
      ['pr', 'merge', '42', '--disable-auto']
    ])
  })

  it('markPrReady: draft → ready for review', async () => {
    const calls = okAll()
    await markPrReady('/repo', 42)
    expect(calls.map((c) => c.args)).toEqual([['pr', 'ready', '42']])
  })

  it('setPrFileViewed: mark / unmark by PR node id and path', async () => {
    const calls = okAll()
    await setPrFileViewed('/repo', 'PR_kw42', 'src/a.ts', true)
    await setPrFileViewed('/repo', 'PR_kw42', 'src/a.ts', false)
    expect(queryOf(calls[0].args)).toContain('markFileAsViewed(')
    expect(queryOf(calls[1].args)).toContain('unmarkFileAsViewed(')
    expect(fieldOf(calls[0].args, 'pullRequestId')).toBe('PR_kw42')
    expect(fieldOf(calls[0].args, 'path')).toBe('src/a.ts')
  })

  it('requestPrReviewers: one --add-reviewer list; none = no call', async () => {
    const calls = okAll()
    await requestPrReviewers('/repo', 42, ['bob', 'org/core'])
    await requestPrReviewers('/repo', 42, [])
    expect(calls.map((c) => c.args)).toEqual([
      ['pr', 'edit', '42', '--add-reviewer', 'bob,org/core']
    ])
  })

  it('getPrRangeDiff: compare BASE...HEAD as a diff, large timeout', async () => {
    const calls = fakeGh(() => ({ status: 0, stdout: 'diff --git a/x b/x\n' }))
    expect(await getPrRangeDiff('/repo', 'aaa1111', 'bbb2222')).toBe('diff --git a/x b/x\n')
    expect(calls[0]).toEqual({
      args: [
        'api',
        'repos/{owner}/{repo}/compare/aaa1111...bbb2222',
        '-H',
        'Accept: application/vnd.github.v3.diff'
      ],
      cwd: '/repo',
      timeout: 30000
    })
  })

  it('getPrRangeDiff: refuses a ref that could leave the compare endpoint', async () => {
    const calls = okAll()
    await expect(getPrRangeDiff('/repo', '../../user', 'b')).rejects.toThrow(/ref/)
    await expect(getPrRangeDiff('/repo', 'a', 'b?x=1')).rejects.toThrow(/ref/)
    expect(calls).toEqual([])
  })

  it('getPrRangeDiff: gh failure throws', async () => {
    fakeGh(() => ({ status: 1, stdout: '', stderr: 'HTTP 404' }))
    await expect(getPrRangeDiff('/repo', 'a', 'b')).rejects.toThrow(
      'gh api compare failed: HTTP 404'
    )
  })
})

describe('reviews: submit pinned to a head, drafts batched into one pending review', () => {
  type Pending = { id: string; viewerDidAuthor: boolean; comments: { totalCount: number } }
  /** gh with these pending reviews (the lookup), every other call `other`. */
  const ghWith = (pending: Pending[], other: (args: string[]) => Reply = () => ok({})) =>
    fakeGh((args) =>
      queryOf(args).includes('query PendingReview')
        ? ok({ repository: { pullRequest: { id: 'PR_kw42', reviews: { nodes: pending } } } })
        : other(args)
    )
  const mine = (id: string, comments: number): Pending => ({
    id,
    viewerDidAuthor: true,
    comments: { totalCount: comments }
  })
  const REVIEWS = 'repos/{owner}/{repo}/pulls/42/reviews'
  const restCalls = (calls: Call[]) => calls.filter((c) => c.args.includes(REVIEWS))
  const mutations = (calls: Call[]) => calls.filter((c) => queryOf(c.args).startsWith('mutation'))
  const draft = {
    repoPath: '/repo',
    prNumber: 42,
    commitId: 'ccc3333',
    path: 'src/a.ts',
    line: 12,
    side: 'RIGHT' as const,
    body: 'nit'
  }

  it('no pending review: REST POST reviews pinned to the head the user reviewed', async () => {
    const calls = ghWith([])
    await submitPrReview({
      repoPath: '/repo',
      prNumber: 42,
      event: 'APPROVE',
      body: '',
      commitId: 'ccc3333'
    })
    await submitPrReview({ repoPath: '/repo', prNumber: 42, event: 'COMMENT', body: '@hm' })
    const rest = restCalls(calls)
    expect(rest.map((c) => c.args)).toEqual([
      ['api', '--method', 'POST', REVIEWS, '--input', '-'],
      ['api', '--method', 'POST', REVIEWS, '--input', '-']
    ])
    // JSON on stdin: a body is never read as a file (`@`) or a number.
    expect(rest.map((c) => JSON.parse(c.stdin ?? ''))).toEqual([
      { event: 'APPROVE', commit_id: 'ccc3333' },
      { event: 'COMMENT', body: '@hm' }
    ])
    expect(rest[0].cwd).toBe('/repo')
    expect(mutations(calls)).toEqual([])
  })

  it("the viewer's pending review is submitted (its drafts go with it)", async () => {
    const calls = ghWith([
      // Never someone else's (GitHub hides them anyway).
      { id: 'PRR_other', viewerDidAuthor: false, comments: { totalCount: 4 } },
      mine('PRR_me', 2)
    ])
    await submitPrReview({ repoPath: '/repo', prNumber: 42, event: 'REQUEST_CHANGES', body: '' })
    expect(restCalls(calls)).toEqual([])
    const [submit] = mutations(calls)
    expect(queryOf(submit.args)).toContain('submitPullRequestReview(')
    expect(fieldOf(submit.args, 'reviewId')).toBe('PRR_me')
    expect(fieldOf(submit.args, 'event')).toBe('REQUEST_CHANGES')
    expect(fieldOf(submit.args, 'body')).toBe('')
  })

  it('comment / request-changes need a body unless drafts go with it; bad input refused before gh', async () => {
    let calls = ghWith([])
    await expect(
      submitPrReview({ repoPath: '/repo', prNumber: 42, event: 'COMMENT', body: '  ' })
    ).rejects.toThrow(/body/)
    expect(restCalls(calls)).toEqual([])
    calls = ghWith([mine('PRR_me', 0)])
    await expect(
      submitPrReview({ repoPath: '/repo', prNumber: 42, event: 'REQUEST_CHANGES', body: '' })
    ).rejects.toThrow(/body/)
    expect(mutations(calls)).toEqual([])
    calls = ghWith([])
    await expect(
      submitPrReview({ repoPath: '/repo', prNumber: 42, event: 'BOGUS' as never, body: 'x' })
    ).rejects.toThrow(/event/)
    await expect(
      submitPrReview({
        repoPath: '/repo',
        prNumber: 42,
        event: 'APPROVE',
        body: '',
        commitId: '../x'
      })
    ).rejects.toThrow(/commit/)
    expect(calls).toEqual([])
  })

  it('submit: gh failure throws with its stderr', async () => {
    ghWith([], () => ({ status: 1, stdout: '', stderr: 'Can not approve your own pull request' }))
    await expect(
      submitPrReview({ repoPath: '/repo', prNumber: 42, event: 'APPROVE', body: '' })
    ).rejects.toThrow('gh api pulls reviews failed: Can not approve your own pull request')
  })

  it('first draft starts a pending review: REST POST reviews, no event, one comment', async () => {
    const calls = ghWith([])
    await addPrDraftComment(draft)
    const [rest] = restCalls(calls)
    expect(rest.args).toEqual(['api', '--method', 'POST', REVIEWS, '--input', '-'])
    expect(JSON.parse(rest.stdin ?? '')).toEqual({
      commit_id: 'ccc3333',
      comments: [{ path: 'src/a.ts', line: 12, side: 'RIGHT', body: 'nit' }]
    })
  })

  it('later drafts join the pending review (addPullRequestReviewThread)', async () => {
    const calls = ghWith([mine('PRR_me', 1)], () =>
      ok({ addPullRequestReviewThread: { thread: { id: 'T2' } } })
    )
    await addPrDraftComment({ ...draft, side: 'LEFT', body: '@x' })
    expect(restCalls(calls)).toEqual([])
    const [add] = mutations(calls)
    expect(queryOf(add.args)).toContain('addPullRequestReviewThread(')
    expect(fieldOf(add.args, 'reviewId')).toBe('PRR_me')
    expect(fieldOf(add.args, 'path')).toBe('src/a.ts')
    expect(fieldOf(add.args, 'line')).toBe('12')
    expect(add.args[add.args.indexOf('line=12') - 1]).toBe('-F')
    expect(fieldOf(add.args, 'side')).toBe('LEFT')
    expect(fieldOf(add.args, 'body')).toBe('@x')
  })

  it('a draft on a line outside the diff fails loudly (GitHub answers thread: null)', async () => {
    ghWith([mine('PRR_me', 1)], () => ok({ addPullRequestReviewThread: { thread: null } }))
    await expect(addPrDraftComment(draft)).rejects.toThrow(/not part of the diff/)
  })

  it('a draft refuses a bad side, line, body or commit before gh', async () => {
    const calls = ghWith([])
    await expect(addPrDraftComment({ ...draft, line: 0 })).rejects.toThrow(/line/)
    await expect(addPrDraftComment({ ...draft, side: 'UP' as never })).rejects.toThrow(/side/)
    await expect(addPrDraftComment({ ...draft, body: ' ' })).rejects.toThrow(/body/)
    await expect(addPrDraftComment({ ...draft, commitId: '-x' })).rejects.toThrow(/commit/)
    expect(calls).toEqual([])
  })

  it('discard deletes the pending review; none = nothing to do', async () => {
    let calls = ghWith([mine('PRR_me', 3)])
    await discardPrPendingReview('/repo', 42)
    const [del] = mutations(calls)
    expect(queryOf(del.args)).toContain('deletePullRequestReview(')
    expect(fieldOf(del.args, 'reviewId')).toBe('PRR_me')
    calls = ghWith([])
    await discardPrPendingReview('/repo', 42)
    expect(mutations(calls)).toEqual([])
  })

  it('deletePrReviewComment: one draft (or own comment) by node id', async () => {
    const calls = fakeGh(() => ok({}))
    await deletePrReviewComment('/repo', 'PRRC_1')
    expect(queryOf(calls[0].args)).toContain('deletePullRequestReviewComment(')
    expect(fieldOf(calls[0].args, 'id')).toBe('PRRC_1')
  })
})
