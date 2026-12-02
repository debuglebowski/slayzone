// @vitest-environment jsdom
/**
 * What a board across tasks reads of agents' reports: every hub's digest, open asks
 * (with who holds each) and Controlled by links, each only while wanted.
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

const ask = (id: string, taskId: string, controllerId: string | null) => ({
  id,
  taskId,
  question: 'Go?',
  context: null,
  options: [],
  artifacts: [],
  author: { type: 'agent', id: 'claude-code' },
  createdAt: `2026-12-01T10:00:0${id.length}.000Z`,
  answer: null,
  forwardedAt: null,
  source: null,
  handedTo: null,
  taskTitle: taskId,
  projectId: 'p',
  controllerId,
  controllerTitle: controllerId ? 'Orch' : null,
  handedToTitle: null
})

afterEach(cleanup)

it('every open ask, with the orchestrator that holds it', async () => {
  const { wrapper } = createTrpcTest({
    procedures: {
      'hub.describe': () => ({ features: ['task-reports'] }),
      'reports.digest': () => [
        { taskId: 'w', note: null, openAsks: 1, todos: { done: 0, total: 0 } }
      ],
      'reports.asks': () => [ask('a1', 'w', 'o'), ask('a22', 's', null)],
      'controls.list': () => [{ taskId: 'w', controllerId: 'o' }]
    }
  })
  const { result } = renderHook(
    () => useBoardReports({ digest: true, asks: true, controls: true }),
    { wrapper }
  )
  await waitFor(() => expect(result.current.openAsks).toHaveLength(2))
  expect(result.current.openAsks.map((a) => [a.taskId, a.holderId])).toEqual([
    ['w', 'o'],
    ['s', null]
  ])
  expect(result.current.controls).toEqual([{ taskId: 'w', controllerId: 'o', hubId: 'local' }])
  expect(result.current.digest.get('w')?.openAsks).toBe(1)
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
      'reports.asks': () => [ask('a1', 'w', 'o')]
    }
  })
  const { result } = renderHook(
    () =>
      useAcrossHubs({
        name: 'probe.asks',
        feature: 'task-reports',
        read: (client) => client.reports.asks.query({ state: 'open' })
      }),
    { wrapper }
  )
  // The first read fails: nothing is listed as too old (that would stick until a poll).
  await waitFor(() => expect(describes).toBe(1))
  await new Promise((r) => setTimeout(r, 20))
  expect(result.current.tooOld).toEqual([])
  expect(result.current.data).toBeUndefined()
  // The next read (a retry, a poll, a refresh after a write) gets the asks.
  await invalidateAcrossHubs('probe.asks')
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
  const { result } = renderHook(
    () => useBoardReports({ digest: false, asks: false, controls: true }),
    { wrapper }
  )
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
  renderHook(() => useBoardReports({ digest: false, asks: false, controls: true }), { wrapper })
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
