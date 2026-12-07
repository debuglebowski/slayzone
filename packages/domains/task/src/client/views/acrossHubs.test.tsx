// @vitest-environment jsdom
/**
 * Reads across hubs with more than one hub signed in: which hubs are asked, what a hub
 * that fails says, and a refresh that asks every hub anew.
 */
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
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

const { useAcrossHubs } = await import('./acrossHubs')

afterEach(() => {
  cleanup()
  fed.value = null
})

/** The local hub (this component's) and a remote one, each with its own procedures. */
function twoHubs(
  local: Record<string, (input: unknown) => unknown>,
  remote: Record<string, (input: unknown) => unknown>
) {
  const here = createTrpcTest({ procedures: local })
  const there = createTrpcTest({ procedures: remote })
  fed.value = {
    hubs: [
      { id: 'local', url: 'ws://local', label: 'Local' },
      { id: 'remote', url: 'wss://remote', label: 'Remote' }
    ],
    defaultHubId: 'local',
    resolve: (hubId) => (hubId === 'remote' ? { ws: { client: there.trpcClient } } : null)
  }
  return here.wrapper
}

const FEATURE = { features: ['task-reports'] }

it('hubIds: only those hubs are asked', async () => {
  let remoteReads = 0
  const wrapper = twoHubs(
    { 'hub.describe': () => FEATURE, 'controls.list': () => [{ taskId: 'a' }] },
    {
      'hub.describe': () => FEATURE,
      'controls.list': () => {
        remoteReads += 1
        return [{ taskId: 'b' }]
      }
    }
  )
  const { result } = renderHook(
    () =>
      useAcrossHubs<{ taskId: string }>({
        name: 'probe.subset',
        feature: 'task-reports',
        hubIds: ['local'],
        read: (client) => client.controls.list.query() as Promise<{ taskId: string }[]>
      }),
    { wrapper }
  )
  await waitFor(() => expect(result.current.data).toEqual([{ taskId: 'a', hubId: 'local' }]))
  expect(result.current.byHub.map((h) => h.hubId)).toEqual(['local'])
  expect(remoteReads).toBe(0)
})

it("a hub whose read fails says why; the other hub's rows still show", async () => {
  const wrapper = twoHubs(
    { 'hub.describe': () => FEATURE, 'controls.list': () => [{ taskId: 'a' }] },
    {
      'hub.describe': () => FEATURE,
      'controls.list': () => {
        throw new Error('Connect a computer')
      }
    }
  )
  const { result } = renderHook(
    () =>
      useAcrossHubs<{ taskId: string }>({
        name: 'probe.errors',
        feature: 'task-reports',
        retry: 0,
        read: (client) => client.controls.list.query() as Promise<{ taskId: string }[]>
      }),
    { wrapper }
  )
  await waitFor(() =>
    expect(result.current.byHub.find((h) => h.hubId === 'remote')?.error).toMatch(
      /Connect a computer/
    )
  )
  expect(result.current.data).toEqual([{ taskId: 'a', hubId: 'local' }])
  expect(result.current.byHub.find((h) => h.hubId === 'local')?.error).toBeNull()
})

it('refresh(read) asks every hub with that read and shows its answers', async () => {
  const wrapper = twoHubs(
    {
      'hub.describe': () => FEATURE,
      'reports.asks': (input) => [{ taskId: (input as { state: string }).state }]
    },
    {
      'hub.describe': () => FEATURE,
      'reports.asks': (input) => [{ taskId: `r-${(input as { state: string }).state}` }]
    }
  )
  const { result } = renderHook(
    () =>
      useAcrossHubs<{ taskId: string }>({
        name: 'probe.refresh',
        feature: 'task-reports',
        read: (client) =>
          client.reports.asks.query({ state: 'open' }) as Promise<{ taskId: string }[]>
      }),
    { wrapper }
  )
  await waitFor(() => expect(result.current.data).toHaveLength(2))
  await act(() =>
    result.current.refresh(
      (client) => client.reports.asks.query({ state: 'answered' }) as Promise<{ taskId: string }[]>
    )
  )
  await waitFor(() =>
    expect(result.current.data?.map((r) => [r.hubId, r.taskId])).toEqual([
      ['local', 'answered'],
      ['remote', 'r-answered']
    ])
  )
})
