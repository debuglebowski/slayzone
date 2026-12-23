import { describe, expect, test } from 'vitest'
import type { AgentEvent } from '@slayzone/terminal-contracts'
import { ChatStreamPosition } from './chat-stream-position'

const status = (epoch: string, revision = 1): AgentEvent =>
  ({
    kind: 'turn-status',
    authoritative: true,
    epoch,
    revision,
    state: 'idle',
    reportedState: 'idle',
    turnOpen: false,
    mainTurnOpen: false,
    pendingRequestIds: [],
    outboxInFlight: 0
  }) as AgentEvent
const delta: AgentEvent = { kind: 'assistant-text-delta', text: 'x' } as unknown as AgentEvent

describe('saved events', () => {
  test('apply once, in seq order; anything at or below the newest is a duplicate', () => {
    const p = new ChatStreamPosition()
    expect(p.saved(0)).toBe('apply')
    expect(p.saved(1)).toBe('apply')
    expect(p.saved(1)).toBe('duplicate')
    expect(p.saved(0)).toBe('duplicate')
    expect(p.seq).toBe(1)
  })

  test('one that skips a seq: resync (every saved event is sent); nothing moved', () => {
    const p = new ChatStreamPosition()
    p.loaded(3)
    expect(p.saved(5)).toBe('resync')
    expect(p.seq).toBe(3)
    expect(p.saved(4)).toBe('apply')
    expect(p.saved(5)).toBe('apply')
  })

  test('a load applies whatever it holds after the newest: the log says what exists', () => {
    const p = new ChatStreamPosition()
    expect(p.loaded(7)).toBe('apply')
    expect(p.loaded(7)).toBe('duplicate')
    expect(p.loaded(9)).toBe('apply')
    expect(p.seq).toBe(9)
  })
})

describe('live events', () => {
  test('apply right after the newest saved event, with a newer live counter', () => {
    const p = new ChatStreamPosition()
    p.loaded(3)
    expect(p.live(delta, 3, 1)).toBe('apply')
    expect(p.live(delta, 3, 1)).toBe('drop')
    expect(p.live(delta, 2, 2)).toBe('drop')
    expect(p.live(delta, 3, 2)).toBe('apply')
  })

  test('a live event after a saved event this client never got: resync (the gap)', () => {
    const p = new ChatStreamPosition()
    p.loaded(3)
    expect(p.live(delta, 5, 9)).toBe('resync')
    // Nothing moved: the catch-up starts from what this client has.
    expect(p.seq).toBe(3)
  })

  test('a status from another server instance: resync, even with a lower live counter', () => {
    const p = new ChatStreamPosition()
    p.loaded(3)
    expect(p.live(status('a'), 3, 40)).toBe('apply')
    expect(p.epoch).toBe('a')
    // The instance restarted: its live counter starts over, nothing new saved.
    expect(p.live(status('b'), 3, 1)).toBe('resync')
    expect(p.epoch).toBe('a')
  })
})

describe('the live part of a load', () => {
  test('applies only at the position it was read for', () => {
    const p = new ChatStreamPosition()
    p.loaded(3)
    expect(p.snapshot({ afterSeq: 2, liveSeq: 5, events: [] })).toBe('skip')
    expect(p.snapshot({ afterSeq: 3, liveSeq: 5, events: [] })).toEqual([])
    expect(p.live(delta, 3, 5)).toBe('drop')
    expect(p.live(delta, 3, 6)).toBe('apply')
  })

  test('another instance: its live counter replaces this one (not the higher of the two)', () => {
    const p = new ChatStreamPosition()
    p.loaded(3)
    p.live(status('a'), 3, 40)
    expect(p.snapshot({ afterSeq: 3, liveSeq: 2, events: [status('b')] })).toEqual([status('b')])
    expect(p.epoch).toBe('b')
    expect(p.live(delta, 3, 3)).toBe('apply')
  })

  test('the same instance never moves its live counter back', () => {
    const p = new ChatStreamPosition()
    p.loaded(3)
    p.live(status('a'), 3, 40)
    expect(p.snapshot({ afterSeq: 3, liveSeq: 2, events: [status('a', 2)] })).toEqual([
      status('a', 2)
    ])
    expect(p.live(delta, 3, 30)).toBe('drop')
  })
})

describe('the live part of a catch-up: a message this client already shows goes on', () => {
  const start = (messageId = 'm'): AgentEvent => ({ kind: 'stream-message-start', messageId })
  const block = (blockIndex: number): AgentEvent => ({
    kind: 'stream-block-start',
    blockIndex,
    blockType: 'text'
  })
  const text = (blockIndex: number, t: string): AgentEvent => ({
    kind: 'stream-block-delta',
    blockIndex,
    deltaType: 'text',
    text: t
  })
  const streaming = (...events: AgentEvent[]) => {
    const p = new ChatStreamPosition()
    p.loaded(3)
    events.forEach((e, i) => expect(p.live(e, 3, i + 1)).toBe('apply'))
    return p
  }
  const read = (p: ChatStreamPosition, ...events: AgentEvent[]) =>
    p.snapshot({ afterSeq: 3, liveSeq: 9, events })

  test('nothing new: nothing to apply', () => {
    const p = streaming(start(), block(0), text(0, 'ab'))
    expect(read(p, start(), block(0), text(0, 'ab'))).toEqual([])
  })

  test('only the rest of a block, and blocks it lacks; once', () => {
    const p = streaming(start(), block(0), text(0, 'a'), text(0, 'b'))
    const whole = [start(), block(0), text(0, 'abcd'), block(1), text(1, 'x')]
    expect(read(p, ...whole)).toEqual([text(0, 'cd'), block(1), text(1, 'x')])
    expect(read(p, ...whole)).toEqual([])
  })

  test('the same after a load brought the first part', () => {
    const p = new ChatStreamPosition()
    p.loaded(3)
    const whole = [start(), block(0), text(0, 'ab')]
    expect(read(p, ...whole)).toEqual(whole)
    expect(read(p, ...whole)).toEqual([])
  })

  test('a block, or the message, that ended meanwhile ends here', () => {
    const p = streaming(start(), block(0), text(0, 'a'))
    expect(read(p, start())).toEqual([{ kind: 'stream-block-stop', blockIndex: 0 }])
    expect(read(p)).toEqual([{ kind: 'stream-message-stop' }])
    expect(read(p)).toEqual([])
  })

  test('another message starts over', () => {
    const p = streaming(start(), block(0), text(0, 'a'))
    const next = [start('n'), block(0), text(0, 'a')]
    expect(read(p, ...next)).toEqual(next)
  })
})

describe('a catch-up (the events after this client’s newest, read on reconnect)', () => {
  test('a server behind this client (log restarted elsewhere, or tab unknown): reload', () => {
    const p = new ChatStreamPosition()
    p.loaded(9)
    expect(p.catchUpNeedsReload({ afterSeq: 4, liveSeq: 0, events: [] })).toBe(true)
    expect(p.catchUpNeedsReload({ afterSeq: -1, liveSeq: 0, events: [] })).toBe(true)
  })

  test('the same instance with a lower live counter cannot be: reload', () => {
    const p = new ChatStreamPosition()
    p.loaded(9)
    p.live(status('a'), 9, 20)
    expect(p.catchUpNeedsReload({ afterSeq: 9, liveSeq: 3, events: [status('a', 2)] })).toBe(true)
  })

  test('another instance, the saved log intact: no reload (the log is durable)', () => {
    const p = new ChatStreamPosition()
    p.loaded(9)
    p.live(status('a'), 9, 20)
    expect(p.catchUpNeedsReload({ afterSeq: 12, liveSeq: 1, events: [status('b')] })).toBe(false)
  })
})

test('reset: nothing applied yet', () => {
  const p = new ChatStreamPosition()
  p.loaded(4)
  p.live(status('a'), 4, 2)
  p.reset()
  expect([p.seq, p.liveSeq, p.epoch]).toEqual([-1, 0, null])
})
