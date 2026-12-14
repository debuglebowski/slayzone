import { beforeEach, describe, expect, test } from 'vitest'
import {
  GH_NOT_SIGNED_IN,
  GhNotSignedInError,
  clearGhHealth,
  ghSignedOutBlock,
  isGhSignedOut,
  isGhSignedOutAnswer,
  noteGhAnswer,
  runGhChecked
} from './gh-health'

const MIN = 60_000

describe('isGhSignedOutAnswer', () => {
  test.each([
    'To get started with GitHub CLI, please run:  gh auth login\nAlternatively, populate the GH_TOKEN environment variable with a GitHub API authentication token.',
    'You are not logged into any GitHub hosts. To log in, run: gh auth login',
    'HTTP 401: Bad credentials (https://api.github.com/graphql)',
    'gh: Requires authentication (HTTP 401)',
    'error validating token: HTTP 401: Bad credentials'
  ])('signed out: %s', (stderr) => {
    expect(isGhSignedOutAnswer(stderr)).toBe(true)
  })

  test.each([
    'no pull requests found for branch "x"',
    'error connecting to api.github.com',
    'HTTP 502: Bad Gateway',
    ''
  ])('not signed out: %s', (stderr) => {
    expect(isGhSignedOutAnswer(stderr)).toBe(false)
  })
})

describe('signed-out memory per computer', () => {
  beforeEach(() => clearGhHealth())
  const signedOut = { status: 4, stderr: 'please run: gh auth login' }

  test('a signed-out answer blocks background reads on that computer only', () => {
    noteGhAnswer('c1', signedOut, 0)
    expect(ghSignedOutBlock('c1', 1_000)).toBe(true)
    expect(ghSignedOutBlock('c2', 1_000)).toBe(false)
    expect([isGhSignedOut('c1'), isGhSignedOut('c2')]).toEqual([true, false])
  })

  test('a re-check comes due: one read goes through; signed out again, the wait doubles to 1 h', () => {
    noteGhAnswer('c1', signedOut, 0)
    expect(ghSignedOutBlock('c1', 5 * MIN - 1)).toBe(true)
    expect(ghSignedOutBlock('c1', 5 * MIN), 'due: let one through').toBe(false)
    expect(ghSignedOutBlock('c1', 5 * MIN + 1), 'the one in flight holds the slot').toBe(true)
    noteGhAnswer('c1', signedOut, 5 * MIN)
    expect(ghSignedOutBlock('c1', 15 * MIN - 1)).toBe(true)
    expect(ghSignedOutBlock('c1', 15 * MIN)).toBe(false)
    let at = 15 * MIN
    for (let i = 0; i < 6; i++) {
      noteGhAnswer('c1', signedOut, at)
      at += 60 * MIN
    }
    noteGhAnswer('c1', signedOut, at)
    expect(ghSignedOutBlock('c1', at + 60 * MIN - 1), 'capped at 1 h').toBe(true)
    expect(ghSignedOutBlock('c1', at + 60 * MIN)).toBe(false)
  })

  test('any gh call that works on that computer clears it (an explicit action, a re-check)', () => {
    noteGhAnswer('c1', signedOut, 0)
    noteGhAnswer('c1', { status: 0, stderr: '' }, 1_000)
    expect(ghSignedOutBlock('c1', 1_001)).toBe(false)
  })

  test('another failure (network, no PR) leaves the memory as it is', () => {
    noteGhAnswer('c1', { status: 1, stderr: 'error connecting to api.github.com' }, 0)
    expect(ghSignedOutBlock('c1', 1)).toBe(false)
    noteGhAnswer('c1', signedOut, 0)
    noteGhAnswer('c1', { status: 1, stderr: 'no pull requests found' }, 1)
    expect(ghSignedOutBlock('c1', 2)).toBe(true)
  })

  test('the computer reconnects: forgotten', () => {
    noteGhAnswer('c1', signedOut, 0)
    clearGhHealth('c1')
    expect(ghSignedOutBlock('c1', 1)).toBe(false)
  })

  test('the refusal names the computer and carries its code', () => {
    const err = new GhNotSignedInError('golden-comet')
    expect(err.code).toBe(GH_NOT_SIGNED_IN)
    expect(err.message).toMatch(/golden-comet/)
    expect(err.message).toMatch(/gh auth login/)
  })
})

describe('runGhChecked: the executors route every gh call through it', () => {
  beforeEach(() => clearGhHealth())
  const computer = { id: 'c1', name: async () => 'golden-comet' }
  const signedOut = { status: 4, stdout: '', stderr: 'please run: gh auth login' }
  const ok = { status: 0, stdout: '{}', stderr: '' }

  test('a background read answered signed out: the typed refusal, and remembered', async () => {
    await expect(runGhChecked(computer, true, async () => signedOut)).rejects.toBeInstanceOf(
      GhNotSignedInError
    )
    let ran = 0
    const run = async () => {
      ran++
      return ok
    }
    await expect(runGhChecked(computer, true, run)).rejects.toThrow(/golden-comet/)
    expect(ran, 'gh not started while known signed out').toBe(0)
  })

  test('an explicit action always runs gh, gets its own answer, and clears the mark', async () => {
    noteGhAnswer('c1', signedOut)
    expect(await runGhChecked(computer, false, async () => signedOut)).toEqual(signedOut)
    expect(await runGhChecked(computer, false, async () => ok)).toEqual(ok)
    expect(await runGhChecked(computer, true, async () => ok)).toEqual(ok)
  })
})
