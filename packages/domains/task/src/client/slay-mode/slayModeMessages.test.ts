import { describe, expect, it } from 'vitest'
import {
  agentMessageInput,
  messageSending,
  messageDelivered,
  messageFailed,
  settleQueue,
  type SentMessage
} from './slayModeMessages'

const sending = (id: string, at = 100): SentMessage => ({
  id,
  taskId: 't',
  text: `msg ${id}`,
  at,
  status: 'sending'
})

describe('Slay Mode message log', () => {
  it('a message shows at once, in the order sent', () => {
    const log = messageSending(messageSending([], sending('a')), sending('b'))
    expect(log.map((m) => [m.id, m.status])).toEqual([
      ['a', 'sending'],
      ['b', 'sending']
    ])
  })

  it('a terminal took it: sent; a chat agent queued it: pending on that tab', () => {
    let log = messageSending(messageSending([], sending('a')), sending('b'))
    log = messageDelivered(log, 'a', { kind: 'pty' }, 200)
    log = messageDelivered(log, 'b', { kind: 'chat', tabId: 'tab', messageId: 'b' }, 210)
    expect(log[0]).toMatchObject({ status: 'sent' })
    expect(log[1]).toMatchObject({ status: 'pending', tabId: 'tab', deliveredStamp: 210 })
  })

  it('a failed send says why', () => {
    const log = messageFailed([sending('a')], 'a', 'The agent is not running')
    expect(log[0]).toMatchObject({ status: 'failed', error: 'The agent is not running' })
  })

  it('a queued message is sent once a queue read after it no longer holds it', () => {
    let log = messageDelivered(
      [sending('a'), sending('b')],
      'a',
      { kind: 'chat', tabId: 'tab', messageId: 'a' },
      200
    )
    log = messageDelivered(log, 'b', { kind: 'chat', tabId: 'tab', messageId: 'b' }, 200)
    // Read before the delivery: says nothing about it.
    expect(settleQueue(log, 'tab', new Set(), 150)).toBe(log)
    // Still queued: stays pending (nothing changed, same list).
    expect(settleQueue(log, 'tab', new Set(['a', 'b']), 300)).toBe(log)
    // The agent took 'a'.
    const next = settleQueue(log, 'tab', new Set(['b']), 300)
    expect(next.map((m) => m.status)).toEqual(['sent', 'pending'])
    // Another tab's queue says nothing about these.
    expect(settleQueue(log, 'other', new Set(), 300)).toBe(log)
  })
})

describe('a message with files, as it goes to the agent', () => {
  const shot = {
    artifactId: 'art-1',
    name: 'shot.png',
    kind: 'image' as const,
    mediaType: 'image/png' as const,
    size: 12
  }
  const paths = async (id: string): Promise<string | null> =>
    id === 'art-1' ? '/up/shot.png' : null

  it('no files: the text as typed', async () => {
    await expect(
      agentMessageInput('Hi', [], { kind: 'pty', mode: 'claude-code' }, paths)
    ).resolves.toEqual({ text: 'Hi', missing: 0 })
  })

  it('a chat that takes files: they go along as files', async () => {
    await expect(
      agentMessageInput('Look', [shot], { kind: 'chat', tabId: 'tab', mode: 'claude-chat' }, paths)
    ).resolves.toEqual({ text: 'Look', attachments: [shot], missing: 0 })
  })

  it('a terminal: each image as its path before the text, as the chat composer writes it', async () => {
    await expect(
      agentMessageInput('Look', [shot], { kind: 'pty', mode: 'claude-code' }, paths)
    ).resolves.toEqual({ text: '![shot.png](/up/shot.png)\n\nLook', missing: 0 })
  })

  it('a chat that takes paths (not files): images as paths too', async () => {
    await expect(
      agentMessageInput('', [shot], { kind: 'chat', tabId: 'tab', mode: 'gemini-chat' }, paths)
    ).resolves.toEqual({ text: '![shot.png](/up/shot.png)', missing: 0 })
  })

  it('an image whose file is gone is left out and counted', async () => {
    await expect(
      agentMessageInput(
        'Look',
        [shot, { ...shot, artifactId: 'gone' }],
        { kind: 'pty', mode: 'claude-code' },
        paths
      )
    ).resolves.toEqual({ text: '![shot.png](/up/shot.png)\n\nLook', missing: 1 })
  })
})

it('Slay Mode sends terminal documents as file links', async () => {
  const file = {
    artifactId: 'a',
    name: 'report.xlsx',
    kind: 'file' as const,
    mediaType: 'application/octet-stream' as const,
    size: 10
  }
  expect(
    await agentMessageInput(
      'Check',
      [file],
      { kind: 'pty', mode: 'codex' },
      async () => '/up/report.xlsx'
    )
  ).toEqual({ text: '[report.xlsx](/up/report.xlsx)\n\nCheck', missing: 0 })
})
