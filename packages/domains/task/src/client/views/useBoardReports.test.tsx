// @vitest-environment jsdom
/**
 * What a board across tasks reads of agents' reports: every hub's digest and Controlled
 * by links, each only while wanted.
 */
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { createTrpcTest } from '@slayzone/transport/testing'

vi.mock('@slayzone/transport/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@slayzone/transport/client')>()),
  useFederationOrNull: () => null
}))

const { useBoardReports } = await import('./useBoardReports')
const { acrossHubsTasksChanged, invalidateAcrossHubs, useAcrossHubs } = await import('./acrossHubs')

afterEach(cleanup)

it("every hub's digest and Controlled by links", async () => {
  const { wrapper } = createTrpcTest({
    procedures: {
      'hub.describe': () => ({ features: ['task-reports'] }),
      'reports.digest': () => [
        {
          taskId: 'w',
          note: 'Fixed it',
          noteAt: '2026-12-01T10:00:00.000Z',
          noteType: 'reply',
          todosDone: 0,
          todosTotal: 0
        }
      ],
      'controls.list': () => [{ taskId: 'w', controllerId: 'o' }]
    }
  })
  const { result } = renderHook(() => useBoardReports({ digest: true, controls: true }), {
    wrapper
  })
  await waitFor(() => expect(result.current.controls).toHaveLength(1))
  expect(result.current.controls).toEqual([{ taskId: 'w', controllerId: 'o', hubId: 'local' }])
  await waitFor(() => expect(result.current.digest.get('w')?.noteType).toBe('reply'))
})

it('a hub that cannot be asked is retried, never taken for one too old', async () => {
  let describes = 0
  const { wrapper } = createTrpcTest({
    procedures: {
      'hub.describe': () => {
        describes += 1
        if (describes === 1) throw new Error('hub restarting')
        return { features: ['task-reports'] }
      },
      'reports.recent': () => [{ id: 'r1' }]
    }
  })
  const { result } = renderHook(
    () =>
      useAcrossHubs({
        name: 'probe.recent',
        feature: 'task-reports',
        read: (client) => client.reports.recent.query({ limit: 1 })
      }),
    { wrapper }
  )
  // The first read fails: nothing is listed as too old (that would stick until a poll).
  await waitFor(() => expect(describes).toBe(1))
  await new Promise((r) => setTimeout(r, 20))
  expect(result.current.tooOld).toEqual([])
  expect(result.current.data).toBeUndefined()
  // The next read (a retry, a poll, a refresh after a write) gets the reports.
  await invalidateAcrossHubs('probe.recent')
  await waitFor(() => expect(result.current.data).toHaveLength(1))
  expect(result.current.tooOld).toEqual([])
})

it("a write elsewhere refreshes the board's reads (invalidateAcrossHubs)", async () => {
  let links = [{ taskId: 'w', controllerId: 'o' }]
  const { wrapper } = createTrpcTest({
    procedures: {
      'hub.describe': () => ({ features: ['task-reports'] }),
      'controls.list': () => links
    }
  })
  const { result } = renderHook(() => useBoardReports({ digest: false, controls: true }), {
    wrapper
  })
  await waitFor(() => expect(result.current.controls).toHaveLength(1))
  links = []
  await invalidateAcrossHubs('controls.list')
  await waitFor(() => expect(result.current.controls).toHaveLength(0))
})

it('a hub saying tasks changed refreshes the reads: at once, then once more for a burst', async () => {
  let reads = 0
  const { wrapper } = createTrpcTest({
    procedures: {
      'hub.describe': () => ({ features: ['task-reports'] }),
      'controls.list': () => {
        reads += 1
        return []
      }
    }
  })
  renderHook(() => useBoardReports({ digest: false, controls: true }), { wrapper })
  await waitFor(() => expect(reads).toBe(1))
  // A burst of changes: one refresh now, one after the window (the last change in it).
  acrossHubsTasksChanged()
  acrossHubsTasksChanged()
  acrossHubsTasksChanged()
  await waitFor(() => expect(reads).toBe(2))
  await new Promise((r) => setTimeout(r, 400))
  expect(reads).toBe(2)
  await waitFor(() => expect(reads).toBe(3), { timeout: 3_000 })
  await new Promise((r) => setTimeout(r, 1_700))
  expect(reads).toBe(3)
}, 10_000)
