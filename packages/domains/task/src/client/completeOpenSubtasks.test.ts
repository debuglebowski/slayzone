import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Task } from '@slayzone/task-contracts'
import { useDialogStore, type CompletionChoice } from '@slayzone/dialogs'

/** The user's settings as the gate reads them; reset per test. */
let settings: Record<string, string> = {}
const settingsGet = vi.fn(
  async ({ key }: { key: string }): Promise<string | null> => settings[key] ?? null
)
const settingsSet = vi.fn(async () => undefined)
vi.mock('./trpc', () => ({
  getClientForTask: vi.fn(),
  getTrpcClient: () => ({
    settings: { get: { query: settingsGet }, set: { mutate: settingsSet } }
  })
}))
const toast = { success: vi.fn(), error: vi.fn() }
vi.mock('@slayzone/ui', () => ({ toast }))

/** Session states as the terminal store holds them; reset per test. */
let sessions: Record<string, string> = {}
vi.mock('@slayzone/terminal/client', () => ({
  useTerminalStateStore: { getState: () => ({ byId: sessions }) },
  midReplyTaskIds: (byId: Record<string, string>) =>
    new Set(
      Object.entries(byId)
        .filter(([, state]) => state === 'running')
        .map(([sid]) => sid.split(':')[0])
    )
}))

const { collectSubtaskRows, confirmTaskCompletion } = await import('./completeOpenSubtasks')

const task = (id: string, parent_id: string | null, status: string) =>
  ({ id, parent_id, status, title: id.toUpperCase() }) as Task

// parent → a (todo), b (done) → b1 (in_progress), c (canceled), d (done) → d1 (done)
const tree: Task[] = [
  task('a', 'parent', 'todo'),
  task('b', 'parent', 'done'),
  task('b1', 'b', 'in_progress'),
  task('c', 'parent', 'canceled'),
  task('d', 'parent', 'done'),
  task('d1', 'd', 'done')
]
const fetchChildren = async (id: string) => tree.filter((t) => t.parent_id === id)

function fakeClient() {
  const updateMany = vi.fn(async () => [])
  const update = vi.fn(async () => ({}))
  return {
    updateMany,
    update,
    client: {
      task: {
        getSubTasks: { query: ({ parentId }: { parentId: string }) => fetchChildren(parentId) },
        updateMany: { mutate: updateMany },
        update: { mutate: update }
      }
    } as never
  }
}

/** Answers the dialog as soon as it asks. */
function answerDialog(answer: (ids: string[]) => CompletionChoice) {
  return useDialogStore.subscribe((s) => {
    const req = s.completionRequest
    if (req) s.resolveCompletion(answer(req.subtasks.filter((r) => r.selectable).map((r) => r.id)))
  })
}

describe('collectSubtaskRows', () => {
  it('lists open subtasks at every level in tree order, closed parents for context', async () => {
    const rows = await collectSubtaskRows('parent', null, fetchChildren)
    expect(rows.map((r) => [r.id, r.depth, r.selectable])).toEqual([
      ['a', 1, true],
      ['b', 1, false],
      ['b1', 2, true]
    ])
    expect(rows.every((r) => r.rootId === 'parent')).toBe(true)
  })

  it('leaves out tasks the same action already changes', async () => {
    const rows = await collectSubtaskRows('parent', null, fetchChildren, new Set(['a']))
    expect(rows.map((r) => r.id)).toEqual(['b', 'b1'])
  })
})

describe('confirmTaskCompletion', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    settings = {}
    sessions = {}
    useDialogStore.setState({ completionRequest: null })
  })

  it('passes any status other than completed straight through', async () => {
    const { client } = fakeClient()
    const gate = await confirmTaskCompletion([
      { taskId: 'parent', status: 'in_progress', columns: null, client }
    ])
    expect(gate.proceed).toBe(true)
    expect(useDialogStore.getState().completionRequest).toBeNull()
  })

  it('does not ask when no subtask is open', async () => {
    const { client } = fakeClient()
    const gate = await confirmTaskCompletion([
      { taskId: 'd', status: 'done', columns: null, client }
    ])
    expect(gate.proceed).toBe(true)
    expect(useDialogStore.getState().completionRequest).toBeNull()
  })

  it('default "task": completes the task only, without asking', async () => {
    settings.complete_task_subtasks = 'task'
    const { client, updateMany } = fakeClient()
    const gate = await confirmTaskCompletion([
      { taskId: 'parent', status: 'done', columns: null, client }
    ])
    await gate.afterComplete()
    expect(gate.proceed).toBe(true)
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('default "all": completes every open subtask, without asking', async () => {
    settings.complete_task_subtasks = 'all'
    const { client, updateMany } = fakeClient()
    const gate = await confirmTaskCompletion([
      { taskId: 'parent', status: 'done', columns: null, client }
    ])
    await gate.afterComplete()
    expect(updateMany).toHaveBeenCalledWith({ ids: ['a', 'b1'], updates: { status: 'done' } })
  })

  it('default "ask": the dialog lists the subtasks; only the picked ones complete', async () => {
    const { client, updateMany } = fakeClient()
    const stop = answerDialog(() => ({ kind: 'complete', subtaskIds: ['b1'], unpin: false }))
    const gate = await confirmTaskCompletion([
      { taskId: 'parent', status: 'done', title: 'Parent', columns: null, client }
    ])
    stop()
    await gate.afterComplete()
    expect(gate.proceed).toBe(true)
    expect(updateMany).toHaveBeenCalledWith({ ids: ['b1'], updates: { status: 'done' } })
  })

  it("SuperSlay's confirm: asked when the dialog doesn't ask; no: nothing proceeds", async () => {
    const { client } = fakeClient()
    const confirm = vi.fn(async () => false)
    const gate = await confirmTaskCompletion(
      [{ taskId: 'd', status: 'done', columns: null, client }],
      { confirm }
    )
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(gate.proceed).toBe(false)
    confirm.mockResolvedValueOnce(true)
    expect(
      (
        await confirmTaskCompletion([{ taskId: 'd', status: 'done', columns: null, client }], {
          confirm
        })
      ).proceed
    ).toBe(true)
  })

  it("SuperSlay's confirm: not asked while the dialog asks (it confirms itself)", async () => {
    const { client } = fakeClient()
    const confirm = vi.fn(async () => true)
    const stop = answerDialog(() => ({ kind: 'complete', subtaskIds: [], unpin: false }))
    const gate = await confirmTaskCompletion(
      [{ taskId: 'parent', status: 'done', title: 'Parent', columns: null, client }],
      { confirm }
    )
    stop()
    expect(gate.proceed).toBe(true)
    expect(confirm).not.toHaveBeenCalled()
    // Not a completion: nothing to confirm.
    await confirmTaskCompletion(
      [{ taskId: 'parent', status: 'in_progress', columns: null, client }],
      { confirm }
    )
    expect(confirm).not.toHaveBeenCalled()
  })

  it('cancel in the dialog: nothing proceeds', async () => {
    const { client, updateMany } = fakeClient()
    const stop = answerDialog(() => ({ kind: 'cancel' }))
    const gate = await confirmTaskCompletion([
      { taskId: 'parent', status: 'done', columns: null, client }
    ])
    stop()
    await gate.afterComplete()
    expect(gate.proceed).toBe(false)
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('"Complete" in the dialog leaves the subtasks open', async () => {
    const { client, updateMany } = fakeClient()
    const stop = answerDialog(() => ({ kind: 'complete', subtaskIds: [], unpin: false }))
    const gate = await confirmTaskCompletion([
      { taskId: 'parent', status: 'done', columns: null, client }
    ])
    stop()
    await gate.afterComplete()
    expect(gate.proceed).toBe(true)
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('Complete & Close asks even without open subtasks, whatever the default', async () => {
    settings.complete_task_subtasks = 'all'
    const { client } = fakeClient()
    let asked = false
    const stop = useDialogStore.subscribe((s) => {
      if (!s.completionRequest) return
      asked = s.completionRequest.closesTab && s.completionRequest.subtasks.length === 0
      s.resolveCompletion({ kind: 'complete', subtaskIds: [], unpin: false })
    })
    const gate = await confirmTaskCompletion(
      [{ taskId: 'd', status: 'done', columns: null, client }],
      { closesTab: true }
    )
    stop()
    expect(asked).toBe(true)
    expect(gate.proceed).toBe(true)
  })

  it("asks when the task's agent is replying, whatever the defaults, and says so", async () => {
    settings.complete_task_subtasks = 'all'
    sessions = { 'd:d': 'running', 'x:x': 'running', 'd:t2': 'idle' }
    const { client } = fakeClient()
    let midReply: string[] | undefined
    const stop = useDialogStore.subscribe((s) => {
      if (!s.completionRequest) return
      midReply = s.completionRequest.midReplyTaskIds
      s.resolveCompletion({ kind: 'cancel' })
    })
    const gate = await confirmTaskCompletion([
      { taskId: 'd', status: 'done', columns: null, client }
    ])
    stop()
    expect(midReply).toEqual(['d'])
    expect(gate.proceed).toBe(false)
  })

  it('an idle agent does not ask', async () => {
    sessions = { 'd:d': 'idle' }
    const { client } = fakeClient()
    const ask = vi.fn()
    const stop = useDialogStore.subscribe((s) => s.completionRequest && ask())
    const gate = await confirmTaskCompletion([
      { taskId: 'd', status: 'done', columns: null, client }
    ])
    stop()
    expect(ask).not.toHaveBeenCalled()
    expect(gate.proceed).toBe(true)
  })

  it('the dialog saves a new default', async () => {
    const { client } = fakeClient()
    const stop = useDialogStore.subscribe((s) => {
      if (!s.completionRequest) return
      s.completionRequest.setDefaultBehavior('all')
      s.resolveCompletion({ kind: 'cancel' })
    })
    await confirmTaskCompletion([{ taskId: 'parent', status: 'done', columns: null, client }])
    stop()
    expect(settingsSet).toHaveBeenCalledWith({ key: 'complete_task_subtasks', value: 'all' })
  })

  it('undo puts each completed subtask back to its own status', async () => {
    settings.complete_task_subtasks = 'all'
    const { client, updateMany } = fakeClient()
    const gate = await confirmTaskCompletion([
      { taskId: 'parent', status: 'done', columns: null, client }
    ])
    await gate.afterComplete()
    const opts = toast.success.mock.calls[0][1] as { action: { onClick: () => void } }
    opts.action.onClick()
    await vi.waitFor(() => expect(updateMany).toHaveBeenCalledTimes(3))
    expect(updateMany).toHaveBeenCalledWith({ ids: ['a'], updates: { status: 'todo' } })
    expect(updateMany).toHaveBeenCalledWith({ ids: ['b1'], updates: { status: 'in_progress' } })
  })

  describe('a pinned task', () => {
    const pinnedChange = (client: never) => ({
      taskId: 'd',
      status: 'done',
      columns: null,
      client,
      pinned: true,
      pinOrder: 3
    })

    it('asks even without open subtasks; Unpin unpins it, undo pins it back in place', async () => {
      const { client, updateMany, update } = fakeClient()
      let asked: string[] = []
      const stop = useDialogStore.subscribe((s) => {
        if (!s.completionRequest) return
        asked = s.completionRequest.pinnedTaskIds
        s.resolveCompletion({ kind: 'complete', subtaskIds: [], unpin: true })
      })
      const gate = await confirmTaskCompletion([pinnedChange(client)])
      stop()
      expect(asked).toEqual(['d'])
      await gate.afterComplete()
      expect(updateMany).toHaveBeenCalledWith({
        ids: ['d'],
        updates: { pinned: false, pinOrder: 0 }
      })
      const opts = toast.success.mock.calls[0][1] as { action: { onClick: () => void } }
      opts.action.onClick()
      await vi.waitFor(() =>
        expect(update).toHaveBeenCalledWith({ id: 'd', pinned: true, pinOrder: 3 })
      )
    })

    it('"Keep pinned" in the dialog leaves the pin', async () => {
      const { client, updateMany } = fakeClient()
      const stop = answerDialog(() => ({ kind: 'complete', subtaskIds: [], unpin: false }))
      const gate = await confirmTaskCompletion([pinnedChange(client)])
      stop()
      await gate.afterComplete()
      expect(updateMany).not.toHaveBeenCalled()
    })

    it('default "unpin": unpins without asking', async () => {
      settings.complete_task_pinned = 'unpin'
      const { client, updateMany } = fakeClient()
      const gate = await confirmTaskCompletion([pinnedChange(client)])
      expect(useDialogStore.getState().completionRequest).toBeNull()
      await gate.afterComplete()
      expect(updateMany).toHaveBeenCalledWith({
        ids: ['d'],
        updates: { pinned: false, pinOrder: 0 }
      })
    })

    it('default "keep": completes it as it is, without asking', async () => {
      settings.complete_task_pinned = 'keep'
      const { client, updateMany } = fakeClient()
      const gate = await confirmTaskCompletion([pinnedChange(client)])
      expect(useDialogStore.getState().completionRequest).toBeNull()
      await gate.afterComplete()
      expect(updateMany).not.toHaveBeenCalled()
    })
  })
})
