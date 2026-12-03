// @vitest-environment jsdom
/**
 * Plan 3.2 performance contract: a stream delta re-renders the ONE row that
 * streams — never the timeline. Driven like ChatPanel drives it (the reducer's
 * state, `state.live` published to the panel's LiveBlockStore in a layout
 * effect, the real ChatTimeline + renderers, compiled by the React Compiler as
 * they ship), counting which components actually ran per commit through a fake
 * React DevTools hook (`PerformedWork` on each fiber).
 */
import type { RenderOptions } from '@testing-library/react'
import type React from 'react'
import { vi } from 'vitest'

/** Component name → renders in the commits since the last `reset`. */
const rendered = vi.hoisted(() => {
  const counts = new Map<string, number>()
  /** Text rows that rendered, by messageId. */
  const textRows = new Map<string, number>()
  const PERFORMED_WORK = 1
  type Fiber = {
    type: unknown
    flags: number
    alternate: Fiber | null
    child: Fiber | null
    sibling: Fiber | null
    memoizedProps: { item?: { messageId?: string } } | null
  }
  const nameOf = (type: unknown): string | null => {
    if (typeof type === 'function') return (type as { name?: string }).name || null
    if (type && typeof type === 'object') {
      const t = type as { type?: unknown; render?: unknown; displayName?: string }
      if (t.displayName) return t.displayName
      return nameOf(t.type ?? t.render)
    }
    return null
  }
  const walk = (fiber: Fiber | null): void => {
    for (let f = fiber; f; f = f.sibling) {
      // Ran in this commit (an update, not a mount: mounts have no alternate).
      // A bailed-out subtree keeps its fibers — and their flags from the commit
      // they last rendered in — so the flag is cleared once counted.
      const ran = f.alternate !== null && (f.flags & PERFORMED_WORK) !== 0
      f.flags &= ~PERFORMED_WORK
      if (ran) {
        const name = nameOf(f.type)
        if (name) {
          counts.set(name, (counts.get(name) ?? 0) + 1)
          if (name === 'AssistantMessageBody' || name === 'ActivityNarrative') {
            const id = f.memoizedProps?.item?.messageId ?? '?'
            textRows.set(id, (textRows.get(id) ?? 0) + 1)
          }
        }
      }
      walk(f.child)
    }
  }
  ;(globalThis as Record<string, unknown>).__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    isDisabled: false,
    renderers: new Map(),
    inject: () => 1,
    checkDCE: () => {},
    onScheduleFiberRoot: () => {},
    onCommitFiberUnmount: () => {},
    onPostCommitFiberRoot: () => {},
    onCommitFiberRoot: (_id: number, root: { current: Fiber }) => walk(root.current.child)
  }
  return {
    counts,
    textRows,
    reset: () => {
      counts.clear()
      textRows.clear()
    }
  }
})

vi.mock('@slayzone/markdown/client', () => ({
  GhMarkdown: ({ children }: { children?: React.ReactNode }) => <>{children}</>
}))
vi.mock('@slayzone/diff-view', () => ({ DiffView: () => null }))
const fakeTrpc = {
  settings: { set: { mutationOptions: () => ({ mutationFn: async () => undefined }) } },
  chat: {
    stopCommandTask: {
      mutationOptions: (o: object) => ({ ...o, mutationFn: async () => undefined })
    },
    backgroundCommandTask: {
      mutationOptions: (o: object) => ({ ...o, mutationFn: async () => true })
    },
    commandTaskOutput: {
      queryOptions: (input: unknown) => ({
        queryKey: ['commandTaskOutput', input],
        queryFn: async () => ({ state: 'gone' })
      })
    }
  }
}
const fakeClient = {
  app: { shell: { openPath: { mutate: vi.fn() }, openExternal: { mutate: vi.fn() } } }
}
vi.mock('../trpc', () => ({ useTRPC: () => fakeTrpc, useTRPCClient: () => fakeClient }))
vi.mock('../../trpc', () => ({ useTRPC: () => fakeTrpc, useTRPCClient: () => fakeClient }))

const { useCallback, useLayoutEffect, useMemo, useReducer, useState } = await import('react')
const { act, cleanup, render: rtlRender, screen } = await import('@testing-library/react')
const { TooltipProvider } = await import('@slayzone/ui')
// Chat icon controls carry app tooltips, which need the window root's provider.
const render = (ui: React.ReactElement, options?: RenderOptions) =>
  rtlRender(ui, { wrapper: TooltipProvider, ...options })
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
const { afterEach, describe, expect, it } = await import('vitest')
const terminal = await import('@slayzone/terminal/client')
const { reducer, initialState } = await import('@slayzone/terminal/reducer')
const { ChatTimeline } = await import('./ChatTimeline')
const { ChatStorageNotice } = await import('./ChatStorageNotice')
const { useFollowBottom } = await import('./useFollowBottom')
const { useVirtualTimeline } = await import('./useVirtualTimeline')
const { installTimelineLayout } = await import('./__tests__/timeline-layout')
const { ChatViewContext } = await import('./ChatViewContext')
const { CommandTaskContext } = await import('./tool-cards')
const { activityView } = await import('@slayzone/terminal/chat-activity')
const { appearanceDefaults } = await import('@slayzone/ui')
import type { AgentEvent, ChatAvailability } from '@slayzone/terminal-contracts'
import type { ChatTimelineState, TimelineItem } from '@slayzone/terminal/client'

type Dispatch = (events: AgentEvent[]) => void

const turnResult = (): AgentEvent => ({
  kind: 'result',
  subtype: 'success',
  isError: false,
  durationMs: 1,
  durationApiMs: 1,
  totalCostUsd: 0,
  numTurns: 1,
  text: null,
  stopReason: 'end_turn',
  terminalReason: 'completed',
  modelUsage: {},
  usage: { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 },
  permissionDenials: []
})

/** ChatPanel's part of the loop: reducer state, live store, contexts, ChatTimeline. */
function Harness({
  initial,
  onReady,
  grouped = false,
  hydrating = false,
  availability = null,
  reconnecting = false
}: {
  initial: ChatTimelineState
  onReady: (d: Dispatch) => void
  grouped?: boolean
  hydrating?: boolean
  availability?: ChatAvailability | null
  reconnecting?: boolean
}) {
  const [state, dispatch] = useReducer(reducer, initial)
  const inFlight = terminal.isTurnOpen(state)
  const [store] = useState(() => new terminal.LiveBlockStore())
  useLayoutEffect(() => {
    store.publish(state.live)
  }, [store, state.live])
  useLayoutEffect(() => {
    onReady((events) => dispatch({ type: 'events', events }))
  }, [onReady])
  const view = useMemo(
    () => ({
      collapseSignal: 0,
      finalOnly: false,
      fileEditsOpenByDefault: true,
      showMessageMeta: true,
      search: { query: '', caseSensitive: false },
      timeline: state.timeline,
      childIndex: state.childIndex
    }),
    [state.timeline, state.childIndex]
  )
  const scope = useMemo(() => ({ tabId: 'tab', active: true }), [])
  const itemKey = useCallback(
    (item: TimelineItem, index: number) => terminal.streamKeyOf(item) ?? `${item.kind}:${index}`,
    []
  )
  const search = useMemo(
    () => ({
      open: false,
      query: '',
      setQuery: () => {},
      caseSensitive: false,
      setCaseSensitive: () => {},
      matchCount: 0,
      activeIdx: -1,
      activeItemIdx: -1,
      matchedIndices: [],
      itemMatches: new Map(),
      next: () => {},
      prev: () => {},
      close: () => {},
      requestOpen: () => {},
      focusToken: 0
    }),
    []
  )
  const noop = useCallback(() => {}, [])
  const asyncNoop = useCallback(async () => {}, [])
  const follow = useFollowBottom()
  const virtual = useVirtualTimeline(follow)
  const groupedView = useMemo(
    () =>
      grouped
        ? activityView(
            state.timeline.filter(
              (item): item is TimelineItem => !!item && item.kind !== 'session-start'
            ),
            inFlight
          )
        : null,
    [grouped, state.timeline, inFlight]
  )
  return (
    <ChatViewContext.Provider value={view}>
      <terminal.LiveBlockStoreContext.Provider value={store}>
        <CommandTaskContext.Provider value={scope}>
          <ChatStorageNotice status={availability} onRetry={noop} />
          <ChatTimeline
            search={search as never}
            state={state}
            hydrating={hydrating}
            isEmpty={false}
            inFlight={inFlight}
            reconnecting={reconnecting}
            awaitingUser={false}
            appearance={grouped ? appearanceDefaults : ({ chatWidth: 'narrow' } as never)}
            items={groupedView?.rows ?? (state.timeline as TimelineItem[])}
            activityTurns={groupedView?.turns}
            virtual={virtual}
            scrollRef={virtual.bindScroller}
            itemKey={itemKey}
            contentRef={follow.contentRef}
            isAtBottom
            scrollToBottom={noop}
            sendMessage={asyncNoop}
            copyLastResponse={noop}
            copyAllMessages={noop}
            copySessionId={noop}
            setCollapseSignal={noop}
            handleReset={noop}
            resetting={false}
          />
        </CommandTaskContext.Provider>
      </terminal.LiveBlockStoreContext.Provider>
    </ChatViewContext.Provider>
  )
}

/** A long finished session: `n` turns of user message, reply and a tool call. */
function longSession(n: number): ChatTimelineState {
  const events: AgentEvent[] = [
    { kind: 'turn-init', sessionId: 's', model: 'haiku', cwd: '/r', tools: [] }
  ]
  for (let i = 0; i < n; i++) {
    events.push(
      { kind: 'user-message', text: `question ${i}` },
      { kind: 'assistant-text', messageId: `m${i}`, text: `answer ${i}` },
      { kind: 'tool-call', id: `t${i}`, name: 'Bash', input: { command: `echo ${i}` } },
      {
        kind: 'tool-result',
        toolUseId: `t${i}`,
        isError: false,
        rawContent: `${i}`,
        structured: null
      },
      turnResult()
    )
  }
  events.push({ kind: 'user-message', text: 'stream please' })
  return reducer(initialState(), { type: 'events', events })
}

// A viewport tall enough for every row of these sessions: the virtualized list
// mounts them all, as the paginated one did.
let layout = installTimelineLayout({ viewport: 100_000, rowHeight: () => 40 })
afterEach(() => {
  cleanup()
  rendered.reset()
  layout.restore()
  layout = installTimelineLayout({ viewport: 100_000, rowHeight: () => 40 })
})

it('shows one generic loader through computer setup and history loading, then reveals history', () => {
  const client = new QueryClient()
  const initial = longSession(1)
  const onReady = () => {}
  const availability: ChatAvailability = {
    state: 'preparing',
    computer: { id: 'pc', name: 'Laptop' }
  }
  const view = (hydrating: boolean) => (
    <QueryClientProvider client={client}>
      <Harness {...{ initial, onReady, availability, hydrating }} />
    </QueryClientProvider>
  )
  const { rerender } = render(view(true))
  expect(screen.getAllByRole('status')).toHaveLength(1)
  expect(screen.getByRole('status', { name: 'Loading chat' })).toBeTruthy()
  expect(screen.queryByText(/Opening chat on|Preparing its storage/)).toBeNull()
  expect(screen.queryByText('answer 0')).toBeNull()

  // A successful history read already includes computer setup. Stale polled
  // metadata must not add a second wait after that read completes.
  rerender(view(false))
  expect(screen.queryByRole('status')).toBeNull()
  expect(screen.getByText('answer 0')).toBeTruthy()
})

describe('a stream delta re-renders only the row that streams', () => {
  // Render counts are the performance contract. The 100-turn jsdom fixture may
  // need longer than the default five seconds when the registered lanes run together.
  it.each([false, true])(
    'streaming reply updates only its row (grouped=%s)',
    async (grouped) => {
      let dispatch: Dispatch = () => {}
      const client = new QueryClient()
      render(
        <QueryClientProvider client={client}>
          <Harness
            grouped={grouped}
            initial={longSession(100)}
            onReady={(d) => {
              dispatch = d
            }}
          />
        </QueryClientProvider>
      )
      // The reply's row appears (a structural change: the timeline grows once).
      act(() =>
        dispatch([
          { kind: 'stream-message-start', messageId: 'm-stream' },
          { kind: 'stream-block-start', blockIndex: 0, blockType: 'text' },
          { kind: 'stream-block-delta', blockIndex: 0, deltaType: 'text', text: 'Hel' }
        ])
      )
      rendered.reset()

      const DELTAS = 25
      for (let i = 0; i < DELTAS; i++) {
        await act(async () => {
          dispatch([
            { kind: 'stream-block-delta', blockIndex: 0, deltaType: 'text', text: ` w${i}` }
          ])
        })
      }

      // Only the streaming row re-rendered (useDeferredValue may render it twice per delta).
      expect([...rendered.textRows.keys()]).toEqual(['m-stream'])
      expect(rendered.textRows.get('m-stream')).toBeGreaterThanOrEqual(DELTAS)
      expect(rendered.textRows.get('m-stream')).toBeLessThanOrEqual(2 * DELTAS)
      // The rest of the timeline never ran.
      for (const name of [
        'VirtualTimelineRows',
        'TimelineRow',
        'RowContent',
        'UserMessage',
        'ToolRow',
        'BashCard',
        'ToolShell'
      ]) {
        expect(rendered.counts.get(name) ?? 0, name).toBe(0)
      }
      // And the live text is on screen.
      const row = document.querySelector(
        grouped ? '[aria-label="Message"]' : '[data-chat-text][data-streaming="true"]'
      )
      expect(row?.textContent).toContain(`w${DELTAS - 1}`)
      if (grouped) {
        expect(screen.queryByRole('toolbar', { name: 'Answer actions' })).toBeNull()
        expect(screen.getByTestId('chat-working-indicator')).toBeDefined()
      }
    },
    30_000
  )

  it.each([false, true])('saved block finalizes in place (grouped=%s)', async (grouped) => {
    let dispatch: Dispatch = () => {}
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Harness
          grouped={grouped}
          initial={longSession(3)}
          onReady={(d) => {
            dispatch = d
          }}
        />
      </QueryClientProvider>
    )
    await act(async () => {
      dispatch([
        { kind: 'stream-message-start', messageId: 'm-stream' },
        { kind: 'stream-block-start', blockIndex: 0, blockType: 'text' },
        { kind: 'stream-block-delta', blockIndex: 0, deltaType: 'text', text: 'Hello ' },
        { kind: 'stream-block-delta', blockIndex: 0, deltaType: 'text', text: 'world' }
      ])
    })
    const live = document.querySelector(
      grouped ? '[aria-label="Message"]' : '[data-chat-text][data-streaming="true"]'
    )
    expect(live?.textContent).toBe('Hello world')
    await act(async () => {
      dispatch([
        { kind: 'assistant-text', messageId: 'm-stream', text: 'Hello world' },
        { kind: 'stream-block-stop', blockIndex: 0 },
        { kind: 'stream-message-stop' }
      ])
    })
    const rows = document.querySelectorAll(grouped ? '[aria-label="Message"]' : '[data-chat-text]')
    const final = rows[rows.length - 1]
    expect(final).toBe(live)
    expect(final.getAttribute('data-streaming')).toBe(null)
    expect(final.textContent).toBe('Hello world')
    if (grouped) {
      expect(screen.queryByRole('toolbar', { name: 'Answer actions' })).toBeNull()
      expect(screen.getByTestId('chat-working-indicator')).toBeDefined()
      await act(async () => {
        dispatch([turnResult()])
      })
      expect(screen.getByRole('toolbar', { name: 'Answer actions' })).toBeDefined()
      expect(screen.queryByTestId('chat-working-indicator')).toBeNull()
      expect(document.querySelector('[data-chat-text]')?.textContent).toBe('Hello world')
    }
  })
})

describe("reconnecting: the last known turn state is not shown as the server's", () => {
  for (const grouped of [false, true]) {
    it(`says it is reconnecting instead of working (${grouped ? 'activity view' : 'flat'})`, () => {
      const client = new QueryClient()
      const initial = longSession(1)
      const view = (reconnecting: boolean) => (
        <QueryClientProvider client={client}>
          <Harness
            initial={initial}
            onReady={() => {}}
            grouped={grouped}
            reconnecting={reconnecting}
          />
        </QueryClientProvider>
      )
      const { rerender } = render(view(false))
      // A turn is open (the last message has no answer): the panel shows it works.
      expect(screen.queryByText('Reconnecting…')).toBeNull()
      expect(screen.queryAllByText(/Waiting for agent|Thinking/).length).toBeGreaterThan(0)
      rerender(view(true))
      expect(screen.getAllByText('Reconnecting…')).toHaveLength(1)
      expect(screen.queryAllByText(/Waiting for agent/)).toHaveLength(0)
    })
  }
})
