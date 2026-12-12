import { sendMovePlan } from '../board/send-move'
import { acknowledgeTasks, setTasksBlocked, type TaskActionsClient } from './task-actions'

interface Call {
  path: string
  input: unknown
}

/** A hub client that records its task writes; `features` = its `hub.describe` answer. */
function fakeHub(features: string[] | null): { client: TaskActionsClient; calls: Call[] } {
  const calls: Call[] = []
  const mutation = (path: string) => ({
    mutate: async (input: unknown) => {
      calls.push({ path, input })
      return []
    }
  })
  const client = {
    hub: {
      describe: {
        query: async () => {
          if (features === null) throw new Error('unreachable')
          return { features }
        }
      }
    },
    task: Object.fromEntries(
      ['update', 'updateMany', 'acknowledge', 'setBlocked', 'reorder', 'setBlockers'].map((n) => [
        n,
        mutation(`task.${n}`)
      ])
    )
  }
  return { client: client as unknown as TaskActionsClient, calls }
}

describe('on a hub with the named task actions', () => {
  it('Acknowledge is the hub op', async () => {
    const { client, calls } = fakeHub(['task-actions'])
    await acknowledgeTasks(client, ['t1', 't1'])
    expect(calls).toEqual([{ path: 'task.acknowledge', input: { ids: ['t1'] } }])
  })

  it('Blocked is the hub op: the note with a block, nothing else with an unblock', async () => {
    const { client, calls } = fakeHub(['task-actions'])
    await setTasksBlocked(client, ['t1'], { blocked: true, comment: 'Waiting on legal' })
    await setTasksBlocked(client, ['t1'], { blocked: false, comment: 'ignored' })
    expect(calls).toEqual([
      {
        path: 'task.setBlocked',
        input: { ids: ['t1'], blocked: true, comment: 'Waiting on legal' }
      },
      { path: 'task.setBlocked', input: { ids: ['t1'], blocked: false } }
    ])
  })

  it('a drag out of Blocked: the status write, the hub op, the order and the links', async () => {
    const { client, calls } = fakeHub(['task-actions'])
    await sendMovePlan(client, {
      taskId: 'a',
      update: { id: 'a', status: 'doing' },
      reorder: ['a'],
      blocked: false,
      clearBlockers: true
    })
    expect(calls).toEqual([
      { path: 'task.update', input: { id: 'a', status: 'doing' } },
      { path: 'task.setBlocked', input: { ids: ['a'], blocked: false } },
      { path: 'task.reorder', input: { taskIds: ['a'] } },
      { path: 'task.setBlockers', input: { taskId: 'a', blockerTaskIds: [] } }
    ])
  })
})

describe.each([
  ['an older hub (no task-actions)', []],
  ['a hub that cannot be asked', null]
] as const)('on %s: the same fields through task.update', (_name, features) => {
  const hub = () => fakeHub(features === null ? null : [...features])

  it('Acknowledge', async () => {
    const { client, calls } = hub()
    await acknowledgeTasks(client, ['t1'])
    await acknowledgeTasks(client, ['t1', 't2'])
    expect(calls).toEqual([
      { path: 'task.update', input: { id: 't1', acknowledged: true, needsAttention: false } },
      {
        path: 'task.updateMany',
        input: { ids: ['t1', 't2'], updates: { acknowledged: true, needsAttention: false } }
      }
    ])
  })

  it('Blocked', async () => {
    const { client, calls } = hub()
    await setTasksBlocked(client, ['t1'], { blocked: true, comment: null })
    await setTasksBlocked(client, ['t1'], { blocked: false })
    expect(calls).toEqual([
      { path: 'task.update', input: { id: 't1', isBlocked: true, blockedComment: null } },
      { path: 'task.update', input: { id: 't1', isBlocked: false, blockedComment: null } }
    ])
  })

  it('a drag into / out of Blocked: the flag in the move’s one task.update', async () => {
    const { client, calls } = hub()
    await sendMovePlan(client, {
      taskId: 'a',
      update: null,
      reorder: null,
      blocked: true,
      clearBlockers: false
    })
    await sendMovePlan(client, {
      taskId: 'a',
      update: { id: 'a', status: 'doing' },
      reorder: null,
      blocked: false,
      clearBlockers: true
    })
    expect(calls).toEqual([
      { path: 'task.update', input: { id: 'a', isBlocked: true } },
      {
        path: 'task.update',
        input: { id: 'a', status: 'doing', isBlocked: false, blockedComment: null }
      },
      { path: 'task.setBlockers', input: { taskId: 'a', blockerTaskIds: [] } }
    ])
  })
})
