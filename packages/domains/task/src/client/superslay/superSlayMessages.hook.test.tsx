// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'

// An idle chat agent: the hub's push hands the message over at once, so the queue
// is already empty when the send answers, and no later queue change comes.
const client = vi.hoisted(() => ({
  agentMessage: {
    send: {
      mutate: vi.fn(async ({ messageId }: { messageId: string }) => ({
        kind: 'chat' as const,
        tabId: 'tab',
        messageId
      }))
    }
  },
  chat: {
    queue: { list: { query: vi.fn(async () => [] as { id: string }[]) } },
    onQueueChanged: { subscribe: vi.fn(() => ({ unsubscribe: () => undefined })) }
  }
}))
vi.mock('@slayzone/transport/client', () => ({
  getClientForHub: () => ({}),
  getHubIdForTask: () => 'hub',
  hubHasFeature: async () => true
}))
vi.mock('../trpc', () => ({ getClientForTask: () => client }))

const { sendSuperSlayMessage, useSettleQueuedMessages, useSuperSlayMessages } = await import(
  './superSlayMessages'
)

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('a message an idle chat agent took at once shows Sent, even within one millisecond', async () => {
  // The clock does not move: the send's answer and the first queue read share a ms.
  vi.useFakeTimers({ toFake: ['Date'], now: 1_000 })
  const { result } = renderHook(() => {
    const log = useSuperSlayMessages('s1')
    useSettleQueuedMessages('s1', log)
    return log
  })
  await act(async () => {
    sendSuperSlayMessage('s1', 'task', 'hello')
  })
  await waitFor(() => expect(result.current.map((m) => m.status)).toEqual(['sent']))
})
