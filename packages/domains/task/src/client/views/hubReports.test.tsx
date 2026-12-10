// @vitest-environment jsdom
/**
 * Agent reports across hubs: the sidebar's status lines and open asks come from every
 * hub the user is signed in to, not only the default one, and nothing is read when
 * nothing shows it.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { createTrpcTest } from '@slayzone/transport/testing'
import type { TaskReport } from '@slayzone/task-contracts'

const fed = vi.hoisted(() => ({
  current: null as null | {
    defaultHubId: string
    hubs: { id: string; url: string }[]
    resolve: (id: string) => { ws: { client: unknown } } | null
  }
}))
vi.mock('@slayzone/transport/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@slayzone/transport/client')>()),
  useFederationOrNull: () => fed.current
}))

const { useTaskReportDigest } = await import('./useTaskReportDigest')
const { useHubReports } = await import('./hubReports')
const { newBlock, useTabStore } = await import('@slayzone/tabs-state')

const note = (
  id: string,
  taskId: string,
  text: string,
  createdAt: string
): TaskReport & { taskTitle: string; projectId: string } => ({
  id,
  taskId,
  type: 'note',
  text,
  ref: null,
  item: null,
  payload: null,
  author: { type: 'agent', id: 'claude-code' },
  createdAt,
  taskTitle: taskId,
  projectId: 'p'
})
const ask = (id: string, taskId: string) => ({
  id,
  taskId,
  question: 'Go?',
  context: null,
  options: [],
  artifacts: [],
  author: { type: 'agent', id: 'claude-code' },
  createdAt: '2026-12-01T10:00:00.000Z',
  answer: null,
  forwardedAt: null,
  source: null,
  handedTo: null,
  taskTitle: taskId,
  projectId: 'p'
})

const describe = (features: string[]) => () => ({ features })

function hubs(calls: string[], opts: { remoteTooOld?: boolean } = {}) {
  const local = createTrpcTest({
    procedures: {
      'hub.describe': describe(['task-reports']),
      'reports.asks': () => (calls.push('local:asks'), [ask('a1', 'local-task')]),
      'reports.recent': () => (
        calls.push('local:recent'),
        [
          note('n2', 'local-task', 'Local newest', '2026-12-01T10:02:00.000Z'),
          note('n1', 'local-task', 'Local older', '2026-12-01T10:01:00.000Z')
        ]
      )
    }
  })
  const remote = createTrpcTest({
    procedures: {
      'hub.describe': describe(opts.remoteTooOld ? [] : ['task-reports']),
      'reports.asks': () => (calls.push('remote:asks'), [ask('a2', 'remote-task')]),
      'reports.recent': () => (
        calls.push('remote:recent'),
        [note('n3', 'remote-task', 'Remote line', '2026-12-01T10:03:00.000Z')]
      )
    }
  })
  fed.current = {
    defaultHubId: 'local',
    hubs: [
      { id: 'local', url: 'ws://127.0.0.1:1' },
      { id: 'remote', url: 'wss://hub.example' },
      // Listed but not reachable: skipped.
      { id: 'offline', url: '' }
    ],
    resolve: (id) => (id === 'remote' ? { ws: { client: remote.trpcClient } } : null)
  }
  return local.wrapper
}

const showStatusLinesAndReasons = (): void => {
  // A Tasks block with status lines, grouped by agent (an open ask puts a task in
  // Needs you, so the block reads the open asks).
  useTabStore.setState({
    spacesEnabled: true,
    spaces: [
      {
        id: 's',
        name: 'S',
        icon: 'layers',
        builtin: null,
        hidden: false,
        blocks: [newBlock('tasks', { config: { statusLine: true, groupBy: 'agent' } })]
      }
    ],
    activeSpaceId: 's',
    views: [],
    activeViewId: null
  })
}

beforeEach(() => {
  useTabStore.setState(useTabStore.getInitialState())
})
afterEach(() => {
  cleanup()
  fed.current = null
})

it("status lines and open asks come from every hub, each task's newest note", async () => {
  const calls: string[] = []
  const wrapper = hubs(calls)
  showStatusLinesAndReasons()
  const { result } = renderHook(() => useTaskReportDigest(), { wrapper })
  await waitFor(() => expect(result.current.statusLines?.size).toBe(2))
  expect(Object.fromEntries(result.current.statusLines!)).toEqual({
    'local-task': 'Local newest',
    'remote-task': 'Remote line'
  })
  await waitFor(() => expect(result.current.openAsks?.size).toBe(2))
  expect([...result.current.openAsks!].sort()).toEqual(['local-task', 'remote-task'])
})

it('reports are tagged with their hub', async () => {
  const wrapper = hubs([])
  const { result } = renderHook(() => useHubReports({ asks: true, recent: false }), { wrapper })
  await waitFor(() => expect(result.current.asks).toHaveLength(2))
  expect(result.current.byHub.map((h) => [h.hubId, h.asks?.map((a) => a.id)])).toEqual([
    ['local', ['a1']],
    ['remote', ['a2']]
  ])
  expect(result.current.recent).toBeUndefined()
})

it('nothing shows them: nothing is read, from any hub', async () => {
  const calls: string[] = []
  const wrapper = hubs(calls)
  useTabStore.setState({ spaces: [], views: [], activeViewId: null })
  const { result } = renderHook(() => useTaskReportDigest(), { wrapper })
  await new Promise((r) => setTimeout(r, 50))
  expect(calls).toEqual([])
  expect(result.current).toEqual({ statusLines: undefined, openAsks: undefined })
})

it('a hub older than reports is never asked: the others still are', async () => {
  const calls: string[] = []
  const wrapper = hubs(calls, { remoteTooOld: true })
  const { result } = renderHook(() => useHubReports({ asks: true, recent: false }), { wrapper })
  await waitFor(() => expect(result.current.asks).toHaveLength(1))
  expect(result.current.asks?.map((a) => [a.hubId, a.id])).toEqual([['local', 'a1']])
  expect(result.current.byHub.find((h) => h.hubId === 'remote')?.asks).toEqual([])
  expect(calls).toEqual(['local:asks'])
})
