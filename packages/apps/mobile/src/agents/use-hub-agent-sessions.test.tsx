import { act, renderHook, waitFor } from '@testing-library/react-native'
import { trpcTest } from '../testing'
import { useHubAgentSessions } from './use-hub-agent-sessions'

type Emit = (data: unknown) => void

/** A hub whose pushes the test drives, and whose snapshot it can change. */
function hub(initial: { sessions?: unknown[]; hibernated?: string[]; features?: string[] } = {}) {
  const emitters: Record<string, Emit> = {}
  const snapshot = { sessions: initial.sessions ?? [], hibernated: initial.hibernated ?? [] }
  const calls = { sessionList: 0 }
  const sub =
    (name: string) =>
    (_input: unknown, emit: Emit): void => {
      emitters[name] = emit
    }
  const test = trpcTest({
    procedures: {
      'hub.describe': () => ({ features: initial.features ?? ['agent-waiting-on'] }),
      'pty.sessionList': () => {
        calls.sessionList++
        return snapshot.sessions
      },
      'taskTerminals.listHibernatedSessions': () => snapshot.hibernated
    },
    subscriptions: {
      'pty.onStateChange': sub('state'),
      'pty.onExit': sub('exit'),
      'pty.onBackgroundJobs': sub('jobs'),
      'pty.onHibernated': sub('hibernated'),
      'pty.onWaitingOn': sub('waiting')
    }
  })
  const emit = async (name: string, data: unknown) => {
    await act(async () => emitters[name](data))
  }
  const subscribed = (name: string): boolean => name in emitters
  return { ...test, snapshot, calls, emit, subscribed }
}

describe('useHubAgentSessions', () => {
  it("seeds from the hub's session list and its hibernated set", async () => {
    const h = hub({
      sessions: [
        { sessionId: 'a:a', state: 'running', kind: 'pty', backgroundJobs: 2 },
        { sessionId: 'c:c', state: 'idle', kind: 'chat' }
      ],
      hibernated: ['z:z']
    })
    const { result } = await renderHook(() => useHubAgentSessions(), { wrapper: h.wrapper })
    await waitFor(() => expect(result.current.loaded).toBe(true))
    expect(result.current.state.byId).toEqual({
      'a:a': 'running',
      'c:c': 'idle',
      'z:z': 'hibernated'
    })
    expect(result.current.state.workById).toEqual({ 'a:a': { jobs: 2 } })
    expect(result.current.error).toBeNull()
  })

  it('follows the pushes: state changes, exits, background jobs, hibernation', async () => {
    const h = hub({ sessions: [{ sessionId: 'a:a', state: 'running', kind: 'pty' }] })
    const { result } = await renderHook(() => useHubAgentSessions(), { wrapper: h.wrapper })
    await waitFor(() => expect(result.current.loaded).toBe(true))

    await h.emit('state', { sessionId: 'a:a', newState: 'idle', oldState: 'running' })
    expect(result.current.state.byId['a:a']).toBe('idle')
    await h.emit('jobs', { sessionId: 'a:a', count: 3, monitors: 1, subagents: 2 })
    expect(result.current.state.workById['a:a']).toEqual({ jobs: 3, monitors: 1, subagents: 2 })
    await h.emit('state', { sessionId: 'b:b', newState: 'starting', oldState: 'dead' })
    expect(result.current.state.byId['b:b']).toBe('starting')
    await h.emit('exit', { sessionId: 'a:a', exitCode: 0, errorCode: null })
    expect(result.current.state.byId['a:a']).toBe('dead')
    expect(result.current.state.workById['a:a']).toBeUndefined()
    await h.emit('hibernated', { sessionId: 'b:b' })
    expect(result.current.state.byId['b:b']).toBe('hibernated')
  })

  it('keeps what each session waits on the user for: snapshot, then pushes', async () => {
    const h = hub({
      sessions: [
        { sessionId: 'a:a', state: 'idle', kind: 'pty', awaitingUser: true },
        {
          sessionId: 'b:b',
          state: 'running',
          kind: 'pty',
          waitingOn: { permission: { toolName: 'Bash', since: 1 } }
        },
        // An older hub sends neither field: nothing waits.
        { sessionId: 'c:c', state: 'idle', kind: 'pty' }
      ]
    })
    const { result } = await renderHook(() => useHubAgentSessions(), {
      wrapper: h.wrapper
    })
    await waitFor(() => expect(result.current.loaded).toBe(true))
    expect(result.current.state.waitingById).toEqual({
      'a:a': { awaitingUser: true },
      'b:b': { waitingOn: { permission: { toolName: 'Bash', since: 1 } } }
    })

    // Each push is the session's full current value: an empty one clears it.
    await waitFor(() => expect(h.subscribed('waiting')).toBe(true))
    await h.emit('waiting', { sessionId: 'a:a' })
    expect(result.current.state.waitingById['a:a']).toBeUndefined()
    await h.emit('waiting', { sessionId: 'c:c', awaitingUser: true })
    expect(result.current.state.waitingById['c:c']).toEqual({
      awaitingUser: true
    })
  })

  it('never subscribes to waits on a hub without them (older than pty.onWaitingOn)', async () => {
    const h = hub({ sessions: [{ sessionId: 'a:a', state: 'idle', kind: 'pty' }], features: [] })
    const { result } = await renderHook(() => useHubAgentSessions(), { wrapper: h.wrapper })
    await waitFor(() => expect(result.current.loaded).toBe(true))
    await waitFor(() => expect(h.subscribed('state')).toBe(true))
    expect(h.subscribed('waiting')).toBe(false)
  })

  it('reports why the snapshot failed', async () => {
    const h = trpcTest({
      procedures: {
        'pty.sessionList': () => {
          throw new Error('hub requires authentication')
        },
        'taskTerminals.listHibernatedSessions': () => []
      },
      subscriptions: {
        'pty.onStateChange': () => undefined,
        'pty.onExit': () => undefined,
        'pty.onBackgroundJobs': () => undefined,
        'pty.onHibernated': () => undefined,
        'pty.onWaitingOn': () => undefined
      }
    })
    const { result } = await renderHook(() => useHubAgentSessions(), { wrapper: h.wrapper })
    await waitFor(() => expect(result.current.error).toBe('hub requires authentication'))
    expect(result.current.loaded).toBe(false)
  })
})
