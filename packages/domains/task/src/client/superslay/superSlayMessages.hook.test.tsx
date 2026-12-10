// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'

// An idle chat agent: the hub's push hands the message over at once, so the queue
// is already empty when the send answers, and no later queue change comes.
const client = vi.hoisted(() => ({
  agentMessage: {
    send: {
      mutate: vi.fn(async ({ messageId }: { messageId: string; text: string }) => ({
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
const features = vi.hoisted(() => ({
  missing: new Set<string>(),
  has: async (_client: unknown, f: string) => !features.missing.has(f)
}))
vi.mock('@slayzone/transport/client', () => ({
  getClientForHub: () => ({}),
  getHubIdForTask: () => 'hub',
  hubHasFeature: features.has
}))
vi.mock('../trpc', () => ({ getClientForTask: () => client }))

const { sendSuperSlayMessage, useSettleQueuedMessages, useSuperSlayMessages } = await import(
  './superSlayMessages'
)

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  features.missing.clear()
  client.agentMessage.send.mutate.mockClear()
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

const shot = {
  artifactId: 'art-1',
  name: 'shot.png',
  kind: 'image' as const,
  mediaType: 'image/png' as const,
  size: 12
}
const getFilePath = async (): Promise<string> => '/up/shot.png'

it('a chat agent that takes files gets them with the message; the log keeps them', async () => {
  const { result } = renderHook(() => useSuperSlayMessages('s2'))
  await act(async () => {
    sendSuperSlayMessage('s2', 'task', 'Look', {
      attachments: [shot],
      target: { kind: 'chat', tabId: 'tab', mode: 'claude-chat' },
      getFilePath
    })
  })
  await waitFor(() => expect(result.current.map((m) => m.status)).toEqual(['pending']))
  expect(client.agentMessage.send.mutate).toHaveBeenCalledWith(
    expect.objectContaining({ taskId: 'task', text: 'Look', attachments: [shot] })
  )
  expect(result.current[0]).toMatchObject({ text: 'Look', attachments: [shot] })
})

it('a terminal agent gets the images as paths in the text', async () => {
  renderHook(() => useSuperSlayMessages('s3'))
  await act(async () => {
    sendSuperSlayMessage('s3', 'task', 'Look', {
      attachments: [shot],
      target: { kind: 'pty', mode: 'claude-code' },
      getFilePath
    })
  })
  await waitFor(() => expect(client.agentMessage.send.mutate).toHaveBeenCalled())
  const input = client.agentMessage.send.mutate.mock.calls[0][0] as Record<string, unknown>
  expect(input.text).toBe('![shot.png](/up/shot.png)\n\nLook')
  expect(input).not.toHaveProperty('attachments')
})

it('a hub without files: Failed with why, nothing sent', async () => {
  features.missing.add('agent-message-files')
  const { result } = renderHook(() => useSuperSlayMessages('s4'))
  await act(async () => {
    sendSuperSlayMessage('s4', 'task', 'Look', {
      attachments: [shot],
      target: { kind: 'chat', tabId: 'tab', mode: 'claude-chat' },
      getFilePath
    })
  })
  await waitFor(() => expect(result.current.map((m) => m.status)).toEqual(['failed']))
  expect(result.current[0].error).toMatch(/hub/)
  expect(client.agentMessage.send.mutate).not.toHaveBeenCalled()
})
