// @vitest-environment jsdom
import React, { Suspense } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { createTrpcTest } from '@slayzone/transport/testing'
import { TASK_CARD_OMITTED_FIELDS, toCardRow, type Task } from '@slayzone/task-contracts'

const coldClient = vi.hoisted(() => ({
  hub: { describe: { query: async () => ({ features: ['task-open-details'] }) } },
  task: { openDetails: { query: vi.fn() } }
}))
vi.mock('./trpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./trpc')>()),
  getTrpcClient: () => coldClient
}))

const seen: Array<Task | null | undefined> = []
vi.mock('./TaskDetailPage', () => ({
  TaskDetailPage: (props: { initialData?: { task: Task | null } }) => {
    seen.push(props.initialData?.task)
    return <div data-testid="page" />
  }
}))

import { TaskDetailDataLoader, type TaskDetailDataLoaderProps } from './TaskDetailDataLoader'
import { taskDetailCache, type TaskDetailData } from './taskDetailCache'

afterEach(() => {
  cleanup()
  taskDetailCache.invalidateAll('taskDetail')
  seen.length = 0
})

const fullRow = (): Task =>
  ({
    id: 'tFull',
    title: 'T',
    status: 'todo',
    ...Object.fromEntries([...TASK_CARD_OMITTED_FIELDS].map((f) => [f, null])),
    description: 'the body',
    provider_config: { mode: 'x' }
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

it('a detail primed from a card row waits for the full row before the page renders', async () => {
  const t = createTrpcTest({ procedures: { 'task.get': () => fullRow() } })
  taskDetailCache.prime('taskDetail', ['tFull', undefined], snapshot(toCardRow(fullRow())))
  const { findByTestId } = render(
    <Suspense fallback={null}>
      <TaskDetailDataLoader {...({ taskId: 'tFull' } as unknown as TaskDetailDataLoaderProps)} />
    </Suspense>,
    { wrapper: t.wrapper }
  )
  await findByTestId('page')
  await waitFor(() => expect(seen.length).toBeGreaterThan(0))
  for (const task of seen)
    expect(task).toMatchObject({ description: 'the body', provider_config: { mode: 'x' } })
})

it('paints known task metadata while the remote row is still pending', async () => {
  const full = { ...fullRow(), id: 'tRemote', title: 'Remote task title' }
  const { promise, resolve } = Promise.withResolvers<Task>()
  const get = vi.fn(() => promise)
  const t = createTrpcTest({ procedures: { 'task.get': get } })
  taskDetailCache.prime('taskDetail', [full.id, undefined], snapshot(toCardRow(full)))
  const view = render(
    <Suspense fallback={null}>
      <TaskDetailDataLoader {...({ taskId: full.id } as TaskDetailDataLoaderProps)} />
    </Suspense>,
    { wrapper: t.wrapper }
  )
  expect(view.getByText('Remote task title')).toBeTruthy()
  expect(seen).toHaveLength(0)
  await act(async () => resolve(full))
  expect(await view.findByTestId('page')).toBeTruthy()
  expect(seen.at(-1)).toMatchObject({ provider_config: { mode: 'x' } })
  expect(get).toHaveBeenCalledTimes(1)
})

it('updates a cold task as soon as its metadata arrives without a Suspense retry', async () => {
  const full = { ...fullRow(), id: 'tCold', title: 'Cold task title' }
  const { promise, resolve } = Promise.withResolvers<unknown>()
  coldClient.task.openDetails.query.mockReturnValueOnce(promise)
  const t = createTrpcTest({ procedures: {} })
  const view = render(
    <Suspense fallback={<div data-testid="suspended" />}>
      <TaskDetailDataLoader {...({ taskId: full.id } as TaskDetailDataLoaderProps)} />
    </Suspense>,
    { wrapper: t.wrapper }
  )
  expect(view.queryByTestId('suspended')).toBeNull()
  expect(seen).toHaveLength(0)
  await act(async () => resolve({ ...snapshot(full), taskTags: [] }))
  expect(view.getByTestId('page')).toBeTruthy()
  expect(coldClient.task.openDetails.query).toHaveBeenCalledExactlyOnceWith({ id: full.id })
})
