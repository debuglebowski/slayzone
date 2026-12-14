/**
 * A scripted `gh` for PR-panel specs: put `binDir` first on the computer's PATH
 * (`SLAYZONE_COMPUTER_BIN_OVERRIDE_DIR`) and every gh call the panel makes is
 * answered from one PR held in `state.json` — reads from it, mutations write to
 * it (so a resolved thread reads back resolved) and append to `calls.log`.
 *
 * The PR: acme/widgets#192, two commits, three files (source, test, lockfile),
 * one unresolved review thread on src/widget.ts:3, three checks, one approval
 * still requested from philip.
 *
 * Reviews: `POST pulls/N/reviews` (JSON on stdin) records the viewer's latest review on
 * its `commit_id`, or — without an event — starts their pending review; drafts are
 * PENDING thread comments until `submitPullRequestReview` sends them (or
 * `deletePullRequestReview` drops them).
 *
 * The review inbox's account-level search (`query ReviewPrs`, three aliased searches)
 * answers `reviewSearch` (set with `setReviewSearch`; empty by default), whatever the
 * search strings — they are logged in `calls.log` for a spec to read.
 */
import fs from 'node:fs'
import path from 'node:path'

export interface FakeGh {
  binDir: string
  /** Every gh invocation's argv, one JSON array per line. */
  calls: () => string[][]
  /** The current PR node (what `getPrDetail` reads). */
  pr: () => Record<string, unknown>
  /** The answer to the review inbox's `query ReviewPrs` (a `gh api graphql` JSON body). */
  setReviewSearch: (answer: unknown) => void
  /** Change the scripted state in place (the PR's draft flag, review decision, reviews, viewer …). */
  update: (change: (state: { viewer: string; pr: Record<string, unknown> }) => void) => void
}

/** The PR's two commits: the first, then the head. */
export const FAKE_PR_COMMITS = {
  first: 'c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1',
  head: 'c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2'
} as const

export const FAKE_PR_URL = 'https://github.com/acme/widgets/pull/192'

const BASE = 'b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0'
const C1 = 'c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1'
const C2 = 'c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2'

const WIDGET_DIFF = `diff --git a/src/widget.ts b/src/widget.ts
index 1111111..2222222 100644
--- a/src/widget.ts
+++ b/src/widget.ts
@@ -1,4 +1,5 @@
 export function widget(name: string) {
-  return name
+  const trimmed = name.trim()
+  return trimmed.toUpperCase()
 }
 export const VERSION = 1
`
const TEST_DIFF = `diff --git a/src/widget.test.ts b/src/widget.test.ts
new file mode 100644
index 0000000..3333333
--- /dev/null
+++ b/src/widget.test.ts
@@ -0,0 +1,3 @@
+import { widget } from './widget'
+test('upper', () => expect(widget(' a ')).toBe('A'))
+test('trim', () => expect(widget(' b')).toBe('B'))
`
const LOCK_DIFF = `diff --git a/pnpm-lock.yaml b/pnpm-lock.yaml
index 4444444..5555555 100644
--- a/pnpm-lock.yaml
+++ b/pnpm-lock.yaml
@@ -1,2 +1,3 @@
 lockfileVersion: '9.0'
+# widget
 settings: {}
`

const at = (h: number) => new Date(Date.UTC(2026, 11, 1, h)).toISOString()

function initialState() {
  return {
    viewer: 'kalle',
    diffs: {
      all: WIDGET_DIFF + TEST_DIFF + LOCK_DIFF,
      [C1]: WIDGET_DIFF,
      [C2]: TEST_DIFF + LOCK_DIFF
    },
    timeline: {
      comments: [
        {
          id: 'IC_1',
          author: { login: 'philip' },
          body: 'Looks close. One question inline.',
          createdAt: at(5)
        }
      ],
      reviews: [],
      commits: [
        {
          oid: C1,
          messageHeadline: 'feat: trim widget names',
          committedDate: at(1),
          authors: [{ login: 'kalle' }]
        },
        {
          oid: C2,
          messageHeadline: 'test: widget cases',
          committedDate: at(2),
          authors: [{ login: 'kalle' }]
        }
      ]
    },
    pr: {
      id: 'PR_kwDOfake192',
      number: 192,
      title: 'feat: shout widget names',
      body: 'Upper-cases widget names.\n\n## Why\nThey were hard to read.',
      url: FAKE_PR_URL,
      state: 'OPEN',
      headRefName: 'feat/shout',
      headRefOid: C2,
      baseRefName: 'main',
      isCrossRepository: false,
      isDraft: false,
      author: { login: 'kalle' },
      createdAt: at(0),
      reviewDecision: 'REVIEW_REQUIRED',
      additions: 6,
      deletions: 1,
      changedFiles: 3,
      mergeable: 'MERGEABLE',
      mergeStateStatus: 'BLOCKED',
      autoMergeRequest: null,
      labels: { nodes: [{ name: 'enhancement' }] },
      reviewRequests: {
        nodes: [{ requestedReviewer: { __typename: 'User', login: 'philip' } }]
      },
      latestReviews: { nodes: [{ author: { login: 'maria' }, state: 'APPROVED' }] },
      /** The viewer's pending review (its drafts live as PENDING thread comments). */
      pendingReview: { nodes: [] },
      headCommit: {
        nodes: [
          {
            commit: {
              statusCheckRollup: {
                state: 'FAILURE',
                contexts: {
                  pageInfo: { hasNextPage: false, endCursor: null },
                  nodes: [
                    {
                      __typename: 'CheckRun',
                      name: 'typecheck',
                      status: 'COMPLETED',
                      conclusion: 'SUCCESS',
                      startedAt: at(3),
                      completedAt: new Date(Date.parse(at(3)) + 72_000).toISOString(),
                      detailsUrl: 'https://github.com/acme/widgets/actions/runs/1',
                      checkSuite: { workflowRun: { workflow: { name: 'CI' } } }
                    },
                    {
                      __typename: 'CheckRun',
                      name: 'unit',
                      status: 'COMPLETED',
                      conclusion: 'FAILURE',
                      startedAt: at(3),
                      completedAt: new Date(Date.parse(at(3)) + 243_000).toISOString(),
                      detailsUrl: 'https://github.com/acme/widgets/actions/runs/2',
                      checkSuite: { workflowRun: { workflow: { name: 'CI' } } }
                    },
                    {
                      __typename: 'StatusContext',
                      context: 'lint',
                      state: 'SUCCESS',
                      targetUrl: null,
                      createdAt: at(3)
                    }
                  ]
                }
              }
            }
          }
        ]
      },
      commits: {
        pageInfo: { hasNextPage: false, endCursor: null },
        nodes: [
          {
            commit: {
              oid: C1,
              abbreviatedOid: C1.slice(0, 7),
              messageHeadline: 'feat: trim widget names',
              messageBody: '',
              committedDate: at(1),
              additions: 2,
              deletions: 1,
              parents: { nodes: [{ oid: BASE }] },
              author: { name: 'Kalle', user: { login: 'kalle' } }
            }
          },
          {
            commit: {
              oid: C2,
              abbreviatedOid: C2.slice(0, 7),
              messageHeadline: 'test: widget cases',
              messageBody: '',
              committedDate: at(2),
              additions: 4,
              deletions: 0,
              parents: { nodes: [{ oid: C1 }] },
              author: { name: 'Kalle', user: { login: 'kalle' } }
            }
          }
        ]
      },
      reviewThreads: {
        pageInfo: { hasNextPage: false, endCursor: null },
        nodes: [
          {
            id: 'PRRT_1',
            isResolved: false,
            isOutdated: false,
            path: 'src/widget.ts',
            line: 3,
            originalLine: 3,
            startLine: null,
            diffSide: 'RIGHT',
            comments: {
              nodes: [
                {
                  id: 'PRRC_1',
                  databaseId: 1,
                  author: { login: 'philip' },
                  body: 'Should this trim at all?',
                  createdAt: at(4)
                }
              ]
            }
          }
        ]
      },
      files: {
        pageInfo: { hasNextPage: false, endCursor: null },
        nodes: [
          { path: 'pnpm-lock.yaml', additions: 1, deletions: 0, viewerViewedState: 'UNVIEWED' },
          { path: 'src/widget.test.ts', additions: 3, deletions: 0, viewerViewedState: 'UNVIEWED' },
          { path: 'src/widget.ts', additions: 2, deletions: 1, viewerViewedState: 'UNVIEWED' }
        ]
      }
    }
  }
}

// The logic, as `gh.cjs`: CommonJS even under the repo's `"type": "module"`.
const SCRIPT = String.raw`const fs = require('fs')
const path = require('path')
const dir = __dirname
const statePath = path.join(dir, 'state.json')
const argv = process.argv.slice(2)
fs.appendFileSync(path.join(dir, 'calls.log'), JSON.stringify(argv) + '\n')
const st = JSON.parse(fs.readFileSync(statePath, 'utf8'))
const save = () => fs.writeFileSync(statePath, JSON.stringify(st))
const out = (v) => { process.stdout.write(typeof v === 'string' ? v : JSON.stringify(v)); process.exit(0) }
const fail = (m) => { process.stderr.write(m + '\n'); process.exit(1) }
const vars = {}
for (let i = 0; i < argv.length; i++) {
  if ((argv[i] === '-f' || argv[i] === '-F') && argv[i + 1]) {
    const s = argv[i + 1]; const k = s.slice(0, s.indexOf('=')); vars[k] = s.slice(s.indexOf('=') + 1)
  }
}
const pr = st.pr
const summary = () => ({
  number: pr.number, title: pr.title, body: pr.body, url: pr.url, state: pr.state,
  mergedAt: pr.mergedAt ?? null,
  headRefName: pr.headRefName, baseRefName: pr.baseRefName, isCrossRepository: false,
  isDraft: pr.isDraft, mergeable: pr.mergeable, author: pr.author, createdAt: pr.createdAt, reviewDecision: pr.reviewDecision,
  statusCheckRollup: pr.headCommit.nodes[0].commit.statusCheckRollup.contexts.nodes.map((c) => ({
    state: c.conclusion || c.state
  }))
})
// Reviews: one latest review per user, on the commit it was made on; a pending review
// holds the viewer's drafts (PENDING thread comments) until it is submitted.
const now = () => new Date().toISOString()
const uid = () => Date.now() + '' + Math.floor(Math.random() * 1e6)
const REVIEW_STATE = { APPROVE: 'APPROVED', REQUEST_CHANGES: 'CHANGES_REQUESTED', COMMENT: 'COMMENTED' }
const pending = () => pr.pendingReview.nodes.find((r) => r.author.login === st.viewer) || null
const recordReview = (event, oid) => {
  pr.latestReviews.nodes = pr.latestReviews.nodes.filter((r) => r.author.login !== st.viewer)
  pr.latestReviews.nodes.push({ author: { login: st.viewer }, state: REVIEW_STATE[event], commit: { oid }, submittedAt: now() })
}
const addDraft = (c) => {
  pr.reviewThreads.nodes.push({
    id: 'PRRT_' + uid(), isResolved: false, isOutdated: false, path: c.path, line: c.line,
    originalLine: c.line, startLine: null, diffSide: c.side,
    comments: { nodes: [{ id: 'PRRC_' + uid(), databaseId: Date.now(), author: { login: st.viewer }, body: c.body, createdAt: now(), state: 'PENDING' }] }
  })
  pending().comments.totalCount += 1
}
const endPending = (keep) => {
  for (const t of pr.reviewThreads.nodes) {
    t.comments.nodes = keep
      ? t.comments.nodes.map((c) => (c.state === 'PENDING' ? { ...c, state: 'SUBMITTED' } : c))
      : t.comments.nodes.filter((c) => c.state !== 'PENDING')
  }
  pr.reviewThreads.nodes = pr.reviewThreads.nodes.filter((t) => t.comments.nodes.length > 0)
  pr.pendingReview.nodes = pr.pendingReview.nodes.filter((r) => r.author.login !== st.viewer)
}
const [a, b] = argv
if (a === '--version') out('gh version 2.80.0 (fake)\n')
// REST with a JSON body on stdin: POST pulls/N/reviews (no event = a pending review).
if (a === 'api' && argv.includes('--input')) {
  const route = argv.find((x) => x.startsWith('repos/')) || ''
  const body = JSON.parse(fs.readFileSync(0, 'utf8') || '{}')
  if (/\/pulls\/\d+\/reviews$/.test(route)) {
    if (!body.event) {
      if (pending()) fail('gh: User can only have one pending review per pull request (HTTP 422)')
      pr.pendingReview.nodes.push({ id: 'PRR_' + uid(), author: { login: st.viewer }, commit: { oid: body.commit_id || pr.headRefOid }, comments: { totalCount: 0 } })
      for (const c of body.comments || []) addDraft(c)
    } else {
      if (pending()) fail('gh: Unprocessable Entity (HTTP 422): pending review exists')
      recordReview(body.event, body.commit_id || pr.headRefOid)
    }
    save(); out({ id: 1 })
  }
  fail('fake gh: unhandled --input ' + route)
}
if (a === 'repo' && b === 'view') out({ owner: { login: 'acme' }, name: 'widgets' })
if (a === 'pr' && b === 'list') out([summary()])
if (a === 'pr' && b === 'view') {
  const fields = argv[argv.indexOf('--json') + 1] || ''
  if (fields.includes('comments')) out(st.timeline)
  out(summary())
}
if (a === 'pr' && b === 'diff') out(st.diffs.all)
if (a === 'pr' && b === 'close') { pr.state = 'CLOSED'; save(); out('') }
if (a === 'pr' && (b === 'review' || b === 'comment' || b === 'update-branch' || b === 'edit' || b === 'merge')) {
  if (b === 'merge' && argv.includes('--disable-auto')) pr.autoMergeRequest = null
  else if (b === 'merge' && argv.includes('--auto')) pr.autoMergeRequest = { mergeMethod: 'SQUASH', enabledBy: { login: st.viewer } }
  else if (b === 'merge') { pr.state = 'MERGED'; pr.mergedAt = new Date().toISOString() }
  if (b === 'edit' && argv.includes('--add-reviewer')) {
    for (const who of argv[argv.indexOf('--add-reviewer') + 1].split(',')) {
      const [org, slug] = who.split('/')
      pr.reviewRequests.nodes.push({
        requestedReviewer: slug
          ? { __typename: 'Team', name: slug, slug, combinedSlug: who }
          : { __typename: 'User', login: org }
      })
    }
  }
  if (b === 'comment') st.timeline.comments.push({ id: 'IC_' + Date.now(), author: { login: st.viewer }, body: argv[argv.indexOf('--body') + 1], createdAt: new Date().toISOString() })
  save(); out('')
}
if (a === 'api' && b === 'user') out(st.viewer + '\n')
if (a === 'api' && b === 'graphql') {
  const q = vars.query || ''
  const thread = () => pr.reviewThreads.nodes.find((t) => t.id === vars.threadId)
  if (q.includes('query PendingReview')) {
    out({ data: { repository: { pullRequest: { id: pr.id, reviews: { nodes: pr.pendingReview.nodes.map((r) => ({
      id: r.id, viewerDidAuthor: r.author.login === st.viewer, comments: r.comments
    })) } } } } })
  }
  if (q.includes('submitPullRequestReview(')) {
    const review = pending()
    endPending(true)
    recordReview(vars.event, review.commit.oid)
    save(); out({ data: { submitPullRequestReview: { pullRequestReview: { id: review.id, state: REVIEW_STATE[vars.event] } } } })
  }
  if (q.includes('addPullRequestReviewThread(')) {
    if (!pending()) fail('gh: no pending review')
    addDraft({ path: vars.path, line: Number(vars.line), side: vars.side, body: vars.body })
    save(); out({ data: { addPullRequestReviewThread: { thread: { id: 'x' } } } })
  }
  if (q.includes('deletePullRequestReview(')) {
    endPending(false)
    save(); out({ data: { deletePullRequestReview: { pullRequestReview: { id: vars.reviewId } } } })
  }
  if (q.includes('deletePullRequestReviewComment(')) {
    for (const t of pr.reviewThreads.nodes) t.comments.nodes = t.comments.nodes.filter((c) => c.id !== vars.id)
    pr.reviewThreads.nodes = pr.reviewThreads.nodes.filter((t) => t.comments.nodes.length > 0)
    const review = pending()
    if (review) review.comments.totalCount = Math.max(0, review.comments.totalCount - 1)
    save(); out({ data: { deletePullRequestReviewComment: { clientMutationId: null } } })
  }
  if (q.includes('unresolveReviewThread')) { thread().isResolved = false; save(); out({ data: { unresolveReviewThread: { thread: { id: vars.threadId, isResolved: false } } } }) }
  if (q.includes('resolveReviewThread')) { thread().isResolved = true; save(); out({ data: { resolveReviewThread: { thread: { id: vars.threadId, isResolved: true } } } }) }
  if (q.includes('addPullRequestReviewThreadReply')) {
    thread().comments.nodes.push({ id: 'PRRC_' + Date.now(), databaseId: 2, author: { login: st.viewer }, body: vars.body, createdAt: new Date().toISOString() })
    save(); out({ data: { addPullRequestReviewThreadReply: { comment: { id: 'x' } } } })
  }
  if (q.includes('markFileAsViewed') || q.includes('unmarkFileAsViewed')) {
    const f = pr.files.nodes.find((x) => x.path === vars.path)
    f.viewerViewedState = q.includes('unmarkFileAsViewed') ? 'UNVIEWED' : 'VIEWED'
    save(); out({ data: { x: { clientMutationId: null } } })
  }
  if (q.includes('PrBehindBy')) out({ data: { repository: { pullRequest: { baseRef: { compare: { behindBy: 2 } } } } } })
  if (q.includes('query ReviewPrs')) out(st.reviewSearch || { data: { viewer: { login: st.viewer }, needs: { nodes: [] }, mine: { nodes: [] }, merged: { nodes: [] } } })
  if (q.includes('PrDetail')) out({ data: { viewer: { login: st.viewer }, repository: { pullRequest: pr } } })
  fail('fake gh: unhandled graphql ' + q.slice(0, 80))
}
if (a === 'api' && /\/compare\//.test(b)) {
  const head = b.split('...')[1]
  out(st.diffs[head] || '')
}
if (a === 'api' && /\/pulls\/\d+\/comments$/.test(b) && !argv.includes('POST')) out([])
if (a === 'api' && /\/pulls\/\d+\/reviews$/.test(b)) out([])
if (a === 'api') { save(); out('{}') }
fail('fake gh: unhandled ' + argv.join(' '))
`

export function createFakeGh(root: string): FakeGh {
  const binDir = path.join(root, 'bin')
  fs.mkdirSync(binDir, { recursive: true })
  fs.writeFileSync(path.join(binDir, 'gh.cjs'), SCRIPT)
  // The executable: a sh shim, so the script's module type comes from `.cjs`,
  // not from whichever package.json sits above the runtime dir.
  fs.writeFileSync(
    path.join(binDir, 'gh'),
    '#!/bin/sh\nexec node "$(dirname "$0")/gh.cjs" "$@"\n',
    { mode: 0o755 }
  )
  fs.writeFileSync(path.join(binDir, 'state.json'), JSON.stringify(initialState()))
  fs.writeFileSync(path.join(binDir, 'calls.log'), '')
  const statePath = path.join(binDir, 'state.json')
  return {
    binDir,
    update: (change) => {
      const st = JSON.parse(fs.readFileSync(statePath, 'utf8')) as {
        viewer: string
        pr: Record<string, unknown>
      }
      change(st)
      fs.writeFileSync(statePath, JSON.stringify(st))
    },
    setReviewSearch: (answer) => {
      const st = JSON.parse(fs.readFileSync(statePath, 'utf8')) as Record<string, unknown>
      st.reviewSearch = answer
      fs.writeFileSync(statePath, JSON.stringify(st))
    },
    calls: () =>
      fs
        .readFileSync(path.join(binDir, 'calls.log'), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as string[]),
    pr: () =>
      (
        JSON.parse(fs.readFileSync(path.join(binDir, 'state.json'), 'utf8')) as {
          pr: Record<string, unknown>
        }
      ).pr
  }
}
