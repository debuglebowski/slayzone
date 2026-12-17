// A move another client (`slay tasks move --hub`) starts is announced while its
// source hub is still at "lock" (stopping the tasks' agents). The app must not take
// it over before it waits at "export": doing so failed the move (resolveTarget
// refuses anything not at export) and the CLI saw only "The move is failed".
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TaskMove } from '@slayzone/task-contracts'

const calls: string[] = []
let moves: TaskMove[] = []
/** The source hub's list fails (down, or signed out: its calls fail at once). */
let listFails = false
const listContexts: unknown[] = []

const source = {
  taskMoves: {
    list: {
      query: async (_input: unknown, opts?: { context?: unknown }) => {
        listContexts.push(opts?.context)
        if (listFails) throw new Error('signed out of this hub; sign in again')
        return moves
      }
    },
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
  FAIL_WHILE_SIGNED_OUT: 'failWhileSignedOut',
  useHubOwnershipStore: { getState: () => ({}) }
}))

const { syncCrossHubMoves, useTaskMovesStore } = await import('./cross-hub-moves')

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
  listFails = false
  listContexts.length = 0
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

describe('syncCrossHubMoves: a hub that does not answer', () => {
  it("never waits on a hub signed out of, and keeps that hub's moves", async () => {
    moves = [move({ status: 'paused', runnerRequested: false })]
    await syncCrossHubMoves(['remote'], hubName)
    expect(useTaskMovesStore.getState().moves.m1).toBeDefined()
    listFails = true
    await syncCrossHubMoves(['remote'], hubName)
    expect(listContexts.at(-1)).toEqual({ failWhileSignedOut: true })
    expect(useTaskMovesStore.getState().moves.m1).toBeDefined()
    listFails = false
    moves = []
    await syncCrossHubMoves(['remote'], hubName)
    expect(useTaskMovesStore.getState().moves.m1).toBeUndefined()
  })
})

describe('syncCrossHubMoves: reading some hubs', () => {
  it("matches the target among every hub, and keeps the unread hubs' moves", async () => {
    moves = [move({ status: 'paused', runnerRequested: false })]
    await syncCrossHubMoves(['remote', 'local'], hubName)
    expect(useTaskMovesStore.getState().moves.m1).toBeDefined()
    // A push from "local" reads it alone: the move "remote" holds stays.
    moves = []
    await syncCrossHubMoves(['remote', 'local'], hubName, ['local'])
    expect(useTaskMovesStore.getState().moves.m1).toBeDefined()
    // A CLI move read from "remote" alone still finds its target, "local".
    moves = [move({ id: 'm2', step: 'export' })]
    await syncCrossHubMoves(['remote', 'local'], hubName, ['remote'])
    expect(calls).toContain('resolveTarget:p-local')
  })
})
