// A move another client (`slay tasks move --hub`) starts is announced while its
// source hub is still at "lock" (stopping the tasks' agents). The app must not take
// it over before it waits at "export": doing so failed the move (resolveTarget
// refuses anything not at export) and the CLI saw only "The move is failed".
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TaskMove } from '@slayzone/task-contracts'

const calls: string[] = []
let moves: TaskMove[] = []

const source = {
  taskMoves: {
    list: { query: async () => moves },
    clearAction: { mutate: async () => undefined },
    fail: {
      mutate: async (input: { error: string }) => {
        calls.push(`fail:${input.error}`)
      }
    },
    resolveTarget: {
      mutate: async (input: { projectId: string }) => {
        calls.push(`resolveTarget:${input.projectId}`)
        return { ...moves[0], runnerRequested: false }
      }
    }
  }
}
const target = {
  taskMoves: { list: { query: async () => [] } },
  projects: { list: { query: async () => [{ id: 'p-local', name: 'SlayZone' }] } }
}

vi.mock('./trpc', () => ({
  getClientForHub: (id: string) => (id === 'remote' ? source : target)
}))
vi.mock('@slayzone/task/client', () => ({
  createTaskMoveSteps: () => ({}),
  // The drive itself is out of scope: record that it started.
  runTaskMove: async () => {
    calls.push('drive')
    return new Promise(() => undefined)
  }
}))
vi.mock('@slayzone/transport/client', () => ({
  useHubOwnershipStore: { getState: () => ({}) }
}))

const { syncCrossHubMoves } = await import('./cross-hub-moves')

const move = (over: Partial<TaskMove>): TaskMove =>
  ({
    id: 'm1',
    direction: 'out',
    status: 'running',
    step: 'lock',
    scope: 'task',
    mode: 'move',
    peerHubId: 'Local',
    targetProjectId: 'SlayZone',
    runnerRequested: true,
    runnerAction: null,
    updatedAt: Date.now(),
    ...over
  }) as TaskMove

const hubName = (id: string) => (id === 'local' ? 'Local' : 'Remote')

beforeEach(() => {
  calls.length = 0
})

describe('syncCrossHubMoves: a move requested from another client', () => {
  it('leaves it alone while the source hub is still at "lock"', async () => {
    moves = [move({ step: 'lock' })]
    await syncCrossHubMoves(['remote', 'local'], hubName)
    expect(calls).toEqual([])
  })

  it('takes it over once it waits at "export"', async () => {
    moves = [move({ step: 'export' })]
    await syncCrossHubMoves(['remote', 'local'], hubName)
    expect(calls).toContain('resolveTarget:p-local')
    expect(calls.some((c) => c.startsWith('fail:'))).toBe(false)
  })
})
