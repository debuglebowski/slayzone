import { describe, expect, it } from 'vitest'
import { describeHubSocketCloses } from './hub-socket-closes'

const close = (over: Record<string, unknown> = {}) => ({
  hubId: 'h1',
  url: 'wss://hub.example/trpc',
  code: 4401,
  reason: 'signed out',
  wasClean: true,
  openedAt: 0,
  closedAt: 125_000,
  durationMs: 125_000,
  closedBy: 'remote' as const,
  appCode: null,
  appReason: '',
  synthetic: false,
  ...over
})

describe('describeHubSocketCloses', () => {
  it("newest first, with the hub's name, what the code means, how long it lived and who closed it", () => {
    const rows = describeHubSocketCloses(
      [close({ closedAt: 1, code: 1000, reason: '', closedBy: 'app', durationMs: 900 }), close()],
      (id) => (id === 'h1' ? 'Normain' : null)
    )
    expect(rows).toEqual([
      {
        key: '125000:0',
        at: 125_000,
        hub: 'Normain',
        code: '4401 signed out',
        reason: 'signed out',
        lived: '2m 5s',
        by: 'hub'
      },
      {
        key: '1:0',
        at: 1,
        hub: 'Normain',
        code: '1000 normal',
        reason: '',
        lived: '0.9s',
        by: 'this app'
      }
    ])
  })

  it('a hub with no name shows its url host; a lost connection says so', () => {
    const [row] = describeHubSocketCloses(
      [close({ hubId: null, code: 1006, reason: '', wasClean: false, durationMs: 3_600_000 })],
      () => null
    )
    expect(row).toMatchObject({
      hub: 'hub.example',
      code: '1006 lost (no close frame)',
      lived: '1h 0m',
      by: 'hub or network'
    })
  })

  it("names this app's own close with its code and reason, and says when the hub never confirmed it", () => {
    const [row] = describeHubSocketCloses(
      [
        close({
          code: 4100,
          reason: 'peer never acknowledged',
          wasClean: false,
          closedBy: 'app',
          appCode: 4100,
          appReason: 'keepalive: nothing heard after PING',
          synthetic: true
        })
      ],
      () => null
    )
    expect(row).toMatchObject({
      code: '4100 keepalive missed',
      reason: 'keepalive: nothing heard after PING · close never confirmed',
      by: 'this app'
    })
  })
})
