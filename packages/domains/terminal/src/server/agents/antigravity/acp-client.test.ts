import { describe, expect, it, vi } from 'vitest'
import { AcpClient, AcpRpcError } from './acp-client'

describe('AcpClient', () => {
  it('correlates numeric and string response ids', async () => {
    const written: string[] = []
    const client = new AcpClient({ write: (line) => written.push(line) })

    const p1 = client.request<{ ok: boolean }>('initialize', { protocolVersion: 1 })
    const sent = JSON.parse(written[0])
    expect(sent.method).toBe('initialize')
    expect(sent.id).toBe(1)

    client.handleLine(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { ok: true } }))
    await expect(p1).resolves.toEqual({ ok: true })
  })

  it('rejects with AcpRpcError on JSON-RPC error response', async () => {
    const client = new AcpClient({ write: () => {} })
    const p = client.request('session/resume', { sessionId: 'missing' })
    client.handleLine(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        error: { code: -32000, message: 'session not found' }
      })
    )
    await expect(p).rejects.toBeInstanceOf(AcpRpcError)
    await expect(p).rejects.toMatchObject({ code: -32000, message: 'session not found' })
  })

  it('preserves string ids on server->client requests and responses', () => {
    const written: string[] = []
    const onServerRequest = vi.fn()
    const client = new AcpClient({
      write: (line) => written.push(line),
      onServerRequest
    })

    client.handleLine(
      JSON.stringify({
        jsonrpc: '2.0',
        id: '1',
        method: 'session/request_permission',
        params: { sessionId: 's1' }
      })
    )
    expect(onServerRequest).toHaveBeenCalledWith(
      'session/request_permission',
      { sessionId: 's1' },
      '1'
    )
    client.respond('1', { outcome: { outcome: 'selected', optionId: 'allow' } })
    expect(JSON.parse(written[0])).toEqual({
      jsonrpc: '2.0',
      id: '1',
      result: { outcome: { outcome: 'selected', optionId: 'allow' } }
    })
  })

  it('routes notifications without consuming them in handleControlLine', () => {
    const onNotification = vi.fn()
    const client = new AcpClient({ write: () => {}, onNotification })
    const notif = JSON.stringify({
      jsonrpc: '2.0',
      method: 'session/update',
      params: { sessionId: 's1' }
    })
    expect(client.handleControlLine(notif)).toBe(false)
    expect(onNotification).not.toHaveBeenCalled()
    client.handleLine(notif)
    expect(onNotification).toHaveBeenCalledWith('session/update', { sessionId: 's1' })
  })

  it('consumes correlated responses in handleControlLine', async () => {
    const client = new AcpClient({ write: () => {} })
    const p = client.request('session/list')
    const resp = JSON.stringify({ jsonrpc: '2.0', id: 1, result: { sessions: [] } })
    expect(client.handleControlLine(resp)).toBe(true)
    await expect(p).resolves.toEqual({ sessions: [] })
  })

  it('reports malformed lines via onParseError and rejects pending on dispose', async () => {
    const onParseError = vi.fn()
    const client = new AcpClient({ write: () => {}, onParseError })
    client.handleLine('not json')
    expect(onParseError).toHaveBeenCalledTimes(1)
    const p = client.request('session/new')
    client.dispose()
    await expect(p).rejects.toThrow(/closed/i)
  })
})
