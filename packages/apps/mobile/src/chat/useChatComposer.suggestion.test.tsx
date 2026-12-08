import { act, renderHook, waitFor } from '@testing-library/react-native'
import { chatCapabilitiesForMode, chatModelsView } from '@slayzone/terminal-contracts'
import { useChatComposer } from './useChatComposer'
import type { ChatSessionApi } from './useChatSession'
import type { ChatSettings } from './useChatSettings'
import type { SlashCommands } from './useSlashCommands'
import type { ChatQueue } from './useChatQueue'

jest.mock('../trpc', () => ({ useTRPCClient: () => ({ chat: {} }) }))
jest.mock('./Markdown', () => ({ openWebLink: jest.fn() }))

// A composer suggestion badge: sent the way a submit is, the draft left alone.
function props({ inFlight, sessionEnded = false }: { inFlight: boolean; sessionEnded?: boolean }) {
  const push = jest.fn(async () => ({}))
  const sendMessage = jest.fn(async () => {})
  return {
    push,
    sendMessage,
    opts: {
      target: {
        tabId: 'tab-sug',
        taskId: 'task',
        mode: 'claude-chat' as const,
        cwd: '/w',
        providerFlagsOverride: null
      },
      caps: chatCapabilitiesForMode('claude-chat'),
      session: {
        inFlight,
        sendMessage,
        abortAndPop: jest.fn(async () => ({ popped: false }))
      } as unknown as ChatSessionApi,
      queue: {
        items: [],
        push,
        clear: jest.fn(async () => {}),
        remove: jest.fn(async () => {}),
        steer: jest.fn(async () => ({ ok: true as const }))
      } as unknown as ChatQueue,
      settings: { model: 'opus' } as ChatSettings,
      models: chatModelsView('claude-chat', undefined),
      slash: { items: [], usage: {}, commands: [], bump: jest.fn() } as unknown as SlashCommands,
      notify: jest.fn(),
      sessionEnded
    }
  }
}

it('sends the prompt at once when idle, keeping the draft', async () => {
  const options = props({ inFlight: false })
  const { result } = await renderHook(() => useChatComposer(options.opts))
  await act(async () => {
    result.current.setDraft('half typed')
  })
  await act(async () => {
    result.current.sendSuggestion('  Run the tests  ')
  })
  await waitFor(() => expect(options.sendMessage).toHaveBeenCalledWith('Run the tests', []))
  expect(options.push).not.toHaveBeenCalled()
  expect(result.current.draft).toBe('half typed')
})

it('queues the prompt behind a running turn', async () => {
  const options = props({ inFlight: true })
  const { result } = await renderHook(() => useChatComposer(options.opts))
  await act(async () => {
    result.current.sendSuggestion('Summarize')
  })
  await waitFor(() => expect(options.push).toHaveBeenCalled())
  expect(options.push.mock.calls[0]?.slice(0, 2)).toEqual(['Summarize', 'Summarize'])
  expect(options.sendMessage).not.toHaveBeenCalled()
})

it('sends nothing once the session ended, or for a blank prompt', async () => {
  const ended = props({ inFlight: false, sessionEnded: true })
  const { result } = await renderHook(() => useChatComposer(ended.opts))
  await act(async () => {
    result.current.sendSuggestion('Hello')
  })
  const idle = props({ inFlight: false })
  const second = await renderHook(() => useChatComposer(idle.opts))
  await act(async () => {
    second.result.current.sendSuggestion('   ')
  })
  expect(ended.sendMessage).not.toHaveBeenCalled()
  expect(idle.sendMessage).not.toHaveBeenCalled()
  expect(ended.push).not.toHaveBeenCalled()
})
