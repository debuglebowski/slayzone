// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { createTrpcTest } from '@slayzone/transport/testing'
import type { Task } from '@slayzone/task-contracts'
import { useWithArchivedTasks } from './useWithArchivedTasks'

afterEach(cleanup)

const live = [{ id: 'live', title: 'Live' }] as Task[]

function setup(features: string[]) {
  const asked: unknown[] = []
  const t = createTrpcTest({
    procedures: {
      'hub.describe': () => ({ api: 1, features }),
      'task.loadArchivedRows': (input: unknown) => {
        asked.push(input)
        return {
          tasks: [{ id: 'old', title: 'Old', archived_at: 'x' }],
          taskTags: {},
          blockedTaskIds: []
        }
      }
    }
  })
  return { t, asked }
}

it("adds the project's archived tasks while shown", async () => {
  const { t, asked } = setup(['board-archived-scope'])
  const { result } = renderHook(() => useWithArchivedTasks(live, 'p1', true), {
    wrapper: t.wrapper
  })
  await waitFor(() => expect(result.current.map((x) => x.id)).toEqual(['live', 'old']))
  expect(asked).toEqual([{ projectId: 'p1', rows: 'card' }])
})

it('an older hub (its board holds archived tasks) is not asked', async () => {
  const { t, asked } = setup([])
  const { result } = renderHook(() => useWithArchivedTasks(live, 'p1', true), {
    wrapper: t.wrapper
  })
  await new Promise((r) => setTimeout(r, 200))
  expect(result.current).toBe(live)
  expect(asked).toEqual([])
})
