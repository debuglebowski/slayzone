// @vitest-environment jsdom
import React, { Suspense } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, render, renderHook } from '@testing-library/react'
import { createTrpcTest } from '@slayzone/transport/testing'
import { TASK_CARD_OMITTED_FIELDS, toCardRow, type Task } from '@slayzone/task-contracts'

vi.mock('./TaskDetailPage', () => ({
  TaskDetailPage: () => <div data-testid="page" />
}))

import { TaskDetailDataLoader, type TaskDetailDataLoaderProps } from './TaskDetailDataLoader'
import { taskDetailCache, type TaskDetailData } from './taskDetailCache'
import { useTaskPageLoad } from './taskPageLoad'

afterEach(() => {
  cleanup()
  taskDetailCache.invalidateAll('taskDetail')
})

const fullRow = (id: string): Task =>
  ({
    id,
    title: 'T',
    status: 'todo',
    ...Object.fromEntries([...TASK_CARD_OMITTED_FIELDS].map((f) => [f, null])),
    description: 'the body'
  }) as unknown as Task

const snapshot = (task: Task): TaskDetailData =>
  ({
    task,
    project: null,
    tags: [],
    taskTagIds: [],
    subTasks: [],
    parentTask: null
  }) as unknown as TaskDetailData

/** Renders the loader once, after `load` settled: the Suspense fallback must never show. */
async function loadThenRender(taskId: string, procedures: Record<string, () => unknown>) {
  const t = createTrpcTest({ procedures })
  const { result } = renderHook(() => useTaskPageLoad(), { wrapper: t.wrapper })
  await act(() => result.current(taskId))
  const fallbacks = vi.fn(() => null)
  function Fallback(): null {
    return fallbacks()
  }
  const view = render(
    <Suspense fallback={<Fallback />}>
      <TaskDetailDataLoader {...({ taskId } as unknown as TaskDetailDataLoaderProps)} />
    </Suspense>,
    { wrapper: t.wrapper }
  )
  return { view, fallbacks, t }
}

it('a pane loaded from a card-row prime renders without suspending (its full row is loaded too)', async () => {
  const get = vi.fn((): Task => fullRow('tCard'))
  taskDetailCache.prime('taskDetail', ['tCard', undefined], snapshot(toCardRow(fullRow('tCard'))))
  const { view, fallbacks } = await loadThenRender('tCard', { 'task.get': get })
  expect(view.getByTestId('page')).toBeTruthy()
  expect(fallbacks).not.toHaveBeenCalled()
  expect(get).toHaveBeenCalledTimes(1)
})

it('a pane whose detail already holds the full row loads no extra row', async () => {
  const get = vi.fn((): Task => fullRow('tFull'))
  taskDetailCache.prime('taskDetail', ['tFull', undefined], snapshot(fullRow('tFull')))
  const { view, fallbacks } = await loadThenRender('tFull', { 'task.get': get })
  expect(view.getByTestId('page')).toBeTruthy()
  expect(fallbacks).not.toHaveBeenCalled()
  expect(get).not.toHaveBeenCalled()
})

it('a failed full-row load still settles (the page then shows its own error path)', async () => {
  taskDetailCache.prime('taskDetail', ['tFail', undefined], snapshot(toCardRow(fullRow('tFail'))))
  const t = createTrpcTest({
    procedures: {
      'task.get': () => {
        throw new Error('hub down')
      }
    }
  })
  const { result } = renderHook(() => useTaskPageLoad(), { wrapper: t.wrapper })
  await expect(act(() => result.current('tFail'))).resolves.toBeUndefined()
})
