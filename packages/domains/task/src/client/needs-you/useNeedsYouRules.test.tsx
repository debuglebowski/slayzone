// @vitest-environment jsdom
// The Needs you rules are one stored value every change rewrites whole. A change made
// from the rules (`update`) uses the newest saved ones, and one made before they have
// loaded waits for them: made from the default rules, it would save them over the user's.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { createTrpcTest } from '@slayzone/transport/testing'
import type { NeedsYouRule, NeedsYouRules } from '@slayzone/task-contracts'

vi.mock('@slayzone/transport/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@slayzone/transport/client')>()),
  useFederationOrNull: () => null
}))

const { useNeedsYouRulesSetting } = await import('./useNeedsYouRules')

const STORED: NeedsYouRules = {
  op: 'and',
  items: [{ field: 'subtask', op: 'not', values: [] }]
}
const ASKS: NeedsYouRule = { field: 'asks', op: 'is', values: [] }

/** Reads held while a test keeps the value loading; `releaseReads` answers them. */
let holdReads = false
const heldReads: Array<() => void> = []
const releaseReads = (): void => {
  holdReads = false
  for (const answer of heldReads.splice(0)) answer()
}
const saved: NeedsYouRules[] = []

function setup() {
  const t = createTrpcTest({
    procedures: {
      'settings.get': () =>
        new Promise<string>((resolve) => {
          const answer = (): void => resolve(JSON.stringify(STORED))
          if (holdReads) heldReads.push(answer)
          else answer()
        }),
      'settings.set': ({ value }: { value: string }) => {
        saved.push(JSON.parse(value) as NeedsYouRules)
      }
    }
  })
  return renderHook(() => useNeedsYouRulesSetting(), { wrapper: t.wrapper })
}

afterEach(() => {
  cleanup()
  holdReads = false
  heldReads.length = 0
  saved.length = 0
})

describe('useNeedsYouRulesSetting · update', () => {
  it('loaded: two quick changes both land, each made from the newest rules', async () => {
    const { result } = setup()
    await waitFor(() => expect(result.current.loaded).toBe(true))
    act(() => {
      result.current.update((r) => ({ ...r, items: [...r.items, ASKS] }))
      result.current.update((r) => ({ ...r, op: 'or' }))
    })
    await waitFor(() => expect(saved).toHaveLength(2))
    expect(saved[1]).toEqual({ op: 'or', items: [...STORED.items, ASKS] })
    expect(result.current.rules).toEqual(saved[1])
  })

  it('a change before the stored rules load waits for them: nothing stored is lost', async () => {
    holdReads = true
    const { result } = setup()
    expect(result.current.loaded).toBe(false)
    act(() => result.current.update((r) => ({ ...r, items: [...r.items, ASKS] })))
    expect(saved).toHaveLength(0)
    act(releaseReads)
    await waitFor(() => expect(saved).toHaveLength(1))
    expect(saved[0]).toEqual({ op: 'and', items: [...STORED.items, ASKS] })
  })
})
