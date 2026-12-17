// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { focusManager } from '@tanstack/react-query'
import { createTrpcTest } from '@slayzone/transport/testing'
import type { Task } from '@slayzone/task-contracts'
import { useBoardTasks } from './useBoardTasks'

// Inside a remote hub's scope (a remote task page): that hub's board lives in its own
// QueryClient, loaded and patched by the board hook (`useTasksData`) like the default
// hub's. A reader there must not reload it (MBs) on mount, after 30 s or on focus.
vi.mock('@slayzone/transport/client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useHubId: () => 'remote',
  useFederationOrNull: () => ({ defaultHubId: 'local' })
}))

afterEach(cleanup)

const row = (i: number): Task => ({ id: `t${i}`, title: `Task ${i}`, status: 'inbox' }) as Task

it("a reader in a remote hub's scope never refetches its board (pushes keep it fresh)", async () => {
  let loads = 0
  const t = createTrpcTest({
    procedures: {
      'task.loadBoardData': () => {
        loads++
        return { tasks: [row(1)], projects: [], tags: [], taskTags: {}, blockedTaskIds: [] }
      }
    }
  })
  const first = renderHook(() => useBoardTasks({ enabled: true }), { wrapper: t.wrapper })
  await waitFor(() => expect(first.result.current).toHaveLength(1))
  const q = t.queryClient
    .getQueryCache()
    .getAll()
    .find((x) => JSON.stringify(x.queryKey).includes('"loadBoardData"'))!
  q.setState({ dataUpdatedAt: Date.now() - 10 * 60_000 })
  const later = renderHook(() => useBoardTasks({ enabled: true }), { wrapper: t.wrapper })
  await waitFor(() => expect(later.result.current).toHaveLength(1))
  focusManager.setFocused(false)
  focusManager.setFocused(true)
  await new Promise((r) => setTimeout(r, 50))
  expect(loads).toBe(1)
})
