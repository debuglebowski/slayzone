/**
 * `reviews.ghComputers` / `setGhComputer` and `list` honouring the choice.
 * Run: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/domains/worktrees/src/server/reviews-router.test.ts
 */
import { afterEach, describe, expect, test, vi } from 'vitest'
import fixture from './__fixtures__/review-prs-search.json'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import { reviewsRouter } from './reviews-router.js'
import { setGhAccountRoute, type GhAccountRoute } from './gh-cli.js'
import { clearReviewPrsCache } from './review-prs-gh.js'

const h = await createTestHarness()
const caller = reviewsRouter.createCaller({ db: h.slayDb, dataRoot: '' } as never)

const comet = { id: 'comet', name: 'golden-comet', isDefault: true, state: 'needs-update' as const }
const mac = { id: 'mac', name: 'mac', isDefault: false, state: 'ok' as const }

function route(): GhAccountRoute['exec'] {
  const exec = vi.fn(async () => ({ status: 0, stdout: JSON.stringify(fixture), stderr: '' }))
  setGhAccountRoute({ candidates: async () => [comet, mac], exec })
  return exec
}

afterEach(() => {
  setGhAccountRoute(null)
  clearReviewPrsCache()
})

describe('reviews: the computer for GitHub', () => {
  test('automatic by default: the picker shows each computer and what automatic picks', async () => {
    route()
    expect(await caller.ghComputers()).toEqual({
      computers: [comet, mac],
      chosenId: null,
      automatic: {
        id: 'mac',
        name: 'mac',
        fallbackFrom: { id: 'comet', name: 'golden-comet', state: 'needs-update' }
      }
    })
  })

  test('a choice is kept and list asks that computer; null goes back to automatic', async () => {
    const exec = route()
    await caller.setGhComputer({ computerId: 'comet' })
    expect((await caller.ghComputers()).chosenId).toBe('comet')
    const chosen = await caller.list({})
    expect(chosen.computer).toMatchObject({ id: 'comet', fallbackFrom: null })
    expect(vi.mocked(exec).mock.calls.at(-1)?.[0]).toBe('comet')

    await caller.setGhComputer({ computerId: null })
    expect((await caller.ghComputers()).chosenId).toBeNull()
    expect((await caller.list({})).computer.id).toBe('mac')
  })
})
