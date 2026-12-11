// @vitest-environment jsdom
import type React from 'react'
import * as ui from '@slayzone/ui'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  cleanup,
  fireEvent,
  render as rtlRender,
  screen,
  within,
  type RenderOptions
} from '@testing-library/react'
import { TooltipProvider } from '@slayzone/ui'
// Chat icon controls carry app tooltips, which need the window root's provider.
const render = (ui: React.ReactElement, options?: RenderOptions) =>
  rtlRender(ui, { wrapper: TooltipProvider, ...options })
import type { TimelineItem } from '@slayzone/terminal/client'
vi.mock('@slayzone/markdown/client', () => ({
  GhMarkdown: ({ children }: { children?: React.ReactNode }) => <>{children}</>
}))
vi.mock('@slayzone/diff-view', () => ({ DiffView: () => null }))
import { ChatViewContext, defaultChatView } from './ChatViewContext'
import { AssistantAnswer } from './AssistantAnswer'
import { MessageDetails } from './MessageDetails'
import { UserMessage } from './renderers'
import { activityView } from '@slayzone/terminal/chat-activity'
import type { ConversationActionsView } from './useConversationActions'

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    disconnect() {}
  }
)
afterEach(cleanup)
const reply: Extract<TimelineItem, { kind: 'text' }> = {
  kind: 'text',
  role: 'assistant',
  messageId: 'answer',
  text: 'Yes.',
  timestamp: 1000
}
const result: Extract<TimelineItem, { kind: 'result' }> = {
  kind: 'result',
  model: 'gpt-6.1',
  tokenUsage: { inputTokens: 1800, outputTokens: 640 },
  subtype: 'success',
  isError: false,
  durationMs: 12800,
  totalCostUsd: 0.01,
  turnCostUsd: 0.01,
  numTurns: 3,
  text: null,
  copyText: 'Yes.',
  timestamp: 2000
}

describe('assistant answer presentation', () => {
  it('keeps the time one hover away when Message details is off', () => {
    const view = { ...defaultChatView, showMessageMeta: false }
    const turn = activityView([reply, result], false).turns.get(reply)!
    render(
      <ui.AppearanceContext.Provider
        value={{ ...ui.appearanceDefaults, chatShowMessageMeta: false }}
      >
        <ChatViewContext.Provider value={view}>
          <UserMessage item={{ kind: 'user-text', id: 'q', text: 'Hi', timestamp: 500 }} />
          <AssistantAnswer item={reply} turn={turn} />
        </ChatViewContext.Provider>
      </ui.AppearanceContext.Provider>
    )
    const times = document.querySelectorAll('time')
    expect([...times].map((time) => time.dateTime)).toEqual([
      new Date(500).toISOString(),
      new Date(2000).toISOString()
    ])
    const footer = screen.getByTestId('chat-answer-footer')
    const answerTime = footer.querySelector('time')!
    expect(answerTime.title).toContain('gpt-6.1 · 2.4k tokens · 12.8s · 3 turns · $0.0100')
    expect(screen.queryByRole('button', { name: 'Message details' })).toBeNull()
  })

  it('puts the time beside the footer cards when the turn has no details', () => {
    const turn = activityView([reply], false).turns.get(reply)!
    render(<AssistantAnswer item={reply} turn={turn} />)
    const footer = screen.getByTestId('chat-answer-footer')
    expect(footer.querySelector('time')?.dateTime).toBe(new Date(1000).toISOString())
    const toolbar = screen.getByRole('toolbar', { name: 'Answer actions' })
    expect(toolbar.querySelector('time')).toBeNull()
  })

  it('puts the actions and then the time in a row under the answer when it has no footer', () => {
    render(<AssistantAnswer item={reply} />)
    expect(screen.queryByTestId('chat-answer-footer')).toBeNull()
    const toolbar = screen.getByRole('toolbar', { name: 'Answer actions' })
    const time = toolbar.nextElementSibling as HTMLTimeElement | null
    expect(time?.dateTime).toBe(new Date(1000).toISOString())
  })

  it('ends the footer row with the actions, then the time', () => {
    const turn = activityView([reply], false).turns.get(reply)!
    render(<AssistantAnswer item={reply} turn={turn} />)
    const footer = screen.getByTestId('chat-answer-footer')
    const toolbar = within(footer).getByRole('toolbar', { name: 'Answer actions' })
    expect(footer.lastElementChild).toBe(toolbar.parentElement)
    expect(toolbar.nextElementSibling?.tagName).toBe('TIME')
    // Relative (formatTimeAgo): from a week on, the date with its year when not this year.
    expect(toolbar.nextElementSibling?.textContent).toContain('1970')
  })

  it('shows the latest answer’s actions without hover; its time and other answers’ on hover', () => {
    const turn = activityView([reply], false).turns.get(reply)!
    const hidden = () =>
      [
        screen.getByRole('button', { name: 'Copy response' }),
        screen.getByTestId('chat-answer-footer').querySelector('time')!
      ].map((el) => el.classList.contains('opacity-0'))
    const view = render(<AssistantAnswer item={reply} turn={turn} />)
    expect(hidden()).toEqual([true, true])
    view.rerender(<AssistantAnswer item={reply} turn={turn} latest />)
    expect(hidden()).toEqual([false, true])
  })

  it('shows the answer time only once, in the details, when Message details is on', () => {
    const turn = activityView([reply, result], false).turns.get(reply)!
    render(<AssistantAnswer item={reply} turn={turn} />)
    const toolbar = screen.getByRole('toolbar', { name: 'Answer actions' })
    expect(toolbar.querySelector('time')).toBeNull()
    expect(document.querySelectorAll('time')).toHaveLength(1)
    expect(
      screen.getByRole('button', { name: 'Message details' }).querySelector('time')
    ).not.toBeNull()
  })

  it('offers Copy directly in the hover toolbar for short and long answers', () => {
    for (const text of ['Yes.', 'A longer answer. '.repeat(100)]) {
      const mounted = render(<AssistantAnswer item={{ ...reply, text }} />)
      const toolbar = screen.getByRole('toolbar', { name: 'Answer actions' })
      expect(within(toolbar).getByRole('button', { name: 'Copy response' })).toBeDefined()
      mounted.unmount()
    }
  })

  it('does not attach another question’s threads when a provider reuses an answer id', () => {
    const view = {
      ...defaultChatView,
      threads: {
        threads: [
          {
            id: 'side',
            answerId: 'answer:0',
            sourceMessageId: 'other-question',
            title: 'Other question',
            taskId: 'task',
            mode: 'claude-chat',
            parentTabId: 'parent',
            parentConversationId: 'conversation',
            sourceUuid: 'record',
            conversationId: 'side-conversation',
            closedAt: null,
            createdAt: 0
          }
        ],
        start: vi.fn(),
        open: vi.fn()
      }
    }
    render(
      <ChatViewContext.Provider value={view}>
        <AssistantAnswer
          item={reply}
          turn={{
            items: [],
            artifacts: [],
            files: [],
            final: reply,
            result,
            userMessageId: 'question',
            active: false,
            hostIsActivity: false,
            subAgents: []
          }}
        />
      </ChatViewContext.Provider>
    )
    expect(screen.queryByRole('button', { name: /Threads/ })).toBeNull()
  })
  it('keeps details beside activity and associates the result with the answer once', () => {
    const user: TimelineItem = {
      kind: 'user-text',
      id: 'question',
      text: 'Can I reopen it?',
      timestamp: 0
    }
    const view = activityView([user, reply, result], false)
    expect(view.rows).toEqual([user, reply])
    const turn = view.turns.get(reply)!
    expect(turn.result).toBe(result)
    expect(turn.userMessageId).toBe('question')
    render(
      <AssistantAnswer
        item={reply}
        turn={turn}
        appearance={{
          chatShowActivities: true,
          chatPreviewLatestActivity: true,
          chatShowActivityMessages: true,
          chatShowThinking: true,
          chatShowActivityTools: true,
          chatShowMessagesOutsideActivities: false
        }}
      />
    )
    const footer = screen.getByTestId('chat-answer-footer')
    expect(footer.textContent).toContain('gpt-6.1')
    expect(footer.textContent).toContain('2.4k tokens')
    expect(footer.textContent).toContain('12.8s')
    expect(footer.textContent).toContain('3 turns')
  })

  it("the turn's sub-agents are their own button beside Activities, expanding to their rows", () => {
    const user: TimelineItem = { kind: 'user-text', id: 'q', text: 'Spawn two', timestamp: 0 }
    const agent = (toolUseId: string, phase: 'in-flight' | 'completed', description: string) =>
      ({
        kind: 'sub-agent',
        toolUseId,
        phase,
        description,
        backgrounded: true,
        timestamp: 0
      }) as TimelineItem
    const tool = {
      kind: 'tool',
      invocation: { id: 't1', name: 'Bash', input: { command: 'ls' }, status: 'done' },
      timestamp: 0
    } as TimelineItem
    const view = activityView(
      [
        user,
        tool,
        agent('a1', 'completed', 'count files'),
        agent('a2', 'in-flight', 'summarize'),
        reply,
        result
      ],
      false
    )
    render(
      <AssistantAnswer
        item={reply}
        turn={view.turns.get(reply)!}
        appearance={{
          chatShowActivities: true,
          chatPreviewLatestActivity: true,
          chatShowActivityMessages: true,
          chatShowThinking: true,
          chatShowActivityTools: true,
          chatShowMessagesOutsideActivities: false
        }}
      />
    )
    const footer = screen.getByTestId('chat-answer-footer')
    expect(within(footer).getByRole('button', { name: /Activities\s*1 item/ })).toBeDefined()
    const toggle = within(footer).getByTestId('chat-sub-agents-toggle')
    expect(toggle.textContent).toContain('Sub-agents')
    expect(toggle.textContent).toContain('1 of 2 running')
    expect(screen.queryAllByTestId('sub-agent-row')).toHaveLength(0)
    fireEvent.click(toggle)
    const rows = screen.getAllByTestId('sub-agent-row')
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining('count files'),
      expect.stringContaining('summarize')
    ])
  })

  it('quotes only the selected answer into the composer and keeps More keyboard-accessible', () => {
    const quoteReply = vi.fn()
    render(
      <ChatViewContext.Provider value={{ ...defaultChatView, quoteReply }}>
        <AssistantAnswer item={reply} />
      </ChatViewContext.Provider>
    )
    fireEvent.pointerDown(screen.getByRole('button', { name: 'More answer actions' }), {
      button: 0,
      ctrlKey: false
    })
    fireEvent.click(screen.getByRole('menuitem', { name: 'Quote in main chat' }))
    expect(quoteReply).toHaveBeenCalledWith('Yes.')
  })

  it('hides details when the existing preference is off', () => {
    render(
      <ChatViewContext.Provider value={{ ...defaultChatView, showMessageMeta: false }}>
        <AssistantAnswer
          item={reply}
          turn={{
            items: [],
            artifacts: [],
            files: [],
            final: reply,
            result,
            active: false,
            hostIsActivity: false,
            subAgents: [],
            userMessageId: 'question'
          }}
        />
      </ChatViewContext.Provider>
    )
    expect(screen.queryByText('gpt-6.1')).toBeNull()
    expect(screen.getByText('Yes.')).toBeDefined()
  })
})

describe('assistant answer fork', () => {
  const user: TimelineItem = { kind: 'user-text', id: 'question', text: 'Question?', timestamp: 0 }
  const turn = activityView([user, reply, result], false).turns.get(reply)!
  function mount(
    overrides: Partial<ConversationActionsView> = {},
    answer = reply,
    answerTurn = turn
  ) {
    const conversation: ConversationActionsView = {
      canRewind: true,
      canFork: true,
      activeIds: new Set(['question']),
      lastActiveId: 'question',
      busy: false,
      begin: vi.fn(),
      ...overrides
    }
    render(
      <ChatViewContext.Provider value={{ ...defaultChatView, conversation }}>
        <AssistantAnswer item={answer} turn={answerTurn} />
      </ChatViewContext.Provider>
    )
    return conversation
  }

  it('forks the selected answer’s turn using its user message id', () => {
    const conversation = mount({ canRewind: false })
    const toolbar = screen.getByRole('toolbar', { name: 'Answer actions' })
    fireEvent.click(within(toolbar).getByRole('button', { name: 'Fork from here' }))
    expect(conversation.begin).toHaveBeenCalledWith('fork', { id: 'question', text: 'Yes.' })
  })

  it.each([true, false])('keeps interrupted turns actionable (has output: %s)', (hasOutput) => {
    const interrupted: Extract<TimelineItem, { kind: 'interrupted' }> = {
      kind: 'interrupted',
      timestamp: 2000
    }
    const interruptedTurn = activityView(
      [user, ...(hasOutput ? [reply] : []), interrupted],
      false
    ).turns.get(interrupted)!
    const conversation: ConversationActionsView = {
      canRewind: true,
      canFork: true,
      activeIds: new Set(['question']),
      lastActiveId: 'question',
      busy: false,
      begin: vi.fn()
    }
    render(
      <ChatViewContext.Provider value={{ ...defaultChatView, conversation }}>
        <AssistantAnswer item={interrupted} turn={interruptedTurn} />
      </ChatViewContext.Provider>
    )
    expect(screen.getByText('Turn interrupted')).toBeDefined()
    const toolbar = screen.getByRole('toolbar', { name: 'Answer actions' })
    expect(within(toolbar).queryByRole('button', { name: 'Copy response' }) !== null).toBe(
      hasOutput
    )
    fireEvent.click(within(toolbar).getByRole('button', { name: 'Fork from here' }))
    expect(conversation.begin).toHaveBeenCalledWith('fork', {
      id: 'question',
      text: hasOutput ? 'Yes.' : ''
    })
    expect(screen.queryByRole('button', { name: 'Start thread' })).toBeNull()
  })

  it.each([
    ['unsupported provider', { canFork: false }],
    ['folded conversation', { activeIds: new Set<string>() }]
  ] as const)('hides fork for %s', (_, overrides) => {
    mount(overrides)
    expect(screen.queryByRole('button', { name: 'Fork from here' })).toBeNull()
  })

  it('hides fork for streaming answers or answers without a source message', () => {
    mount({}, { ...reply, stream: 'open' })
    expect(screen.queryByRole('button', { name: 'Fork from here' })).toBeNull()
    cleanup()
    mount({}, reply, { ...turn, userMessageId: undefined })
    expect(screen.queryByRole('button', { name: 'Fork from here' })).toBeNull()
  })

  it('disables fork while another conversation action is pending', () => {
    const conversation = mount({ busy: true })
    const fork = screen.getByRole('button', { name: 'Fork from here' }) as HTMLButtonElement
    expect(fork.disabled).toBe(true)
    fireEvent.click(fork)
    expect(conversation.begin).not.toHaveBeenCalled()
  })
})

it('copies the full reply behind a standalone result on demand', async () => {
  const write = vi.spyOn(ui, 'safeClipboardWriteText').mockResolvedValue(true)
  const detail = {
    kind: 'result-copy',
    instance: 'session',
    epoch: 0,
    row: 2,
    timestamp: result.timestamp
  } as const
  const readTextDetail = vi.fn(async () => 'Earlier progress\n\nFinal reply')
  try {
    render(
      <ChatViewContext.Provider value={{ ...defaultChatView, readTextDetail }}>
        <MessageDetails item={{ ...result, copyText: null, copyDetail: detail }} standalone />
      </ChatViewContext.Provider>
    )
    expect(readTextDetail).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Copy assistant reply' }))
    expect(await screen.findByText('Copied')).toBeDefined()
    expect(readTextDetail).toHaveBeenCalledWith(detail, expect.any(AbortSignal))
    expect(write).toHaveBeenCalledWith('Earlier progress\n\nFinal reply')
  } finally {
    write.mockRestore()
  }
})
