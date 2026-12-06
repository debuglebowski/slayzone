import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Task } from '@slayzone/task-contracts'
import { useDialogStore } from '@slayzone/dialogs'

vi.mock('./trpc', () => ({ getClientForTask: vi.fn() }))
vi.mock('@slayzone/ui', () => ({
  toast: { success: vi.fn(), error: vi.fn() }
}))

import { collectOpenDescendants, offerToCompleteOpenSubtasks } from './completeOpenSubtasks'

const task = (id: string, parent_id: string | null, status: string) =>
  ({ id, parent_id, status, title: id }) as Task

// parent → a (todo), b (done) → b1 (in_progress), c (canceled)
const tree: Task[] = [
  task('a', 'parent', 'todo'),
  task('b', 'parent', 'done'),
  task('b1', 'b', 'in_progress'),
  task('c', 'parent', 'canceled')
]
const fetchChildren = async (id: string) => tree.filter((t) => t.parent_id === id)

function fakeClient() {
  const updateMany = vi.fn(async () => [])
  return {
    updateMany,
    client: {
      task: {
        getSubTasks: {
          query: ({ parentId }: { parentId: string }) => fetchChildren(parentId)
        },
        updateMany: { mutate: updateMany }
      }
    } as never
  }
}

describe('collectOpenDescendants', () => {
  it('returns open tasks at every level, walking through done ones', async () => {
    const open = await collectOpenDescendants('parent', null, fetchChildren)
    expect(open.map((t) => t.id).sort()).toEqual(['a', 'b1'])
  })

  it('skips tasks the same action already changes', async () => {
    const open = await collectOpenDescendants('parent', null, fetchChildren, new Set(['a']))
    expect(open.map((t) => t.id)).toEqual(['b1'])
  })
})

describe('offerToCompleteOpenSubtasks', () => {
  beforeEach(() => useDialogStore.getState().closeCompleteSubtasksPrompt())

  it('does not prompt when the new status is not completed', async () => {
    const { client } = fakeClient()
    await offerToCompleteOpenSubtasks([
      { taskId: 'parent', status: 'in_progress', columns: null, client }
    ])
    expect(useDialogStore.getState().completeSubtasksPrompt).toBeNull()
  })

  it('does not prompt when every subtask is already closed', async () => {
    const { client } = fakeClient()
    // 'c' has no subtasks at all.
    await offerToCompleteOpenSubtasks([{ taskId: 'c', status: 'done', columns: null, client }])
    expect(useDialogStore.getState().completeSubtasksPrompt).toBeNull()
  })

  it('prompts with the open count and completes them on confirm', async () => {
    const { client, updateMany } = fakeClient()
    await offerToCompleteOpenSubtasks([
      {
        taskId: 'parent',
        status: 'done',
        columns: null,
        title: 'Parent',
        client
      }
    ])
    const prompt = useDialogStore.getState().completeSubtasksPrompt
    expect(prompt).toMatchObject({ openCount: 2, parentTitle: 'Parent' })
    await prompt!.confirm()
    expect(updateMany).toHaveBeenCalledWith({
      ids: expect.arrayContaining(['a', 'b1']),
      updates: { status: 'done' }
    })
  })
})
