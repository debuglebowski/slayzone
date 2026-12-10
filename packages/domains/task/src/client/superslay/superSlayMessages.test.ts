import { describe, expect, it } from 'vitest'
import {
  messageSending,
  messageDelivered,
  messageFailed,
  settleQueue,
  type SentMessage
} from './superSlayMessages'

const sending = (id: string, at = 100): SentMessage => ({
  id,
  taskId: 't',
  text: `msg ${id}`,
  at,
  status: 'sending'
})

describe('SuperSlay message log', () => {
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
