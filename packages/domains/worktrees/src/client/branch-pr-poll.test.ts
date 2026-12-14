import { describe, expect, it } from 'vitest'
import { BRANCH_PR_BACKOFF_CAP_MS, BRANCH_PR_POLL_MS, branchPrPollMs } from './branch-pr-poll'

// A query as react-query hands it to `refetchInterval`: its state only. Each fetch
// resets `fetchFailureCount`, so failures in a row come from `errorUpdateCount`.
type State = {
  dataUpdatedAt: number
  errorUpdatedAt: number
  errorUpdateCount: number
  error: unknown
}
function fakeQuery() {
  const query: { state: State } = {
    state: { dataUpdatedAt: 0, errorUpdatedAt: 0, errorUpdateCount: 0, error: null }
  }
  let t = 1
  return {
    query,
    ok() {
      query.state = { ...query.state, dataUpdatedAt: ++t, error: null }
      return branchPrPollMs(query)
    },
    fail(error: unknown = new Error('network')) {
      query.state = {
        ...query.state,
        errorUpdatedAt: ++t,
        errorUpdateCount: query.state.errorUpdateCount + 1,
        error
      }
      return branchPrPollMs(query)
    }
  }
}
const signedOut = { data: { appCode: 'GH_NOT_SIGNED_IN' } }

describe('branchPrPollMs', () => {
  it('polls at the base rate before any read and while reads work', () => {
    const q = fakeQuery()
    expect(branchPrPollMs(q.query)).toBe(BRANCH_PR_POLL_MS)
    expect(q.ok()).toBe(BRANCH_PR_POLL_MS)
  })

  it('doubles the wait for each failure in a row', () => {
    const q = fakeQuery()
    q.ok()
    expect(q.fail()).toBe(BRANCH_PR_POLL_MS * 2)
    expect(q.fail()).toBe(BRANCH_PR_POLL_MS * 4)
    expect(q.fail()).toBe(BRANCH_PR_POLL_MS * 8)
  })

  it('counts from the first failure it sees, also with no read that worked yet', () => {
    const q = fakeQuery()
    expect(q.fail()).toBe(BRANCH_PR_POLL_MS * 2)
    expect(q.fail()).toBe(BRANCH_PR_POLL_MS * 4)
  })

  it('never waits longer than the cap', () => {
    const q = fakeQuery()
    for (let i = 0; i < 9; i++) q.fail()
    expect(q.fail()).toBe(BRANCH_PR_BACKOFF_CAP_MS)
    for (let i = 0; i < 100; i++) q.fail()
    expect(q.fail()).toBe(BRANCH_PR_BACKOFF_CAP_MS)
  })

  it('a read that works resets the count', () => {
    const q = fakeQuery()
    q.fail()
    q.fail()
    q.fail()
    expect(q.ok()).toBe(BRANCH_PR_POLL_MS)
    expect(q.fail()).toBe(BRANCH_PR_POLL_MS * 2)
  })

  it('stops the timer while gh is not signed in on the computer', () => {
    const q = fakeQuery()
    q.ok()
    expect(q.fail(signedOut)).toBe(false)
    expect(q.fail(signedOut)).toBe(false)
  })

  it('a later network failure backs off again; a read that works polls again', () => {
    const q = fakeQuery()
    q.fail(signedOut)
    expect(q.fail()).toBe(BRANCH_PR_POLL_MS * 4)
    expect(q.ok()).toBe(BRANCH_PR_POLL_MS)
  })
})
