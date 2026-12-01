// @vitest-environment jsdom
// The task page's description draft: what the editors show and when it is saved.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import type { Task } from '@slayzone/task-contracts'

const toast = vi.hoisted(() => ({ success: vi.fn(), warning: vi.fn(), error: vi.fn() }))
vi.mock('@slayzone/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@slayzone/ui')>()),
  toast
}))

const { useDescriptionDraft } = await import('./useDescriptionDraft')

type Row = Pick<Task, 'id' | 'description' | 'description_format'>
const row = (description: string | null, id = 't1'): Row => ({
  id,
  description,
  description_format: 'markdown'
})

function setup(initial: Row, updateTask = vi.fn(async (input) => ({ ...initial, ...input }))) {
  const onTaskUpdated = vi.fn()
  const hook = renderHook(
    ({ task }: { task: Row }) => useDescriptionDraft({ task, updateTask, onTaskUpdated }),
    { initialProps: { task: initial } }
  )
  return { hook, updateTask, onTaskUpdated }
}

beforeEach(() => vi.clearAllMocks())
afterEach(cleanup)

it('saves an edit, and only once', async () => {
  const { hook, updateTask } = setup(row('old'))
  act(() => hook.result.current.change('new'))
  await act(() => hook.result.current.save())
  await act(() => hook.result.current.save())
  expect(updateTask).toHaveBeenCalledTimes(1)
  expect(updateTask).toHaveBeenCalledWith({ id: 't1', description: 'new' })
})

it('does not save when nothing changed', async () => {
  const { hook, updateTask } = setup(row('same'))
  await act(() => hook.result.current.save())
  expect(updateTask).not.toHaveBeenCalled()
})

it('clearing the description saves it as cleared', async () => {
  const { hook, updateTask } = setup(row('text'))
  act(() => hook.result.current.change(''))
  await act(() => hook.result.current.save())
  expect(updateTask).toHaveBeenCalledWith({ id: 't1', description: null })
})

it('a failed save tells the user and is retried on the next save', async () => {
  const updateTask = vi
    .fn()
    .mockRejectedValueOnce(new Error('too long'))
    .mockImplementation(async (input) => ({ ...row('old'), ...input }))
  const { hook } = setup(row('old'), updateTask)
  act(() => hook.result.current.change('new'))
  await act(() => hook.result.current.save())
  expect(toast.error).toHaveBeenCalledTimes(1)
  expect(hook.result.current.value).toBe('new')
  await act(() => hook.result.current.save())
  expect(updateTask).toHaveBeenCalledTimes(2)
  expect(updateTask).toHaveBeenLastCalledWith({ id: 't1', description: 'new' })
})

it('typing while a save is in flight is kept when the saved task comes back', async () => {
  let resolve!: (t: Row) => void
  const updateTask = vi
    .fn()
    .mockImplementationOnce(() => new Promise<Row>((r) => (resolve = r)))
    .mockImplementation(async (input) => ({ ...row('a'), ...input }))
  const { hook } = setup(row('a'), updateTask)
  act(() => hook.result.current.change('ab'))
  let saving!: Promise<void>
  act(() => {
    saving = hook.result.current.save()
  })
  act(() => hook.result.current.change('abc'))
  // The hub answers with what was saved, and the task row updates to it.
  await act(async () => {
    resolve(row('ab'))
    await saving
  })
  hook.rerender({ task: row('ab') })
  expect(hook.result.current.value).toBe('abc')
  await act(() => hook.result.current.save())
  expect(updateTask).toHaveBeenLastCalledWith({ id: 't1', description: 'abc' })
})

it('a change made elsewhere shows when there is no unsaved edit', () => {
  const { hook } = setup(row('mine'))
  hook.rerender({ task: row('from the CLI') })
  expect(hook.result.current.value).toBe('from the CLI')
})

it('an unsaved edit is saved when the page unmounts', async () => {
  const { hook, updateTask } = setup(row('old'))
  act(() => hook.result.current.change('typed then closed'))
  hook.unmount()
  await act(async () => {})
  expect(updateTask).toHaveBeenCalledWith({ id: 't1', description: 'typed then closed' })
})

it('an unsaved edit is saved to its own task when the page switches task', async () => {
  const { hook, updateTask } = setup(row('old', 't1'))
  act(() => hook.result.current.change('for t1'))
  hook.rerender({ task: row('t2 text', 't2') })
  await act(async () => {})
  expect(updateTask).toHaveBeenCalledWith({ id: 't1', description: 'for t1' })
  expect(hook.result.current.value).toBe('t2 text')
})

it('an html description shows as markdown', () => {
  const { hook } = setup({
    id: 't1',
    description: '<p><strong>b</strong></p>',
    description_format: 'html'
  })
  expect(hook.result.current.value.trim()).toBe('**b**')
})
