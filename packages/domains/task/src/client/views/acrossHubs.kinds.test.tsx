// @vitest-environment jsdom
/**
 * A hub saying its tasks changed refreshes the reads across hubs on THAT hub only, and
 * only the reads showing what changed (`TasksChangedEvent.kinds`). A hub that names
 * kinds (`task-change-kinds`) needs no 15 s poll: a slow backstop is enough.
 */
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { createTrpcTest } from '@slayzone/transport/testing'

const fed = vi.hoisted(() => ({
  value: null as null | {
    hubs: { id: string; url: string; label: string }[]
    defaultHubId: string
    resolve: (hubId: string) => { ws: { client: unknown } } | null
  }
}))
vi.mock('@slayzone/transport/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@slayzone/transport/client')>()),
  useFederationOrNull: () => fed.value
}))

const { __resetAcrossHubsForTest, acrossHubsTasksChanged, pollIntervalOf, useAcrossHubs } =
  await import('./acrossHubs')
const { useBoardReports } = await import('./useBoardReports')

afterEach(() => {
  cleanup()
  fed.value = null
  __resetAcrossHubsForTest()
})

const FEATURES = { features: ['task-reports', 'task-change-kinds'] }

function twoHubs() {
  const reads = { local: { digest: 0, controls: 0 }, remote: { digest: 0, controls: 0 } }
  const procs = (hub: 'local' | 'remote') => ({
    'hub.describe': () => FEATURES,
    'reports.digest': () => {
      reads[hub].digest += 1
      return []
    },
    'controls.list': () => {
      reads[hub].controls += 1
      return []
    }
  })
  const here = createTrpcTest({ procedures: procs('local') })
  const there = createTrpcTest({ procedures: procs('remote') })
  fed.value = {
    hubs: [
      { id: 'local', url: 'ws://local', label: 'Local' },
      { id: 'remote', url: 'wss://remote', label: 'Remote' }
    ],
    defaultHubId: 'local',
    resolve: (hubId) => (hubId === 'remote' ? { ws: { client: there.trpcClient } } : null)
  }
  return { wrapper: here.wrapper, reads }
}

it('an event refreshes the reads on the hub that sent it, and only those showing what changed', async () => {
  const { wrapper, reads } = twoHubs()
  renderHook(() => useBoardReports({ digest: true, controls: true }), { wrapper })
  await waitFor(() => expect(reads.remote).toEqual({ digest: 1, controls: 1 }))
  await waitFor(() => expect(reads.local).toEqual({ digest: 1, controls: 1 }))
  // A report on the remote hub: its digest, not its links, and nothing on the local hub.
  acrossHubsTasksChanged({ hubId: 'remote', taskIds: ['t'], kinds: ['reports'] })
  await waitFor(() => expect(reads.remote.digest).toBe(2))
  await new Promise((r) => setTimeout(r, 50))
  expect(reads.remote.controls).toBe(1)
  expect(reads.local).toEqual({ digest: 1, controls: 1 })
  // A row change touches neither (a delete is never named as a row change).
  acrossHubsTasksChanged({ hubId: 'local', taskIds: ['t'], kinds: ['row'] })
  await new Promise((r) => setTimeout(r, 50))
  expect(reads.local).toEqual({ digest: 1, controls: 1 })
  // Unknown kinds (an older hub): every read of that hub, as before — after the row
  // change's throttle window (one refresh per window per hub).
  acrossHubsTasksChanged({ hubId: 'local', taskIds: ['t'], kinds: null })
  await waitFor(() => expect(reads.local).toEqual({ digest: 2, controls: 2 }), { timeout: 3_000 })
  expect(reads.remote).toEqual({ digest: 2, controls: 1 })
}, 10_000)

it('a read that never follows task changes (refreshOn: []) is left alone', async () => {
  let reads = 0
  const { wrapper } = createTrpcTest({
    procedures: {
      'hub.describe': () => FEATURES,
      'controls.list': () => {
        reads += 1
        return []
      }
    }
  })
  renderHook(
    () =>
      useAcrossHubs({
        name: 'probe.never',
        feature: 'task-reports',
        refreshOn: [],
        read: (client) => client.controls.list.query()
      }),
    { wrapper }
  )
  await waitFor(() => expect(reads).toBe(1))
  acrossHubsTasksChanged({ hubId: 'local', taskIds: null, kinds: null })
  acrossHubsTasksChanged()
  await new Promise((r) => setTimeout(r, 50))
  expect(reads).toBe(1)
})

it('polls a hub naming change kinds only as a 2 min backstop; any other every 15 s', () => {
  expect(pollIntervalOf({ changeKinds: true }, undefined)).toBe(120_000)
  expect(pollIntervalOf({ changeKinds: false }, undefined)).toBe(15_000)
  expect(pollIntervalOf(undefined, undefined)).toBe(15_000)
  // A read with its own interval (pull requests) keeps it.
  expect(pollIntervalOf({ changeKinds: true }, 60_000)).toBe(60_000)
})
