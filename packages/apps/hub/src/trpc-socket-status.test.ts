/**
 * What the hub says of one `/trpc` socket (`@slayzone/trpc-server/socket-status`): an
 * app judges a silent socket by it, never by whether the hub answers at all.
 */
import { EventEmitter } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it } from 'vitest'
import { createTrpcSocketStatus } from './trpc-socket-status'

const SID_A = 'AAAAAAAAAAAAAAAAAAAAAA'
const SID_B = 'BBBBBBBBBBBBBBBBBBBBBB'

class FakeSocket extends EventEmitter {
  readyState = 1
  bufferedAmount = 0
  close() {
    this.readyState = 3
    this.emit('close')
  }
}

function setup(owners = new Map<FakeSocket, string | null>()) {
  let t = 1_000
  const status = createTrpcSocketStatus<FakeSocket>({
    ownerOf: (s) => owners.get(s) ?? null,
    now: () => t
  })
  return { status, owners, advance: (ms: number) => (t += ms) }
}

const open = { authRequired: false, userId: null }

describe('trpc socket status', () => {
  it('counts the frames a socket sent, says when it was last heard and what is still queued to it', () => {
    const { status, advance } = setup()
    const ws = new FakeSocket()
    status.track(ws, `/trpc?clientApi=1&sid=${SID_A}`)
    ws.emit('message', 'x')
    ws.emit('message', 'PING')
    advance(250)
    ws.bufferedAmount = 1_500_000
    expect(status.status(SID_A, open)).toEqual({
      known: true,
      received: 2,
      heardAgoMs: 250,
      bufferedBytes: 1_500_000
    })
  })

  it('forgets a socket once it closes, and never knows one without an id', () => {
    const { status } = setup()
    const ws = new FakeSocket()
    status.track(ws, `/trpc?sid=${SID_A}`)
    ws.close()
    expect(status.status(SID_A, open)).toEqual({ known: false })
    status.track(new FakeSocket(), '/trpc?sid=not-an-id')
    status.track(new FakeSocket(), '/trpc')
    expect(status.size()).toBe(0)
  })

  it('keeps the first socket of an id while it is open (a second one cannot take it over)', () => {
    const { status } = setup()
    const first = new FakeSocket()
    const second = new FakeSocket()
    status.track(first, `/trpc?sid=${SID_A}`)
    status.track(second, `/trpc?sid=${SID_A}`)
    second.emit('message', 'x')
    expect(status.status(SID_A, open)).toMatchObject({ known: true, received: 0 })
  })

  it("on a hub with login, answers only for the asking account's sockets — the same way for any other", () => {
    const { status, owners } = setup()
    const mine = new FakeSocket()
    const theirs = new FakeSocket()
    owners.set(mine, 'alice')
    owners.set(theirs, 'bob')
    status.track(mine, `/trpc?sid=${SID_A}`)
    status.track(theirs, `/trpc?sid=${SID_B}`)
    const alice = { authRequired: true, userId: 'alice' }
    expect(status.status(SID_A, alice)).toMatchObject({ known: true })
    expect(status.status(SID_B, alice)).toEqual({ known: false })
    expect(status.status('CCCCCCCCCCCCCCCCCCCCCC', alice)).toEqual({ known: false })
    // No account (no bearer verified): nothing.
    expect(status.status(SID_A, { authRequired: true, userId: null })).toEqual({ known: false })
  })

  it('answers GET on its path only, with no-store, and the same body for unknown and foreign sockets', () => {
    const { status, owners } = setup()
    const theirs = new FakeSocket()
    owners.set(theirs, 'bob')
    status.track(theirs, `/trpc?sid=${SID_B}`)
    const respond = (url: string, method = 'GET') => {
      let code = 0
      let headers: Record<string, string> = {}
      let body = ''
      const res = {
        writeHead: (c: number, h: Record<string, string>) => {
          code = c
          headers = h
        },
        end: (b: string) => (body = b)
      } as unknown as ServerResponse
      const handled = status.handle({ url, method } as IncomingMessage, res, {
        authRequired: true,
        userId: 'alice'
      })
      return { handled, code, headers, body }
    }
    expect(respond('/api/other').handled).toBe(false)
    const foreign = respond(`/api/trpc-sockets/status?sid=${SID_B}`)
    const unknown = respond(`/api/trpc-sockets/status?sid=${SID_A}`)
    expect(foreign).toMatchObject({ handled: true, code: 200, body: '{"known":false}' })
    expect(foreign.headers['cache-control']).toBe('no-store')
    expect(unknown.body).toBe(foreign.body)
    expect(respond(`/api/trpc-sockets/status?sid=${SID_B}`, 'POST')).toMatchObject({
      handled: true,
      code: 405
    })
  })
})
