// @vitest-environment jsdom
/**
 * Agent reports across hubs as a delta: a hub with `reports-recent-delta` is read whole
 * once, then each change it names asks only for the reports since (and the current refs
 * of held tasks whose row or controller changed) — a few rows, not the 200-row page. An
 * older hub is read whole every time, as before.
 */
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { createTrpcTest } from '@slayzone/transport/testing'
import type { TaskReport } from '@slayzone/task-contracts'

vi.mock('@slayzone/transport/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@slayzone/transport/client')>()),
  useFederationOrNull: () => null
}))

const { useHubReports } = await import('./hubReports')
const { __resetAcrossHubsForTest, acrossHubsTasksChanged } = await import('./acrossHubs')

afterEach(() => {
  cleanup()
  __resetAcrossHubsForTest()
})

type Row = TaskReport & { taskTitle: string; projectId: string }
const note = (id: string, taskId: string, createdAt: string, taskTitle = taskId): Row =>
  ({
    id,
    taskId,
    type: 'note',
    text: id,
    ref: null,
    item: null,
    payload: null,
    author: { type: 'agent', id: 'claude-code' },
    createdAt,
    taskTitle,
    projectId: 'p',
    controllerId: null,
    controllerTitle: null
  }) as Row

const FEATURES = ['task-reports', 'task-change-kinds', 'reports-recent-delta']

it('reads whole once, then only what changed', async () => {
  const asked: unknown[] = []
  let answer: unknown = {
    reports: [
      note('a', 't1', '2026-12-01T10:01:00.000Z'),
      note('b', 't2', '2026-12-01T10:00:00.000Z')
    ],
    full: true,
    cursor: 2,
    refs: {}
  }
  const { wrapper } = createTrpcTest({
    procedures: {
      'hub.describe': () => ({ features: FEATURES }),
      'reports.recentSince': (input) => {
        asked.push(input)
        return answer
      },
      'reports.recent': () => {
        throw new Error('a delta hub is never read whole by reports.recent')
      }
    }
  })
  const { result } = renderHook(() => useHubReports({ recent: true }), { wrapper })
  await waitFor(() => expect(result.current.recent?.map((r) => r.id)).toEqual(['a', 'b']))
  expect(asked).toEqual([{ limit: 200 }])

  // A new report: only it.
  answer = {
    reports: [note('c', 't1', '2026-12-01T10:02:00.000Z')],
    full: false,
    cursor: 3,
    refs: {}
  }
  acrossHubsTasksChanged({ hubId: 'local', taskIds: ['t1'], kinds: ['reports'] })
  await waitFor(() => expect(result.current.recent?.map((r) => r.id)).toEqual(['c', 'a', 'b']))
  expect(asked[1]).toEqual({ limit: 200, after: 2 })

  // A held task renamed (row), another gone: their refs, no new rows.
  answer = {
    reports: [],
    full: false,
    cursor: 3,
    refs: {
      t1: { taskTitle: 'T1 renamed', projectId: 'p', controllerId: null, controllerTitle: null },
      t2: null
    }
  }
  await new Promise((r) => setTimeout(r, 1_600))
  acrossHubsTasksChanged({ hubId: 'local', taskIds: ['t1', 't2', 'not-held'], kinds: ['row'] })
  await waitFor(() => expect(result.current.recent?.map((r) => r.id)).toEqual(['c', 'a']))
  expect(result.current.recent?.every((r) => r.taskTitle === 'T1 renamed')).toBe(true)
  expect(asked[2]).toEqual({ limit: 200, after: 3, refsFor: ['t1', 't2'] })
}, 10_000)

it('an older hub is read whole on each change, as before', async () => {
  let reads = 0
  const { wrapper } = createTrpcTest({
    procedures: {
      'hub.describe': () => ({ features: ['task-reports'] }),
      'reports.recent': () => {
        reads += 1
        return [note('a', 't1', '2026-12-01T10:01:00.000Z')]
      }
    }
  })
  const { result } = renderHook(() => useHubReports({ recent: true }), { wrapper })
  await waitFor(() => expect(result.current.recent).toHaveLength(1))
  acrossHubsTasksChanged({ hubId: 'local', taskIds: ['t1'], kinds: null })
  await waitFor(() => expect(reads).toBe(2))
})
