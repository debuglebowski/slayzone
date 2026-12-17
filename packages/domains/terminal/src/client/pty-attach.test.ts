import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearPrimedReads, primeRead } from '@slayzone/transport/client'
import { __resetPtyAttachForTest, attachPty, type PtyAttachResult } from './pty-attach'

const snapshot: PtyAttachResult = {
  exists: true,
  state: 'idle' as PtyAttachResult['state'],
  buffer: { chunks: [{ seq: 4, data: 'hi' }], currentSeq: 4 }
}

function hub() {
  return {
    pty: {
      attach: { query: vi.fn(async () => ({ ...snapshot, buffer: null })) },
      exists: { query: vi.fn(async () => true) },
      getState: { query: vi.fn(async () => null) },
      getBufferSince: { query: vi.fn(async () => null) }
    }
  }
}

describe('attachPty with a primed snapshot', () => {
  let client: ReturnType<typeof hub>
  beforeEach(() => {
    __resetPtyAttachForTest()
    client = hub()
    clearPrimedReads(client)
  })

  it("a first attach takes the open's snapshot, marked primed, without asking the hub", async () => {
    primeRead(client, 'pty.attach', { sessionId: 's1', afterSeq: -1 }, { value: snapshot })
    const attached = await attachPty(client, 's1', -1)
    expect(attached).toEqual({ ...snapshot, primed: true })
    expect(client.pty.attach.query).not.toHaveBeenCalled()
  })

  it('the snapshot is used once: a second attach asks the hub', async () => {
    primeRead(client, 'pty.attach', { sessionId: 's1', afterSeq: -1 }, { value: snapshot })
    await attachPty(client, 's1', -1)
    const again = await attachPty(client, 's1', -1)
    expect(again.primed).toBeUndefined()
    expect(client.pty.attach.query).toHaveBeenCalledTimes(1)
  })

  it('a reattach after rendered output never takes it', async () => {
    primeRead(client, 'pty.attach', { sessionId: 's1', afterSeq: -1 }, { value: snapshot })
    await attachPty(client, 's1', 4)
    expect(client.pty.attach.query).toHaveBeenCalledWith({ sessionId: 's1', afterSeq: 4 })
  })

  it('an open that did not carry it (null) falls back to the hub', async () => {
    primeRead(client, 'pty.attach', { sessionId: 's1', afterSeq: -1 }, null)
    const attached = await attachPty(client, 's1', -1)
    expect(attached.primed).toBeUndefined()
    expect(client.pty.attach.query).toHaveBeenCalledTimes(1)
  })
})
