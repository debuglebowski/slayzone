import { describe, expect, test } from 'vitest'
import { parseCompletionPr, summarizeChecks } from './completion-links'

describe('summarizeChecks', () => {
  test('check runs by status then conclusion; commit statuses by state', () => {
    expect(
      summarizeChecks([
        { __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'SUCCESS' },
        { __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'SKIPPED' },
        { __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'FAILURE' },
        { __typename: 'CheckRun', status: 'IN_PROGRESS', conclusion: '' },
        { __typename: 'StatusContext', state: 'SUCCESS' },
        { __typename: 'StatusContext', state: 'PENDING' },
        { __typename: 'StatusContext', state: 'ERROR' }
      ])
    ).toEqual({ passed: 3, failed: 2, pending: 2, total: 7 })
  })

  test('no checks', () => {
    expect(summarizeChecks(undefined)).toEqual({ passed: 0, failed: 0, pending: 0, total: 0 })
  })
})

describe('parseCompletionPr', () => {
  test('reads gh pr view --json', () => {
    const pr = parseCompletionPr(
      JSON.stringify({
        url: 'https://github.com/o/r/pull/3',
        number: 3,
        title: 'Fix',
        state: 'OPEN',
        isDraft: true,
        mergeable: 'CONFLICTING',
        statusCheckRollup: []
      }),
      'linked'
    )
    expect(pr).toEqual({
      url: 'https://github.com/o/r/pull/3',
      number: 3,
      title: 'Fix',
      state: 'OPEN',
      isDraft: true,
      mergeable: 'CONFLICTING',
      checks: { passed: 0, failed: 0, pending: 0, total: 0 },
      source: 'linked'
    })
  })

  test('garbage is no PR', () => {
    expect(parseCompletionPr('nope', 'branch')).toBeNull()
    expect(parseCompletionPr('{"url":"u","number":1,"state":"WEIRD"}', 'branch')).toBeNull()
  })
})
