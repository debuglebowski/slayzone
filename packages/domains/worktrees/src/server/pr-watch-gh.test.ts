import { describe, expect, it } from 'vitest'
import { parsePrWatchDetail, prWatchArgs } from './pr-watch-gh'

const answer = (pr: unknown, viewer: unknown = { login: 'me' }) =>
  JSON.stringify({ data: { viewer, repository: { pullRequest: pr } } })

const PR = {
  number: 7,
  url: 'https://github.com/acme/app/pull/7',
  state: 'OPEN',
  baseRefName: 'main',
  headRefOid: 'abc1234def',
  mergeable: 'CONFLICTING',
  commits: {
    nodes: [
      {
        commit: {
          statusCheckRollup: {
            contexts: {
              nodes: [
                {
                  __typename: 'CheckRun',
                  databaseId: 11,
                  name: 'build',
                  status: 'COMPLETED',
                  conclusion: 'FAILURE',
                  detailsUrl: 'https://github.com/acme/app/actions/runs/99/job/11',
                  isRequired: true,
                  checkSuite: { workflowRun: { databaseId: 99 } }
                },
                {
                  __typename: 'CheckRun',
                  databaseId: 12,
                  name: 'lint',
                  status: 'IN_PROGRESS',
                  conclusion: null,
                  detailsUrl: null,
                  isRequired: false,
                  checkSuite: null
                },
                {
                  __typename: 'CheckRun',
                  databaseId: 13,
                  name: 'docs',
                  status: 'COMPLETED',
                  conclusion: 'SKIPPED',
                  isRequired: false
                },
                {
                  __typename: 'StatusContext',
                  context: 'ci/legacy',
                  state: 'SUCCESS',
                  targetUrl: 'https://ci.example/1',
                  createdAt: '2026-12-07T10:00:00Z',
                  isRequired: true
                }
              ]
            }
          }
        }
      }
    ]
  },
  reviews: {
    nodes: [
      {
        id: 'R1',
        author: { login: 'alice' },
        state: 'CHANGES_REQUESTED',
        body: 'nope',
        url: 'https://github.com/acme/app/pull/7#pullrequestreview-1'
      },
      {
        id: 'R2',
        author: { login: 'alice' },
        state: 'PENDING',
        body: '',
        url: null
      }
    ]
  },
  comments: { nodes: [{ id: 'C1', author: null, body: 'hi', url: 'u' }] }
}

describe('prWatchArgs', () => {
  it('asks GitHub (graphql) for the PR named by its url', () => {
    const args = prWatchArgs('https://github.com/Acme/App/pull/7')
    expect(args?.slice(0, 2)).toEqual(['api', 'graphql'])
    expect(args).toContain('owner=Acme')
    expect(args).toContain('name=App')
    expect(args).toContain('number=7')
    expect(args).not.toContain('--hostname')
  })

  it('names the host of a GitHub Enterprise PR', () => {
    const args = prWatchArgs('https://ghe.corp.example/acme/app/pull/3')
    expect(args).toEqual(expect.arrayContaining(['--hostname', 'ghe.corp.example']))
  })

  it('refuses what is not a PR url', () => {
    expect(prWatchArgs('https://github.com/acme/app/issues/3')).toBeNull()
  })
})

describe('parsePrWatchDetail', () => {
  it('reads state, checks (bucketed, required), reviews and comments', () => {
    const d = parsePrWatchDetail(answer(PR))
    expect(d).toMatchObject({
      url: 'https://github.com/acme/app/pull/7',
      number: 7,
      repo: 'acme/app',
      state: 'OPEN',
      baseRefName: 'main',
      headRefOid: 'abc1234def',
      mergeable: 'CONFLICTING',
      viewer: 'me'
    })
    expect(d?.checks).toEqual([
      {
        key: 'build#11',
        name: 'build',
        bucket: 'fail',
        required: true,
        link: 'https://github.com/acme/app/actions/runs/99/job/11',
        runId: 99
      },
      {
        key: 'lint#12',
        name: 'lint',
        bucket: 'pending',
        required: false,
        link: null,
        runId: null
      },
      {
        key: 'docs#13',
        name: 'docs',
        bucket: 'skip',
        required: false,
        link: null,
        runId: null
      },
      {
        key: 'ci/legacy@2026-12-07T10:00:00Z',
        name: 'ci/legacy',
        bucket: 'pass',
        required: true,
        link: 'https://ci.example/1',
        runId: null
      }
    ])
    // A pending (unsubmitted) review is not feedback yet.
    expect(d?.feedback).toEqual([
      {
        id: 'R1',
        kind: 'review',
        author: 'alice',
        state: 'CHANGES_REQUESTED',
        body: 'nope',
        url: 'https://github.com/acme/app/pull/7#pullrequestreview-1'
      },
      {
        id: 'C1',
        kind: 'comment',
        author: null,
        state: null,
        body: 'hi',
        url: 'u'
      }
    ])
  })

  it('treats a PR with no checks yet as no checks', () => {
    const d = parsePrWatchDetail(answer({ ...PR, commits: { nodes: [{ commit: {} }] } }))
    expect(d?.checks).toEqual([])
  })

  it('is null for an unreadable answer or a missing PR', () => {
    expect(parsePrWatchDetail('not json')).toBeNull()
    expect(parsePrWatchDetail(answer(null))).toBeNull()
    expect(parsePrWatchDetail(answer({ ...PR, state: 'WEIRD' }))).toBeNull()
  })
})
