// @vitest-environment jsdom
// Pins useChatLifecycle: the "session ended" display flag, the one-shot startup
// decision (open-time state, startup mode, shown gate), reset / restart, the
// queue clear on session end, and the inFlight diagnostics that never escalate.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import type { ChatTimelineState } from '@slayzone/terminal/client'
import type { ChatActions } from './autocomplete/types'

interface Deferred<T> {
  promise: Promise<T>
  resolve: (v: T) => void
  reject: (e: unknown) => void
}
const deferred = <T,>(): Deferred<T> => {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

type SettingsGet = (input: { key: string }) => Promise<string | null>
type SettingsEffective = (input: {
  key: string
  taskId: string
}) => Promise<{ value: string | null }>
type RecordClientEvent = (input: Record<string, unknown>) => Promise<unknown>
type AvailabilityQuery = (input: { tabId: string }) => Promise<{ state: string }>

const m = vi.hoisted(() => {
  const settingsGet = vi.fn<SettingsGet>()
  const settingsEffective = vi.fn<SettingsEffective>()
  const recordClientEvent = vi.fn<RecordClientEvent>()
  const availability = vi.fn<AvailabilityQuery>()
  return {
    availability,
    hubAllows: vi.fn<(client: unknown, path: string) => Promise<boolean>>(),
    settingsGet,
    settingsEffective,
    recordClientEvent,
    toast: vi.fn(),
    // One identity for the hook's lifetime, like the real client. The procedures
    // are swappable: a leak test installs a plain function (see `leakable`).
    client: {
      settings: {
        get: { query: settingsGet as SettingsGet },
        effective: { query: settingsEffective as SettingsEffective }
      },
      chat: { availability: { query: availability as AvailabilityQuery } },
      diagnostics: { recordClientEvent: { mutate: recordClientEvent as RecordClientEvent } }
    }
  }
})

vi.mock('../trpc', () => ({ useTRPCClient: () => m.client }))
vi.mock('@slayzone/ui', () => ({ toast: m.toast }))
vi.mock('@slayzone/transport/client', async () => ({
  readPrimedOr: (
    await vi.importActual<typeof import('@slayzone/transport/client')>('@slayzone/transport/client')
  ).readPrimedOr,
  hubAllows: m.hubAllows
}))

import { useChatLifecycle, type UseChatLifecycleOpts } from './useChatLifecycle'
import { chatsLoadingCount } from './chat-loading'

const TARGET = {
  tabId: 'tab1',
  taskId: 'task1',
  mode: 'claude-chat',
  cwd: '/repo',
  providerFlagsOverride: null
}

/** The timeline fields the hook reads; the rest of the reducer state is irrelevant here. */
const timelineState = (over: Partial<ChatTimelineState> = {}): ChatTimelineState =>
  ({
    timeline: [],
    sessionId: 'sess1',
    sessionEnded: false,
    notStarted: false,
    userMessagesSent: 0,
    resultCount: 0,
    ...over
  }) as ChatTimelineState

const makeChatApi = () => ({
  kill: vi.fn<ChatActions['kill']>(() => Promise.resolve()),
  remove: vi.fn<ChatActions['remove']>(() => Promise.resolve()),
  reset: vi.fn<ChatActions['reset']>(() => Promise.resolve()),
  hydrate: vi.fn<ChatActions['hydrate']>(() => Promise.resolve()),
  start: vi.fn<ChatActions['start']>(() => Promise.resolve()),
  restart: vi.fn<ChatActions['restart']>(() => Promise.resolve()),
  send: vi.fn<ChatActions['send']>(() => Promise.resolve({ id: 'm', state: 'queued' })),
  interrupt: vi.fn<ChatActions['interrupt']>(() => Promise.resolve())
})

function setup(over: Partial<UseChatLifecycleOpts> = {}) {
  const chatApi = makeChatApi()
  const resetTimeline = vi.fn()
  const setDraft = vi.fn()
  const clearQueue = vi.fn(() => Promise.resolve())
  const props: UseChatLifecycleOpts = {
    tabId: TARGET.tabId,
    taskId: TARGET.taskId,
    mode: TARGET.mode,
    cwd: TARGET.cwd,
    chatApi,
    inFlight: false,
    hydrating: false,
    state: timelineState(),
    resetTimeline,
    setDraft,
    clearQueue,
    ...over
  }
  const hook = renderHook((p: UseChatLifecycleOpts) => useChatLifecycle(p), {
    initialProps: props
  })
  const update = (next: Partial<UseChatLifecycleOpts>) => hook.rerender({ ...props, ...next })
  return { ...hook, props, update, chatApi, resetTimeline, setDraft, clearQueue }
}

/** Let the settings read (and the state updates it triggers) land. */
const flush = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0))
  })

/**
 * A plain function that records its calls and rejects. Leak tests need it instead
 * of a vi.fn: a spy attaches its own rejection handler to every promise it returns
 * (for `mock.settledResults`), which marks the rejection handled and hides a leak.
 */
function leakable<A>(message: string) {
  const calls: A[] = []
  const fn = (input: A): Promise<never> => {
    calls.push(input)
    return Promise.reject(new Error(message))
  }
  return { calls, fn }
}

/**
 * Runs `fn` with the worker's own unhandled-rejection listeners swapped for a
 * recorder, so a leaked rejection is an assertion here instead of a run error.
 */
async function unhandledRejectionsDuring(fn: () => Promise<void>): Promise<unknown[]> {
  const seen: unknown[] = []
  const saved = process.listeners('unhandledRejection')
  const record = (reason: unknown) => {
    seen.push(reason)
  }
  process.removeAllListeners('unhandledRejection')
  process.on('unhandledRejection', record)
  try {
    await fn()
    await new Promise((r) => setTimeout(r, 10))
  } finally {
    process.off('unhandledRejection', record)
    for (const listener of saved) process.on('unhandledRejection', listener)
  }
  return seen
}

beforeEach(() => {
  m.hubAllows.mockReset().mockResolvedValue(true)
  m.settingsEffective.mockReset().mockResolvedValue({ value: 'auto' })
  m.settingsGet.mockReset().mockResolvedValue('auto')
  m.recordClientEvent.mockReset().mockResolvedValue(undefined)
  m.toast.mockReset()
  m.availability.mockReset().mockResolvedValue({ state: 'ready' })
  m.client.settings.effective.query = m.settingsEffective
  m.client.settings.get.query = m.settingsGet
  m.client.diagnostics.recordClientEvent.mutate = m.recordClientEvent
})
afterEach(cleanup)

describe('useChatLifecycle displaySessionEnded', () => {
  it('shows a session that ran and ended', () => {
    const { result } = setup({ state: timelineState({ sessionEnded: true }) })
    expect(result.current.displaySessionEnded).toBe(true)
  })

  it('hides it while no subprocess has started yet', () => {
    const { result } = setup({ state: timelineState({ sessionEnded: true, notStarted: true }) })
    expect(result.current.displaySessionEnded).toBe(false)
  })

  it('hides it while a reset is in flight', async () => {
    const { result, chatApi } = setup({ state: timelineState({ sessionEnded: true }) })
    const reset = deferred<unknown>()
    chatApi.reset.mockReturnValueOnce(reset.promise)
    let done!: Promise<void>
    act(() => {
      done = result.current.handleReset()
    })
    expect(result.current.displaySessionEnded).toBe(false)
    await act(async () => {
      reset.resolve(undefined)
      await done
    })
    expect(result.current.displaySessionEnded).toBe(true)
  })

  it('hides it while a restart is in flight', async () => {
    const { result, chatApi } = setup({ state: timelineState({ sessionEnded: true }) })
    const start = deferred<unknown>()
    chatApi.start.mockReturnValueOnce(start.promise)
    let done!: Promise<void>
    act(() => {
      done = result.current.handleRestart()
    })
    expect(result.current.displaySessionEnded).toBe(false)
    await act(async () => {
      start.resolve(undefined)
      await done
    })
    expect(result.current.displaySessionEnded).toBe(true)
  })
})

describe('useChatLifecycle startup (non-main tab)', () => {
  it('prefetch neither starts the agent nor clears its queue before selection', async () => {
    const { chatApi, clearQueue, update } = setup({
      agentState: 'running',
      shown: false,
      prefetchOnly: true,
      state: timelineState({ sessionEnded: true })
    })
    await flush()
    expect(chatApi.start).not.toHaveBeenCalled()
    expect(clearQueue).not.toHaveBeenCalled()
    update({ prefetchOnly: false, shown: true })
    await flush()
    expect(chatApi.start).toHaveBeenCalledOnce()
    expect(chatApi.start).toHaveBeenCalledWith({ ...TARGET, reason: 'user' })
    expect(clearQueue).toHaveBeenCalledOnce()
  })

  it('restores an agent that was running', async () => {
    const { chatApi } = setup({ agentState: 'running', shown: false })
    await flush()
    expect(chatApi.start).toHaveBeenCalledTimes(1)
    // A restore: the computer starts these a few at a time (background lane).
    expect(chatApi.start).toHaveBeenCalledWith({ ...TARGET, reason: 'restore' })
  })

  it('leaves a stopped agent for the user to start (the default state)', async () => {
    const { chatApi } = setup()
    await flush()
    expect(m.settingsEffective).toHaveBeenCalledTimes(1)
    expect(chatApi.start).not.toHaveBeenCalled()
  })

  it('leaves a new agent alone even under instant startup', async () => {
    m.settingsEffective.mockResolvedValue({ value: 'instant' })
    const { chatApi } = setup({ agentState: 'new' })
    await flush()
    expect(chatApi.start).not.toHaveBeenCalled()
  })

  it('restores a running agent even under manual startup', async () => {
    m.settingsEffective.mockResolvedValue({ value: 'manual' })
    const { chatApi } = setup({ agentState: 'running' })
    await flush()
    expect(chatApi.start).toHaveBeenCalledTimes(1)
  })

  it('passes the provider flags override through', async () => {
    const { chatApi } = setup({
      agentState: 'running',
      providerFlagsOverride: '--verbose',
      shown: false
    })
    await flush()
    expect(chatApi.start).toHaveBeenCalledWith({
      ...TARGET,
      providerFlagsOverride: '--verbose',
      reason: 'restore'
    })
  })
})

describe('useChatLifecycle startup decision', () => {
  it.each([false, true])(
    'skips auto-start when scope denies chat.start (main: %s)',
    async (isMain) => {
      m.hubAllows.mockResolvedValue(false)
      m.settingsEffective.mockResolvedValue({ value: 'instant' })
      const { chatApi } = setup({ isMain, agentState: 'running' })
      await flush()
      expect(m.hubAllows).toHaveBeenCalledWith(m.client, 'chat.start')
      expect(chatApi.start).not.toHaveBeenCalled()
      expect(chatsLoadingCount()).toBe(0)
      expect(m.toast).not.toHaveBeenCalled()
    }
  )

  it('waits for scope discovery before auto-starting', async () => {
    const allowed = deferred<boolean>()
    m.hubAllows.mockReturnValue(allowed.promise)
    const { chatApi } = setup({ agentState: 'running' })
    await flush()
    expect(chatApi.start).not.toHaveBeenCalled()
    expect(chatsLoadingCount()).toBe(1)
    await act(async () => allowed.resolve(true))
    await flush()
    expect(chatApi.start).toHaveBeenCalledTimes(1)
  })

  it('reads the startup setting by its key', async () => {
    setup()
    await flush()
    expect(m.settingsEffective).toHaveBeenCalledWith({
      key: 'terminal_agent_startup',
      taskId: 'task1'
    })
  })

  it('falls back to the hub-wide setting on a hub without project overrides', async () => {
    // An older hub has no `settings.effective` procedure: the call rejects.
    m.settingsEffective.mockRejectedValue(new Error('No procedure found'))
    m.settingsGet.mockResolvedValue('instant')
    const { chatApi } = setup({ isMain: true, agentState: 'stopped', shown: true })
    await flush()
    expect(m.settingsGet).toHaveBeenCalledWith({ key: 'terminal_agent_startup' })
    expect(chatApi.start).toHaveBeenCalledTimes(1)
  })

  it('waits for hydration before deciding', async () => {
    const { chatApi, update } = setup({ agentState: 'running', hydrating: true })
    await flush()
    expect(m.settingsEffective).not.toHaveBeenCalled()
    expect(chatApi.start).not.toHaveBeenCalled()
    update({ hydrating: false })
    await flush()
    expect(chatApi.start).toHaveBeenCalledTimes(1)
  })

  it('decides once per mount, even when hydration runs again', async () => {
    const { update } = setup({ agentState: 'running' })
    await flush()
    update({ hydrating: true })
    update({ hydrating: false })
    await flush()
    expect(m.settingsEffective).toHaveBeenCalledTimes(1)
  })

  it('starts once, even when chatApi changes identity', async () => {
    const { chatApi, update } = setup({ agentState: 'running' })
    await flush()
    const nextApi = makeChatApi()
    update({ chatApi: nextApi })
    await flush()
    expect(chatApi.start).toHaveBeenCalledTimes(1)
    expect(nextApi.start).not.toHaveBeenCalled()
  })

  it('decides against the state the tab opened with', async () => {
    const { chatApi, update } = setup({ agentState: 'stopped', hydrating: true })
    // The agent's state moved on before hydration settled.
    update({ agentState: 'running', hydrating: false })
    await flush()
    expect(chatApi.start).not.toHaveBeenCalled()
  })

  it('keeps the chat lazy when the setting read fails', async () => {
    // Both reads fail: the project-scoped one, then the hub-wide fallback.
    const effective = leakable<{ key: string; taskId: string }>('hub down')
    const settings = leakable<{ key: string }>('hub down')
    m.client.settings.effective.query = effective.fn
    m.client.settings.get.query = settings.fn
    let chatApi!: ReturnType<typeof makeChatApi>
    const leaked = await unhandledRejectionsDuring(async () => {
      chatApi = setup({ agentState: 'running', isMain: true }).chatApi
      await flush()
    })
    expect(effective.calls).toHaveLength(1)
    expect(settings.calls).toHaveLength(1)
    expect(leaked).toEqual([])
    expect(chatApi.start).not.toHaveBeenCalled()
  })

  it('does not leave a failed auto-start as an unhandled rejection', async () => {
    const start = leakable<Parameters<ChatActions['start']>[0]>('spawn failed')
    const chatApi: ChatActions = { ...makeChatApi(), start: start.fn }
    const leaked = await unhandledRejectionsDuring(async () => {
      setup({ agentState: 'running', chatApi, shown: false })
      await flush()
    })
    expect(start.calls).toEqual([{ ...TARGET, reason: 'restore' }])
    expect(leaked).toEqual([])
    expect(m.toast).toHaveBeenCalledWith("Couldn't start the agent: spawn failed")
  })
})

describe('useChatLifecycle startup (main tab)', () => {
  it('auto: restores a running agent even off screen', async () => {
    const { chatApi } = setup({ isMain: true, agentState: 'running', shown: false })
    await flush()
    expect(chatApi.start).toHaveBeenCalledTimes(1)
  })

  it('auto: starts a new task at once', async () => {
    const { chatApi } = setup({ isMain: true, agentState: 'new' })
    await flush()
    expect(chatApi.start).toHaveBeenCalledTimes(1)
  })

  it('auto: leaves a stopped agent for the Start gate', async () => {
    const { chatApi } = setup({ isMain: true, agentState: 'stopped' })
    await flush()
    expect(chatApi.start).not.toHaveBeenCalled()
  })

  it('falls back to auto when the setting is unset', async () => {
    m.settingsEffective.mockResolvedValue({ value: null })
    const { chatApi } = setup({ isMain: true, agentState: 'new' })
    await flush()
    expect(chatApi.start).toHaveBeenCalledTimes(1)
  })

  it('manual: never starts, even a running agent on screen', async () => {
    m.settingsEffective.mockResolvedValue({ value: 'manual' })
    const { chatApi } = setup({ isMain: true, agentState: 'running', shown: true })
    await flush()
    expect(chatApi.start).not.toHaveBeenCalled()
  })

  it('instant: starts a stopped agent that is on screen', async () => {
    m.settingsEffective.mockResolvedValue({ value: 'instant' })
    const { chatApi } = setup({ isMain: true, agentState: 'stopped', shown: true })
    await flush()
    expect(chatApi.start).toHaveBeenCalledTimes(1)
  })

  it('instant: waits off screen until the task is shown', async () => {
    m.settingsEffective.mockResolvedValue({ value: 'instant' })
    const { chatApi, update } = setup({ isMain: true, agentState: 'auto_stopped', shown: false })
    await flush()
    expect(chatApi.start).not.toHaveBeenCalled()
    update({ shown: true })
    expect(chatApi.start).toHaveBeenCalledTimes(1)
    // Started because the user is looking at it.
    expect(chatApi.start).toHaveBeenCalledWith({ ...TARGET, reason: 'user' })
  })

  it('instant: starts only once across show / hide', async () => {
    m.settingsEffective.mockResolvedValue({ value: 'instant' })
    const { chatApi, update } = setup({ isMain: true, agentState: 'stopped', shown: false })
    await flush()
    update({ shown: true })
    update({ shown: false })
    update({ shown: true })
    expect(chatApi.start).toHaveBeenCalledTimes(1)
  })

  it('temporary task: always starts, even under manual', async () => {
    m.settingsEffective.mockResolvedValue({ value: 'manual' })
    const { chatApi } = setup({
      isMain: true,
      isTemporary: true,
      agentState: 'stopped',
      shown: false
    })
    await flush()
    expect(chatApi.start).toHaveBeenCalledTimes(1)
  })
})

describe('useChatLifecycle loading (startup card)', () => {
  it('counts as loading until its agent is asked to start', async () => {
    const { chatApi, update } = setup({ agentState: 'running', hydrating: true })
    expect(chatsLoadingCount()).toBe(1)
    update({ hydrating: false })
    await flush()
    expect(chatApi.start).toHaveBeenCalledTimes(1)
    expect(chatsLoadingCount()).toBe(0)
  })

  it('stops counting once it decides not to start', async () => {
    setup({ agentState: 'stopped' })
    expect(chatsLoadingCount()).toBe(1)
    await flush()
    expect(chatsLoadingCount()).toBe(0)
  })

  it('stops counting once it decides to wait until shown', async () => {
    m.settingsEffective.mockResolvedValue({ value: 'instant' })
    setup({ isMain: true, agentState: 'stopped', shown: false })
    await flush()
    expect(chatsLoadingCount()).toBe(0)
  })

  it('stops counting when the setting read fails', async () => {
    m.settingsEffective.mockRejectedValue(new Error('hub down'))
    m.settingsGet.mockRejectedValue(new Error('hub down'))
    setup({ agentState: 'running' })
    await flush()
    expect(chatsLoadingCount()).toBe(0)
  })

  it('does not count while its history failed to load', () => {
    const { update } = setup({ agentState: 'running', hydrating: true, loadFailed: true })
    expect(chatsLoadingCount()).toBe(0)
    // A retry loads it again.
    update({ loadFailed: false })
    expect(chatsLoadingCount()).toBe(1)
  })

  it('stops counting when the chat unmounts (tab closed)', () => {
    const { unmount } = setup({ agentState: 'running', hydrating: true })
    expect(chatsLoadingCount()).toBe(1)
    unmount()
    expect(chatsLoadingCount()).toBe(0)
  })
})

describe('useChatLifecycle handleRestart', () => {
  it('replaces the process for the tab', async () => {
    const { result, chatApi } = setup({ providerFlagsOverride: '--verbose' })
    await act(() => result.current.handleRestart())
    expect(chatApi.restart).toHaveBeenCalledWith({ ...TARGET, providerFlagsOverride: '--verbose' })
  })

  it('flags restarting until the start settles', async () => {
    const { result, chatApi } = setup()
    const start = deferred<unknown>()
    chatApi.restart.mockReturnValueOnce(start.promise)
    let done!: Promise<void>
    act(() => {
      done = result.current.handleRestart()
    })
    expect(result.current.restarting).toBe(true)
    await act(async () => {
      start.resolve(undefined)
      await done
    })
    expect(result.current.restarting).toBe(false)
  })

  it('ignores a second restart while one is in flight', async () => {
    const { result, chatApi } = setup()
    chatApi.restart.mockReturnValueOnce(new Promise(() => {}))
    act(() => {
      void result.current.handleRestart()
    })
    await act(() => result.current.handleRestart())
    expect(chatApi.restart).toHaveBeenCalledTimes(1)
  })

  it('toasts a failed restart and clears the flag', async () => {
    const { result, chatApi } = setup()
    chatApi.restart.mockRejectedValueOnce(new Error('spawn failed'))
    await act(() => result.current.handleRestart())
    expect(m.toast).toHaveBeenCalledWith('Restart failed: spawn failed')
    expect(result.current.restarting).toBe(false)
  })

  it('toasts a non-Error rejection as text', async () => {
    const { result, chatApi } = setup()
    chatApi.restart.mockRejectedValueOnce('hub gone')
    await act(() => result.current.handleRestart())
    expect(m.toast).toHaveBeenCalledWith('Restart failed: hub gone')
  })
})

describe('useChatLifecycle handleReset', () => {
  it('clears the timeline, draft and queue at once', async () => {
    const { result, chatApi, resetTimeline, setDraft, clearQueue } = setup()
    chatApi.reset.mockReturnValueOnce(new Promise(() => {}))
    act(() => {
      void result.current.handleReset()
    })
    expect(resetTimeline).toHaveBeenCalledTimes(1)
    expect(setDraft).toHaveBeenCalledWith('')
    expect(clearQueue).toHaveBeenCalledTimes(1)
    expect(result.current.resetting).toBe(true)
  })

  it('resets the session and toasts', async () => {
    const { result, chatApi } = setup({ providerFlagsOverride: '--verbose' })
    await act(() => result.current.handleReset())
    expect(chatApi.reset).toHaveBeenCalledWith({ ...TARGET, providerFlagsOverride: '--verbose' })
    expect(m.toast).toHaveBeenCalledWith('Chat reset')
    expect(result.current.resetting).toBe(false)
  })

  it('does not interrupt an idle session', async () => {
    const { result, chatApi } = setup({ inFlight: false })
    await act(() => result.current.handleReset())
    expect(chatApi.interrupt).not.toHaveBeenCalled()
  })

  it('interrupts an in-flight turn before the reset', async () => {
    const { result, chatApi } = setup({ inFlight: true })
    await act(() => result.current.handleReset())
    expect(chatApi.interrupt).toHaveBeenCalledWith(TARGET)
    expect(chatApi.interrupt.mock.invocationCallOrder[0]).toBeLessThan(
      chatApi.reset.mock.invocationCallOrder[0]
    )
  })

  it('toasts a failed reset, resolves, and clears the flag', async () => {
    const { result, chatApi } = setup()
    chatApi.reset.mockRejectedValueOnce(new Error('kill failed'))
    await act(() => result.current.handleReset())
    expect(m.toast).toHaveBeenCalledWith('Reset failed: kill failed')
    expect(m.toast).not.toHaveBeenCalledWith('Chat reset')
    expect(result.current.resetting).toBe(false)
  })

  it('ignores a second reset while one is in flight', async () => {
    const { result, chatApi, resetTimeline } = setup()
    chatApi.reset.mockReturnValueOnce(new Promise(() => {}))
    act(() => {
      void result.current.handleReset()
    })
    await act(() => result.current.handleReset())
    expect(chatApi.reset).toHaveBeenCalledTimes(1)
    expect(resetTimeline).toHaveBeenCalledTimes(1)
  })
})

describe('useChatLifecycle queue', () => {
  it('leaves the queue alone while the session is live', () => {
    const { clearQueue } = setup()
    expect(clearQueue).not.toHaveBeenCalled()
  })

  it('clears the queue when the session ends', () => {
    const { clearQueue, update } = setup()
    update({ state: timelineState({ sessionEnded: true }) })
    expect(clearQueue).toHaveBeenCalledTimes(1)
  })
})

describe('useChatLifecycle inFlight diagnostics', () => {
  it('records nothing while hydrating', async () => {
    const { update } = setup({ hydrating: true, inFlight: true })
    update({ inFlight: false })
    await flush()
    expect(m.recordClientEvent).not.toHaveBeenCalled()
  })

  it('records the post-hydration baseline as a flip from init', async () => {
    const items = ['user', 'text', 'tool', 'text', 'result', 'user', 'text'].map(
      (kind) => ({ kind }) as ChatTimelineState['timeline'][number]
    )
    const state = timelineState({
      timeline: items,
      userMessagesSent: 2,
      resultCount: 1
    })
    const { update } = setup({ hydrating: true, inFlight: true, state })
    update({ hydrating: false })
    await flush()
    expect(m.recordClientEvent).toHaveBeenCalledTimes(1)
    expect(m.recordClientEvent).toHaveBeenCalledWith({
      event: 'renderer.chat.inFlight.flip',
      level: 'info',
      message: 'inFlight init→true',
      taskId: 'task1',
      sessionId: 'sess1',
      payload: {
        tabId: 'tab1',
        mode: 'claude-chat',
        from: null,
        to: true,
        userMessagesSent: 2,
        resultCount: 1,
        sessionEnded: false,
        timelineLen: 7,
        lastEventKinds: ['tool', 'text', 'result', 'user', 'text']
      }
    })
  })

  it('records each flip once, and nothing for other state changes', async () => {
    const { update } = setup({ inFlight: false })
    update({ inFlight: true })
    update({ inFlight: true, state: timelineState({ resultCount: 3 }) })
    update({ inFlight: false })
    await flush()
    const flips = m.recordClientEvent.mock.calls.map(([input]) => input.message)
    expect(flips).toEqual(['inFlight init→false', 'inFlight false→true', 'inFlight true→false'])
  })

  it('swallows a diagnostics call that throws', async () => {
    m.recordClientEvent.mockImplementation(() => {
      throw new Error('not connected')
    })
    const { result, update } = setup({ inFlight: false })
    update({ inFlight: true })
    await flush()
    expect(m.recordClientEvent).toHaveBeenCalledTimes(2)
    expect(result.current.displaySessionEnded).toBe(false)
  })

  it('swallows a diagnostics call that rejects', async () => {
    const record = leakable<Record<string, unknown>>('not connected')
    m.client.diagnostics.recordClientEvent.mutate = record.fn
    const leaked = await unhandledRejectionsDuring(async () => {
      const { update } = setup({ inFlight: false })
      update({ inFlight: true })
      await flush()
    })
    expect(record.calls).toHaveLength(2)
    expect(leaked).toEqual([])
  })
})

// The hub restores every chat that ran at shutdown, a few at a time. The tab the
// user is looking at must not wait its FIFO turn behind the hidden ones.
describe('useChatLifecycle restore of the tab on screen', () => {
  it('a restored tab on screen asks as a user start (foreground lane)', async () => {
    const { chatApi } = setup({ agentState: 'running', shown: true })
    await flush()
    expect(chatApi.start).toHaveBeenCalledTimes(1)
    expect(chatApi.start).toHaveBeenCalledWith({ ...TARGET, reason: 'user' })
  })

  it('revealed while its restore still waits: asks once more as a user start', async () => {
    const waiting = timelineState({ notStarted: true })
    const { chatApi, update } = setup({ agentState: 'running', shown: false, state: waiting })
    await flush()
    expect(chatApi.start).toHaveBeenLastCalledWith({ ...TARGET, reason: 'restore' })
    update({ shown: true, state: waiting })
    expect(chatApi.start).toHaveBeenCalledTimes(2)
    expect(chatApi.start).toHaveBeenLastCalledWith({ ...TARGET, reason: 'user' })
    update({ shown: false, state: waiting })
    update({ shown: true, state: waiting })
    expect(chatApi.start).toHaveBeenCalledTimes(2)
  })

  it('revealed after its agent is up: no second start', async () => {
    const { chatApi, update } = setup({ agentState: 'running', shown: false })
    await flush()
    update({ shown: true })
    expect(chatApi.start).toHaveBeenCalledTimes(1)
  })
})

// A restore whose computer cannot run it (offline, upgrading, …) is not attempted:
// every such tab used to fail its start and toast "Couldn't start the agent:
// computer '…' is not connected" — one toast per restored tab — while the chat
// itself already says the computer is offline. It starts once the tab is on screen
// and its computer is ready (back online) instead.
describe('useChatLifecycle startup waits for the computer', () => {
  it('does not start or toast a restore whose computer is offline', async () => {
    m.availability.mockResolvedValue({ state: 'offline' })
    const { chatApi } = setup({ agentState: 'running', shown: false, computerReady: false })
    await flush()
    expect(m.availability).toHaveBeenCalledWith({ tabId: TARGET.tabId })
    expect(chatApi.start).not.toHaveBeenCalled()
    expect(m.toast).not.toHaveBeenCalled()
  })

  it('starts once the tab is shown and its computer is back', async () => {
    m.availability.mockResolvedValue({ state: 'offline' })
    const { chatApi, update } = setup({ agentState: 'running', shown: false, computerReady: false })
    await flush()
    update({ shown: true, computerReady: false })
    await flush()
    expect(chatApi.start).not.toHaveBeenCalled()
    update({ shown: true, computerReady: true })
    await flush()
    expect(chatApi.start).toHaveBeenCalledTimes(1)
    expect(chatApi.start).toHaveBeenCalledWith({ ...TARGET, reason: 'user' })
    update({ shown: false, computerReady: true })
    update({ shown: true, computerReady: true })
    await flush()
    expect(chatApi.start).toHaveBeenCalledTimes(1)
  })

  it('starts as before when the hub cannot say (older hub, failed read)', async () => {
    m.availability.mockRejectedValue(new Error('no such procedure'))
    const { chatApi } = setup({ agentState: 'running', shown: false, computerReady: false })
    await flush()
    expect(chatApi.start).toHaveBeenCalledWith({ ...TARGET, reason: 'restore' })
  })

  it('starts at once when the computer is ready', async () => {
    const { chatApi } = setup({ agentState: 'running', shown: false })
    await flush()
    expect(chatApi.start).toHaveBeenCalledWith({ ...TARGET, reason: 'restore' })
  })
})
