// @vitest-environment jsdom
// Pins useTaskTerminalSession's detected-conversation-id persist: one
// agentSessions.recordDetected per detected id (on the task's computer, robustness plan
// §9), never re-issued by re-renders — including the re-renders the mutation's own state
// changes cause. Uses the REAL TanStack useMutation (new result object every render, host
// re-render on every mutation state change), because that identity churn is exactly what
// turned a failing write into an endless retry loop.
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { Task } from '@slayzone/task-contracts'

const updateFn = vi.fn<(input: unknown) => Promise<Task>>()
const recordFn = vi.fn<(input: unknown) => Promise<{ ok: true }>>()
/** The main tab's current conversation as the computer answers it. */
let currentId: string | null = null
/** How the computer answers (default: at once with `currentId`). */
let answerCurrent: () => Promise<string | null> = async () => currentId
const sub = { subscriptionOptions: () => ({}) }
// The respawn subscription hands its onData to useSubscription — capture it so a
// test can fire a `pty:respawn-suggested` at the hook.
let respawnSuggested: ((ev: { taskId: string }) => Promise<void>) | null = null
const respawnSub = {
  subscriptionOptions: (_: unknown, opts: { onData: typeof respawnSuggested }) => ({
    respawn: opts.onData
  })
}
type MoveAnswer = { status: 'none' } | { status: 'ready' | 'pending'; from: string; to: string }
let moveAnswer: MoveAnswer = { status: 'none' }
let hubMoves = true
// The folder-move subscription's onData (`pty.onMoveReady`).
let moveReady: ((data: { sessionId: string; to: string }) => void) | null = null
const moveReadySub = {
  subscriptionOptions: (_: unknown, opts: { onData: NonNullable<typeof moveReady> }) => ({
    moveReady: opts.onData
  })
}
const trpcClient = {
  chat: {
    restart: { mutate: vi.fn(async () => undefined) },
    continueInChat: { mutate: vi.fn(async () => undefined) },
    continueInTerminal: { mutate: vi.fn(async () => undefined) }
  },
  pty: {
    exists: { query: vi.fn(async () => false) },
    kill: { mutate: vi.fn(async () => undefined) },
    requestMove: {
      mutate: vi.fn(async (_: { sessionId: string; cwd: string; now?: boolean }) => moveAnswer)
    }
  },
  task: { resetConversation: { mutate: vi.fn(async () => ({}) as Task) } }
}
const trpc = {
  task: {
    update: { mutationOptions: () => ({ mutationFn: (input: unknown) => updateFn(input) }) }
  },
  agentSessions: {
    current: {
      queryOptions: (input: unknown, opts: object) => ({
        queryKey: ['agentSessions.current', input],
        queryFn: () => answerCurrent(),
        ...opts
      })
    },
    recordDetected: {
      mutationOptions: () => ({ mutationFn: (input: unknown) => recordFn(input) })
    },
    onChanged: sub
  },
  menu: { onSyncSessionId: sub },
  pty: { onRespawnSuggested: respawnSub, onEnsureAlive: sub, onMoveReady: moveReadySub }
}
// The domain's typed view (`../trpc`) re-exports the runtime; point it at this mock.
vi.mock('../trpc', async () => await import('@slayzone/transport/client'))
vi.mock('@slayzone/transport/client', () => ({
  useTRPC: () => trpc,
  useTRPCClient: () => trpcClient,
  // 'agent-folder-move' (pty.requestMove / onMoveReady): false = an older hub.
  useHubHasFeature: () => hubMoves,
  useSubscription: (opts: { respawn?: typeof respawnSuggested; moveReady?: typeof moveReady }) => {
    if (opts.respawn) respawnSuggested = opts.respawn
    if (opts.moveReady) moveReady = opts.moveReady
  },
  // This device's client host (the sync-session-id menu event): inert here.
  useClientHostEvent: () => undefined
}))
vi.mock('@slayzone/terminal', () => ({ markSkipCache: vi.fn() }))
vi.mock('@slayzone/task-terminals', () => ({ markForceStart: vi.fn(), requestAgentStart: vi.fn() }))
vi.mock('@slayzone/ui', async (importOriginal) => ({
  useStableCallback: (await importOriginal<typeof import('@slayzone/ui')>()).useStableCallback
}))

const { useTaskTerminalSession } = await import('./useTaskTerminalSession')

// codex has a session-id discovery command, so detected ids are persisted.
const task = (conversationId: string | null = null): Task => {
  currentId = conversationId
  return { id: 't1', agent_id: 'codex', provider_config: {} } as unknown as Task
}

const getMainSessionId = (id: string): string => `${id}:main`
const settle = (): Promise<void> => act(() => new Promise<void>((r) => setTimeout(r, 100)))

afterEach(() => {
  cleanup()
  updateFn.mockReset()
  recordFn.mockReset()
  currentId = null
  hubMoves = true
  answerCurrent = async () => currentId
  respawnSuggested = null
  moveAnswer = { status: 'none' }
  moveReady = null
  vi.clearAllMocks()
})

function setup(initial: Task) {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } }
  })
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const onTaskUpdated = vi.fn()
  const resetTaskState = vi.fn()
  const setTerminalKey = vi.fn()
  let detect: (id: string) => void = () => {}
  const subscribeSessionDetected = (_sid: string, cb: (id: string) => void) => {
    detect = cb
    return () => {}
  }
  const hook = renderHook(
    ({ t, cwd = '/tmp/repo' }: { t: Task; cwd?: string }) =>
      useTaskTerminalSession({
        task: t,
        onTaskUpdated,
        shortcutActive: false,
        getMainSessionId,
        resetTaskState,
        subscribeSessionDetected,
        setTerminalKey,
        agentCwd: cwd
      }),
    { initialProps: { t: initial } as { t: Task; cwd?: string }, wrapper }
  )
  return {
    ...hook,
    onTaskUpdated,
    resetTaskState,
    setTerminalKey,
    detect: (id: string) => act(() => detect(id))
  }
}

describe('useTaskTerminalSession — restart routing', () => {
  it.each(['codex-chat', 'claude-chat'] as const)(
    'restarts %s without touching the PTY or conversation',
    async (mode) => {
      const initial = {
        ...task(),
        agent_id: mode,
        provider_config: { [mode]: { flags: '--verbose' } }
      } as Task
      const { result, resetTaskState, setTerminalKey, onTaskUpdated } = setup(initial)

      await act(async () => result.current.handleRestartTerminal())

      expect(trpcClient.chat.restart.mutate).toHaveBeenCalledExactlyOnceWith({
        tabId: initial.id,
        taskId: initial.id,
        mode,
        cwd: '/tmp/repo',
        providerFlagsOverride: '--verbose'
      })
      expect(trpcClient.pty.kill.mutate).not.toHaveBeenCalled()
      expect(resetTaskState).not.toHaveBeenCalled()
      expect(setTerminalKey).not.toHaveBeenCalled()
      expect(trpcClient.task.resetConversation.mutate).not.toHaveBeenCalled()
      expect(onTaskUpdated).not.toHaveBeenCalled()
    }
  )

  it('still kills and remounts a terminal agent', async () => {
    const { result, resetTaskState, setTerminalKey } = setup(task('existing-session'))

    await act(async () => result.current.handleRestartTerminal())

    expect(trpcClient.pty.kill.mutate).toHaveBeenCalledExactlyOnceWith({ sessionId: 't1:main' })
    expect(resetTaskState).toHaveBeenCalledWith('t1:main')
    expect(setTerminalKey).toHaveBeenCalledOnce()
    expect(trpcClient.chat.restart.mutate).not.toHaveBeenCalled()
    expect(trpcClient.task.resetConversation.mutate).not.toHaveBeenCalled()
  })
})

describe('useTaskTerminalSession — chat ↔ terminal hand-off', () => {
  // The stored mode replaces the pane (its key has the mode, `TerminalSplitGroup`); a
  // remount on top of it started the agent a second time, killing the first.
  it.each(['claude-chat', 'claude-code'] as const)(
    '%s: stores the partner mode and remounts nothing itself',
    async (mode) => {
      const { result, setTerminalKey, onTaskUpdated } = setup({ ...task(), agent_id: mode } as Task)
      const updated = { id: 't1' } as Task
      updateFn.mockResolvedValue(updated)

      await act(async () => result.current.handleHandoff())

      expect(updateFn).toHaveBeenCalledExactlyOnceWith({
        id: 't1',
        agentId: mode === 'claude-chat' ? 'claude-code' : 'claude-chat'
      })
      expect(onTaskUpdated).toHaveBeenCalledWith(updated)
      expect(setTerminalKey).not.toHaveBeenCalled()
    }
  )
})

describe('useTaskTerminalSession — detected conversation id persist', () => {
  it('a failing write is not retried by re-renders; a new task object retries once', async () => {
    recordFn.mockRejectedValue(new Error('computer offline'))
    const first = task()
    const { rerender, detect } = setup(first)
    detect('sess-1')
    await settle()
    expect(recordFn).toHaveBeenCalledTimes(1)
    expect(recordFn).toHaveBeenCalledWith({
      taskId: 't1',
      agentId: 'codex',
      conversationId: 'sess-1'
    })
    expect(updateFn).not.toHaveBeenCalled()

    // A parent re-render with the same task: no retry.
    rerender({ t: first })
    await settle()
    expect(recordFn).toHaveBeenCalledTimes(1)

    // A board refetch (fresh task object) is the transient-failure retry — once.
    rerender({ t: task() })
    await settle()
    expect(recordFn).toHaveBeenCalledTimes(2)
  })

  it('a successful write fires once and clears the detected id', async () => {
    recordFn.mockResolvedValue({ ok: true })
    const { result, rerender, detect } = setup(task())
    detect('sess-1')
    expect(result.current.detectedSessionId).toBe('sess-1')
    await settle()
    expect(recordFn).toHaveBeenCalledTimes(1)
    expect(result.current.detectedSessionId).toBeNull()

    rerender({ t: task('sess-1') })
    await settle()
    expect(recordFn).toHaveBeenCalledTimes(1)
  })

  it('re-renders while the write is in flight do not issue a second write', async () => {
    let resolve: (v: { ok: true }) => void = () => {}
    recordFn.mockImplementation(() => new Promise<{ ok: true }>((r) => (resolve = r)))
    const { rerender, detect } = setup(task())
    detect('sess-1')
    rerender({ t: task() })
    rerender({ t: task() })
    await settle()
    expect(recordFn).toHaveBeenCalledTimes(1)
    await act(async () => resolve({ ok: true }))
    expect(recordFn).toHaveBeenCalledTimes(1)
  })
})

describe('useTaskTerminalSession — revive (task leaves a terminal status)', () => {
  // A task owns its conversation: a revive restarts the agent on it (`--resume`),
  // never resets it — however long the task sat done. Starting fresh is only ever
  // the user's explicit "Start fresh".
  it('restarts on the current conversation, never resets it', async () => {
    setup(task('sess-1'))
    expect(respawnSuggested).not.toBeNull()
    await act(async () => respawnSuggested?.({ taskId: 't1' }))
    await settle()
    expect(trpcClient.pty.kill.mutate).toHaveBeenCalled()
    expect(trpcClient.task.resetConversation.mutate).not.toHaveBeenCalled()
  })
})

describe('useTaskTerminalSession — S8: an unknown current session is not "no session"', () => {
  /** The computer's answer, held until the test releases it. */
  function heldAnswer() {
    let release: (v: string | null) => void = () => {}
    let fail: (e: Error) => void = () => {}
    answerCurrent = () =>
      new Promise<string | null>((resolve, reject) => {
        release = resolve
        fail = reject
      })
    return { release: (v: string | null) => release(v), fail: (e: Error) => fail(e) }
  }

  it('no banner while the answer is loading; shown once the computer answers "none"', async () => {
    const held = heldAnswer()
    const { result } = setup(task())
    await settle()
    expect(result.current.showSessionBanner).toBe(false)
    await act(async () => held.release(null))
    await settle()
    expect(result.current.showSessionBanner).toBe(true)
  })

  it('no banner while the computer is offline (the read failed)', async () => {
    const held = heldAnswer()
    const { result } = setup(task())
    await act(async () => held.fail(new Error('PRECONDITION_FAILED: computer offline')))
    await settle()
    expect(result.current.showSessionBanner).toBe(false)
  })

  it('"resume won\'t work" (no detection possible) waits for the answer too', async () => {
    const held = heldAnswer()
    const { result } = setup({ ...task(), agent_id: 'cursor-agent' } as Task)
    await settle()
    expect(result.current.showUnavailableBanner).toBe(false)
    await act(async () => held.release(null))
    await settle()
    expect(result.current.showUnavailableBanner).toBe(true)
  })

  it('a /status detection before the answer is not recorded when it IS the current id', async () => {
    recordFn.mockResolvedValue({ ok: true })
    const held = heldAnswer()
    const { result, detect } = setup(task())
    detect('sess-current')
    await settle()
    expect(recordFn).not.toHaveBeenCalled()
    await act(async () => held.release('sess-current'))
    await settle()
    expect(recordFn).not.toHaveBeenCalled()
    expect(result.current.detectedSessionId).toBeNull()
  })

  it('a /status detection before the answer IS recorded once the answer shows it is new', async () => {
    recordFn.mockResolvedValue({ ok: true })
    const held = heldAnswer()
    const { detect } = setup(task())
    detect('sess-new')
    await settle()
    expect(recordFn).not.toHaveBeenCalled()
    await act(async () => held.release('sess-old'))
    await settle()
    expect(recordFn).toHaveBeenCalledExactlyOnceWith({
      taskId: 't1',
      agentId: 'codex',
      conversationId: 'sess-new'
    })
  })
})

describe('useTaskTerminalSession — folder move (worktree linked under a running agent)', () => {
  const MOVE = { from: '/tmp/old', to: '/tmp/repo' }

  // The restart's own 100 ms timer starts after the async kill. A 100 ms sleep can win that race.
  async function expectRestart(setTerminalKey: ReturnType<typeof setup>['setTerminalKey']) {
    await waitFor(() => expect(setTerminalKey).toHaveBeenCalledOnce())
    expect(trpcClient.pty.kill.mutate).toHaveBeenCalledWith({ sessionId: 't1:main' })
  }

  it('asks the hub to run the main agent in the task folder', async () => {
    setup(task())
    await settle()
    expect(trpcClient.pty.requestMove.mutate).toHaveBeenCalledWith({
      sessionId: 't1:main',
      cwd: '/tmp/repo'
    })
    expect(trpcClient.pty.kill.mutate).not.toHaveBeenCalled()
  })

  it('a quiet agent restarts in the new folder at once', async () => {
    moveAnswer = { status: 'ready', ...MOVE }
    const { setTerminalKey } = setup(task())
    await expectRestart(setTerminalKey)
  })

  it('a busy agent keeps working: the move waits, then restarts on move-ready', async () => {
    moveAnswer = { status: 'pending', ...MOVE }
    const { result, setTerminalKey } = setup(task())
    await waitFor(() => expect(result.current.folderMove.move).toEqual(MOVE))
    expect(trpcClient.pty.kill.mutate).not.toHaveBeenCalled()
    // Another session's move is not this one's.
    act(() => moveReady?.({ sessionId: 'other:main', to: '/x' }))
    await settle()
    expect(trpcClient.pty.kill.mutate).not.toHaveBeenCalled()
    act(() => moveReady?.({ sessionId: 't1:main', to: '/tmp/repo' }))
    await expectRestart(setTerminalKey)
    expect(result.current.folderMove.move).toBeNull()
  })

  it('Move now restarts at once', async () => {
    moveAnswer = { status: 'pending', ...MOVE }
    const { result, setTerminalKey } = setup(task())
    await waitFor(() => expect(result.current.folderMove.move).toEqual(MOVE))
    moveAnswer = { status: 'ready', ...MOVE }
    await act(() => result.current.folderMove.moveNow())
    await expectRestart(setTerminalKey)
    expect(trpcClient.pty.requestMove.mutate).toHaveBeenLastCalledWith({
      sessionId: 't1:main',
      cwd: '/tmp/repo',
      now: true
    })
  })

  it('an older hub (no agent-folder-move): restarts at once on a folder change, as before', async () => {
    hubMoves = false
    const { rerender, setTerminalKey } = setup(task())
    await settle()
    // Mounting in the folder it runs in is no move.
    expect(trpcClient.pty.kill.mutate).not.toHaveBeenCalled()
    rerender({ t: task(), cwd: '/tmp/wt' })
    await expectRestart(setTerminalKey)
    expect(trpcClient.pty.requestMove.mutate).not.toHaveBeenCalled()
  })

  it('a chat main agent is left to the chat (it moves itself)', async () => {
    moveAnswer = { status: 'ready', ...MOVE }
    setup({ ...task(), agent_id: 'claude-chat' } as Task)
    await settle()
    expect(trpcClient.pty.requestMove.mutate).not.toHaveBeenCalled()
  })
})
