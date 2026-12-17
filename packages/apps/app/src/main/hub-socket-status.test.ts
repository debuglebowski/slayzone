import { describe, expect, it, vi } from 'vitest'
import type { HubHttpRequest, HubTransport } from '@slayzone/hub-auth/client'
import { probeHubSocketStatus } from './hub-socket-status'

const SID = 'Zm9vYmFyYmF6cXV4MTIzND'

function transport(status: number, body: unknown) {
  return vi.fn<HubTransport>(async () => ({
    status,
    header: () => null,
    text: typeof body === 'string' ? body : JSON.stringify(body)
  }))
}

const deps = (t: HubTransport) => ({
  transport: t,
  tokenOf: async (hubId: string) => (hubId === 'remote' ? 'bearer-123' : null),
  registeredUrl: (hubId: string) => (hubId === 'remote' ? 'wss://hub.example.com/trpc' : null)
})

describe('probeHubSocketStatus (main)', () => {
  it("asks the hub's status route about one socket, with the hub's own bearer", async () => {
    const t = transport(200, { known: true, received: 7, heardAgoMs: 20, bufferedBytes: 0 })
    const answer = await probeHubSocketStatus(
      { hubId: 'remote', wsUrl: 'wss://hub.example.com/trpc', sid: SID },
      deps(t)
    )
    expect(answer).toEqual({ known: true, received: 7, heardAgoMs: 20, bufferedBytes: 0 })
    const req = t.mock.calls[0][0] as HubHttpRequest
    expect(req.method).toBe('GET')
    expect(req.url).toBe(`https://hub.example.com/api/trpc-sockets/status?sid=${SID}`)
    expect(req.headers.authorization).toBe('Bearer bearer-123')
  })

  it('never sends a bearer anywhere but the hub it belongs to', async () => {
    const t = transport(200, { known: false })
    const answer = await probeHubSocketStatus(
      { hubId: 'remote', wsUrl: 'wss://elsewhere.example.com/trpc', sid: SID },
      deps(t)
    )
    expect(answer).toBeNull()
    expect(t).not.toHaveBeenCalled()
  })

  it('asks the boot client’s hub only on loopback, and with no bearer', async () => {
    const t = transport(200, { known: false })
    expect(
      await probeHubSocketStatus(
        { hubId: null, wsUrl: 'ws://127.0.0.1:4100/trpc', sid: SID },
        deps(t)
      )
    ).toEqual({ known: false })
    expect((t.mock.calls[0][0] as HubHttpRequest).headers.authorization).toBeUndefined()
    expect(
      await probeHubSocketStatus(
        { hubId: null, wsUrl: 'wss://hub.example.com/trpc', sid: SID },
        deps(t)
      )
    ).toBeNull()
    expect(t).toHaveBeenCalledTimes(1)
  })

  it('an older hub (no such route), a refusal, a bad answer or no answer: cannot say', async () => {
    for (const t of [
      transport(404, 'Not found'),
      transport(401, { error: 'Unauthorized' }),
      transport(200, 'not json'),
      vi.fn<HubTransport>(async () => {
        throw new Error('ECONNREFUSED')
      })
    ]) {
      expect(
        await probeHubSocketStatus(
          { hubId: 'remote', wsUrl: 'wss://hub.example.com/trpc', sid: SID },
          deps(t)
        )
      ).toBeNull()
    }
  })

  it('refuses a malformed socket id without asking', async () => {
    const t = transport(200, { known: false })
    expect(
      await probeHubSocketStatus(
        { hubId: 'remote', wsUrl: 'wss://hub.example.com/trpc', sid: '../x' },
        deps(t)
      )
    ).toBeNull()
    expect(t).not.toHaveBeenCalled()
  })
})
