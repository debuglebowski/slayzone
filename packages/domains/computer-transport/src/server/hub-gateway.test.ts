/**
 * Loopback tests: a real in-process `ws` server wired to the hub gateway,
 * exercised by the real computer dialer — no app, no network beyond 127.0.0.1.
 */
import WebSocket from 'ws'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  runWithSecurityContext,
  securityEvent,
  setSecurityLogSink
} from '@slayzone/platform/security-log'
import { createMemoryCredentialStore } from '../client/credential-store'
import { DEFAULT_PTY_DATA_WATERMARKS, HubDialer, type HubDialerOptions } from '../client/hub-dialer'
import { ComputerTransportErrorCodes, HubToComputerMethods } from '../shared/frames'
import {
  JSON_RPC_INTERNAL_ERROR,
  JSON_RPC_METHOD_NOT_FOUND,
  RpcError,
  RpcTimeoutError
} from '../shared/rpc'
import {
  ComputerUpdatePendingError,
  PTY_OUTPUT_RATE_REPORT_FPS,
  PTY_WRITE_SLOW_MS
} from './hub-gateway'
import { startLoopbackHub, type LoopbackHub } from '../testing/loopback'

const IDENTITY = {
  name: 'test-computer',
  platform: 'darwin-arm64',
  version: '0.0.0',
  capabilities: ['pty']
}

const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!()
  vi.useRealTimers()
})

function makeDialer(url: string, overrides: Partial<HubDialerOptions> = {}): HubDialer {
  const dialer = new HubDialer({
    url,
    identity: IDENTITY,
    credentialStore: createMemoryCredentialStore(),
    joinToken: 'jt-valid',
    heartbeatIntervalMs: 0, // most tests drive liveness explicitly
    backoff: { initialDelayMs: 10, maxDelayMs: 50, multiplier: 2, jitterRatio: 0 },
    ...overrides
  })
  cleanups.push(() => dialer.stop())
  return dialer
}

async function startHub(...args: Parameters<typeof startLoopbackHub>): Promise<LoopbackHub> {
  const hub = await startLoopbackHub(...args)
  cleanups.push(() => hub.close())
  return hub
}

describe('enrollment', () => {
  it('happy path: enroll mints credentials, registers the computer, persists creds', async () => {
    const hub = await startHub()
    const store = createMemoryCredentialStore()
    const enrolled = hub.gateway.events.once('computer-enrolled')
    const dialer = makeDialer(hub.url, { credentialStore: store })
    dialer.start()

    const connected = await dialer.events.once('connected')
    expect(connected.mode).toBe('enroll')
    expect(connected.computerId).toBe('computer-1')
    expect(dialer.computerId).toBe('computer-1')
    expect(dialer.state).toBe('connected')

    const { computer } = await enrolled
    expect(computer).toMatchObject({
      computerId: 'computer-1',
      name: 'test-computer',
      platform: 'darwin-arm64',
      version: '0.0.0',
      capabilities: ['pty'],
      authMode: 'enroll'
    })
    expect(hub.gateway.listComputers().map((r) => r.computerId)).toEqual(['computer-1'])

    const saved = await store.load()
    expect(saved?.computerId).toBe('computer-1')
    expect(saved?.apiKey).toMatch(/^key-/)
    expect(hub.auth.byApiKey.has(saved!.apiKey)).toBe(true)
  })

  it('bad join token: enrollment is refused with unauthorized and the dialer gives up (fatal)', async () => {
    const hub = await startHub()
    const dialer = makeDialer(hub.url, { joinToken: 'jt-WRONG' })
    const errorEvent = dialer.events.once('error')
    dialer.start()

    const { error, fatal, reason } = await errorEvent
    expect(fatal).toBe(true)
    // Assert the machine-readable reason, not the prose: an operator-facing message
    // should be free to change without breaking a test.
    expect(reason).toBe('needs-re-enrollment')
    expect(error.message).toContain('bad join token')

    await dialer.events.once('disconnected')
    expect(dialer.state).toBe('stopped')
    expect(hub.gateway.listComputers()).toEqual([])
  })

  it('protocol version mismatch is refused with protocolMismatch', async () => {
    const hub = await startHub()
    const ws = new WebSocket(hub.url)
    cleanups.push(() => ws.terminate())
    await new Promise<void>((resolve) => ws.once('open', () => resolve()))
    const reply = new Promise<Record<string, unknown>>((resolve) =>
      ws.once('message', (data) => resolve(JSON.parse(data.toString())))
    )
    ws.send(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'enroll',
        params: {
          joinToken: 'jt-valid',
          name: 'n',
          platform: 'p',
          version: 'v',
          capabilities: [],
          protocolVersion: 99
        }
      })
    )
    const frame = await reply
    expect((frame.error as { code: number }).code).toBe(
      ComputerTransportErrorCodes.protocolMismatch
    )
  })
})

describe('reconnect auth (hello)', () => {
  it('learns file-hash support on upgrade without re-enrolling the computer', async () => {
    const hub = await startHub()
    const store = createMemoryCredentialStore()
    const first = makeDialer(hub.url, { credentialStore: store })
    first.start()
    await first.events.once('connected')
    await first.stop()

    const upgraded = makeDialer(hub.url, {
      credentialStore: store,
      identity: { ...IDENTITY, aiConfigHashFiles: true }
    })
    upgraded.start()
    expect((await upgraded.events.once('connected')).mode).toBe('hello')
    expect(hub.gateway.listComputers()[0]).toMatchObject({
      computerId: 'computer-1',
      aiConfigHashFiles: true
    })
    expect(hub.auth.enrollCalls).toHaveLength(1)
    // The enrollment predates this feature. Its stored tags are not a live claim.
    expect(hub.auth.enrollCalls[0]!.capabilities).not.toContain('agentConfig.hashFiles')
  })

  it('a dialer with stored credentials reconnects via hello', async () => {
    const hub = await startHub()
    const store = createMemoryCredentialStore()
    const first = makeDialer(hub.url, { credentialStore: store })
    first.start()
    await first.events.once('connected')
    const disconnected = hub.gateway.events.once('computer-disconnected')
    await first.stop()
    await disconnected
    expect(hub.gateway.listComputers()).toEqual([])

    const second = makeDialer(hub.url, { credentialStore: store })
    const reconnected = hub.gateway.events.once('computer-connected')
    second.start()
    const connected = await second.events.once('connected')
    expect(connected.mode).toBe('hello')
    expect(connected.computerId).toBe('computer-1')
    expect((await reconnected).computer.authMode).toBe('hello')
    expect(hub.auth.enrollCalls).toHaveLength(1) // no re-enroll
  })

  it('carries the computer process epoch through both enroll and hello', async () => {
    // The epoch is what lets the hub tell "my socket dropped" from "the computer
    // died" — a reconnect reporting the SAME one proves the process holding the
    // pty sessions never went away, so they can be reattached instead of being
    // declared dead. It has to survive the hello path too: that is the one a
    // reconnect actually uses.
    const hub = await startHub()
    const store = createMemoryCredentialStore()
    const enrolled = hub.gateway.events.once('computer-connected')
    const first = makeDialer(hub.url, { credentialStore: store, epoch: 'epoch-xyz' })
    first.start()
    await first.events.once('connected')
    expect((await enrolled).computer).toMatchObject({ authMode: 'enroll', epoch: 'epoch-xyz' })

    const disconnected = hub.gateway.events.once('computer-disconnected')
    await first.stop()
    await disconnected

    const rejoined = hub.gateway.events.once('computer-connected')
    const second = makeDialer(hub.url, { credentialStore: store, epoch: 'epoch-xyz' })
    second.start()
    await second.events.once('connected')
    expect((await rejoined).computer).toMatchObject({ authMode: 'hello', epoch: 'epoch-xyz' })
  })

  it('a second live PROCESS claiming the same computer is refused, not allowed to take over', async () => {
    // Two processes sharing one credential store (an orphaned app's computer and
    // the next app's) used to supersede each other on every reconnect. Each
    // takeover disposed every session of the loser — "Process exited with code 1"
    // on every task, over and over. The incumbent keeps the id; the newcomer
    // retries until it is gone.
    const hub = await startHub()
    const store = createMemoryCredentialStore()
    const incumbent = makeDialer(hub.url, { credentialStore: store, epoch: 'epoch-A' })
    incumbent.start()
    await incumbent.events.once('connected')

    const disconnects: string[] = []
    hub.gateway.events.on('computer-disconnected', ({ reason }) => disconnects.push(reason))
    const intruder = makeDialer(hub.url, { credentialStore: store, epoch: 'epoch-B' })
    const errors: boolean[] = []
    intruder.events.on('error', ({ fatal }) => errors.push(fatal))
    intruder.start()
    await intruder.events.once('reconnect-scheduled')

    expect(incumbent.state).toBe('connected')
    expect(disconnects).toEqual([])
    expect(errors).not.toContain(true) // refusal is transient, never needs-re-enrollment
    expect(hub.gateway.listComputers()[0]).toMatchObject({ epoch: 'epoch-A' })

    // Once the incumbent is gone, the waiting process gets in on its next retry.
    const takeover = hub.gateway.events.once('computer-connected')
    await incumbent.stop()
    expect((await takeover).computer).toMatchObject({ authMode: 'hello', epoch: 'epoch-B' })
  })

  it('the SAME process reconnecting over a live-looking socket still supersedes it', async () => {
    // A half-open socket from a network blip: same epoch ⇒ same process, so the
    // new socket is the real one.
    const hub = await startHub()
    const store = createMemoryCredentialStore()
    const first = makeDialer(hub.url, { credentialStore: store, epoch: 'epoch-A' })
    first.start()
    await first.events.once('connected')

    const superseded = hub.gateway.events.once('computer-disconnected')
    const second = makeDialer(hub.url, { credentialStore: store, epoch: 'epoch-A' })
    second.start()
    await second.events.once('connected')
    expect((await superseded).reason).toBe('superseded-by-reconnect')
  })

  it('stale api key falls back to enroll when a join token is present', async () => {
    const hub = await startHub()
    const store = createMemoryCredentialStore({ computerId: 'computer-old', apiKey: 'key-revoked' })
    const dialer = makeDialer(hub.url, { credentialStore: store })
    dialer.start()
    const connected = await dialer.events.once('connected')
    expect(connected.mode).toBe('enroll')
    expect(hub.auth.helloCalls).toEqual(['key-revoked'])
    expect((await store.load())?.computerId).toBe('computer-1')
  })
})

describe('hub → computer requests', () => {
  it('returns binary artifact ranges over the socket and leaves other replies alone', async () => {
    const bytes = Buffer.from([0, 23, 128, 255])
    const result = { data: bytes.toString('base64'), size: bytes.length, offset: 0, eof: true }
    const hub = await startHub()
    const dialer = makeDialer(hub.url, { onHubRequest: async () => result })
    dialer.start()
    await dialer.events.once('connected')
    const range = { kind: 'artifact.invoke', value: { method: 'readRange' } }

    await expect(
      hub.gateway.request('computer-1', HubToComputerMethods.chatRequest, range)
    ).resolves.toEqual({ ...result, data: bytes })
    await expect(hub.gateway.request('computer-1', 'other', range)).resolves.toEqual(result)
  })

  it('exec commands round-trip and correlate out-of-order responses', async () => {
    const hub = await startHub()
    const resolvers = new Map<string, (v: unknown) => void>()
    const dialer = makeDialer(hub.url, {
      onHubRequest: (method, params) => {
        if (method === 'pty.kill') {
          const { sessionId } = params as { sessionId: string }
          return new Promise((resolve) => resolvers.set(sessionId, resolve))
        }
        throw new RpcError(ComputerTransportErrorCodes.unimplemented, `unimplemented: ${method}`)
      }
    })
    dialer.start()
    await dialer.events.once('connected')

    const a = hub.gateway.request('computer-1', 'pty.kill', { sessionId: 'a' })
    const b = hub.gateway.request('computer-1', 'pty.kill', { sessionId: 'b' })
    await vi.waitFor(() => expect(resolvers.size).toBe(2))
    resolvers.get('b')!({ killed: 'b' })
    resolvers.get('a')!({ killed: 'a' })
    await expect(b).resolves.toEqual({ killed: 'b' })
    await expect(a).resolves.toEqual({ killed: 'a' })

    // RpcError from the handler propagates code + message to the hub side.
    const err = await hub.gateway.request('computer-1', 'pty.spawn', { sessionId: 's' }).then(
      () => null,
      (e: unknown) => e
    )
    expect(err).toBeInstanceOf(RpcError)
    expect((err as RpcError).code).toBe(ComputerTransportErrorCodes.unimplemented)
  })

  // A standalone computer whose old session host survived its update (it is only
  // replaced once idle) answers the newer methods — git.op, exec.run, usage.collect …
  // — with JSON-RPC "method not found". Shown as is, the git panel and processes
  // fail with a raw protocol error; it is an update still pending.
  it("a method the computer's host predates: a clear update-pending error", async () => {
    const hub = await startHub()
    const dialer = makeDialer(hub.url, {
      onHubRequest: (method) => {
        throw new RpcError(JSON_RPC_METHOD_NOT_FOUND, `Method not found: ${method}`)
      }
    })
    dialer.start()
    await dialer.events.once('connected')
    const err = await hub.gateway.request('computer-1', 'git.op', { op: 'getStatusSummary' }).then(
      () => null,
      (e: unknown) => e
    )
    expect(err).toBeInstanceOf(ComputerUpdatePendingError)
    expect((err as RpcError).code, 'still detectable as method-not-found').toBe(
      JSON_RPC_METHOD_NOT_FOUND
    )
    expect((err as Error).message).toMatch(/update/i)
    expect((err as Error).message).toMatch(/git\.op/)
    expect((err as Error).message).not.toMatch(/^Method not found/)
  })

  // Round-3 F4: what a real computer (this release and v0.37.2) answers for a method
  // it does not have is NOT -32601 — its dispatcher throws `-32001 unimplemented:
  // <method>` (pinned by the computer's own main.test). That is the case to map; the
  // code is kept, since the "older computer" fallbacks match on it.
  it('the real computer answer (-32001 "unimplemented: <method>"): update pending, naming its version', async () => {
    const hub = await startHub()
    const dialer = makeDialer(hub.url, {
      onHubRequest: (method) => {
        throw new RpcError(ComputerTransportErrorCodes.unimplemented, `unimplemented: ${method}`)
      }
    })
    dialer.start()
    await dialer.events.once('connected')
    const err = await hub.gateway.request('computer-1', 'usage.collect', { cursors: {} }).then(
      () => null,
      (e: unknown) => e
    )
    expect(err).toBeInstanceOf(ComputerUpdatePendingError)
    expect((err as RpcError).code, 'the fallbacks still match it').toBe(
      ComputerTransportErrorCodes.unimplemented
    )
    expect((err as Error).message).toMatch(/usage\.collect/)
    expect((err as Error).message, "names the computer's version").toMatch(/0\.0\.0/)
    expect((err as Error).message).not.toMatch(/^unimplemented/)
  })

  // A connection's methods never change: its connector is bound to one session host
  // (a replaced host brings a new connector, so a new connection). A method it said it
  // lacks fails at once on that connection — no round trip per poll (gh.account was
  // asked every 2 min of a computer that could never answer it) — until it reconnects.
  it('a method the computer lacks is not asked again on that connection; a reconnect clears it', async () => {
    const hub = await startHub()
    const store = createMemoryCredentialStore()
    const asked: string[] = []
    const lacking = (method: string) => {
      asked.push(method)
      if (method === 'gh.account')
        throw new RpcError(ComputerTransportErrorCodes.unimplemented, `unimplemented: ${method}`)
      return { ok: true }
    }
    const first = makeDialer(hub.url, { credentialStore: store, onHubRequest: lacking })
    first.start()
    await first.events.once('connected')
    const call = (method: string) =>
      hub.gateway.request('computer-1', method, {}).then(
        () => null,
        (e: unknown) => e
      )

    expect(await call('gh.account')).toBeInstanceOf(ComputerUpdatePendingError)
    expect(hub.gateway.lacksMethod('computer-1', 'gh.account')).toBe(true)
    const again = await call('gh.account')
    expect(again).toBeInstanceOf(ComputerUpdatePendingError)
    expect((again as RpcError).code).toBe(ComputerTransportErrorCodes.unimplemented)
    expect(asked, 'asked once').toEqual(['gh.account'])
    expect(await call('pty.list'), 'other methods still go').toBeNull()
    expect(asked).toEqual(['gh.account', 'pty.list'])

    const disconnected = hub.gateway.events.once('computer-disconnected')
    await first.stop()
    await disconnected
    const updated = makeDialer(hub.url, {
      credentialStore: store,
      onHubRequest: (method) => {
        asked.push(method)
        return { ok: true }
      }
    })
    updated.start()
    await updated.events.once('connected')
    expect(hub.gateway.lacksMethod('computer-1', 'gh.account')).toBe(false)
    expect(await call('gh.account')).toBeNull()
    expect(asked).toEqual(['gh.account', 'pty.list', 'gh.account'])
  })

  it('an update pending: the handshake said only maintenance works (until it reconnects)', async () => {
    const hub = await startHub()
    const dialer = makeDialer(hub.url, { identity: { ...IDENTITY, chatRuntimeReady: false } })
    dialer.start()
    await dialer.events.once('connected')
    expect(hub.gateway.isUpdatePending('computer-1')).toBe(true)
    expect(hub.gateway.isUpdatePending('computer-2'), 'not connected: not known').toBe(false)
  })

  it('another -32001 (not an unknown method) is left as is', async () => {
    const hub = await startHub()
    const dialer = makeDialer(hub.url, {
      onHubRequest: () => {
        throw new RpcError(
          ComputerTransportErrorCodes.unimplemented,
          'pty.doctor: not supported here'
        )
      }
    })
    dialer.start()
    await dialer.events.once('connected')
    const err = await hub.gateway.request('computer-1', 'pty.doctor', {}).then(
      () => null,
      (e: unknown) => e
    )
    expect(err).not.toBeInstanceOf(ComputerUpdatePendingError)
    expect((err as Error).message).toBe('pty.doctor: not supported here')
  })

  it('requests time out when the computer never answers', async () => {
    const hub = await startHub()
    const dialer = makeDialer(hub.url, {
      onHubRequest: () => new Promise(() => {}) // never resolves
    })
    dialer.start()
    await dialer.events.once('connected')

    const err = await hub.gateway
      .request('computer-1', 'pty.resize', { sessionId: 's', cols: 80, rows: 24 }, 50)
      .then(
        () => null,
        (e: unknown) => e
      )
    expect(err).toBeInstanceOf(RpcTimeoutError)
  })

  it('requests to unknown computers reject with unknownComputer', async () => {
    const hub = await startHub()
    const err = await hub.gateway.request('computer-nope', 'ping').then(
      () => null,
      (e: unknown) => e
    )
    expect(err).toBeInstanceOf(RpcError)
    expect((err as RpcError).code).toBe(ComputerTransportErrorCodes.unknownComputer)
  })

  it('ping is answered by the dialer without an onHubRequest handler', async () => {
    const hub = await startHub()
    const dialer = makeDialer(hub.url, { onHubRequest: undefined })
    dialer.start()
    await dialer.events.once('connected')
    const pong = await hub.gateway.request<{ ts: number }>('computer-1', 'ping', { ts: 1 })
    expect(typeof pong.ts).toBe('number')
    // …and every exec command is -32001 unimplemented by default.
    const err = await hub.gateway.request('computer-1', 'fs.readFile', { path: '/x' }).then(
      () => null,
      (e: unknown) => e
    )
    expect((err as RpcError).code).toBe(ComputerTransportErrorCodes.unimplemented)
  })
})

// G2: ONE owner check for every hub→computer request — the gateway's request door,
// which every routed procedure (git, gh, AI config, test scan, turn git, fs, exec,
// processes, terminals) goes through. Enumerated from the method table itself, so a
// new method cannot slip past it.
describe('the request authorizer: the one door', () => {
  it('every method: refused before it is sent when the authorizer refuses', async () => {
    const authorizeRequest = vi.fn(async (_computerId: string, _method: string) => {
      throw new Error('not your computer')
    })
    const hub = await startHub({ authorizeRequest })
    const commands = vi.fn(async () => ({ ok: true }))
    const dialer = makeDialer(hub.url, { onHubRequest: commands })
    dialer.start()
    await dialer.events.once('connected')
    const methods = Object.values(HubToComputerMethods)
    expect(methods.length).toBeGreaterThan(40)
    for (const method of methods) {
      await expect(hub.gateway.request('computer-1', method, {}), method).rejects.toThrow(
        'not your computer'
      )
    }
    expect(commands).not.toHaveBeenCalled()
    expect(authorizeRequest).toHaveBeenCalledTimes(methods.length)
    expect(authorizeRequest).toHaveBeenCalledWith('computer-1', HubToComputerMethods.gitOp)
  })

  it('an admitted request is sent, asked once', async () => {
    const authorizeRequest = vi.fn(async () => undefined)
    const hub = await startHub({ authorizeRequest })
    const commands = vi.fn(async () => ({ ok: true }))
    const dialer = makeDialer(hub.url, { onHubRequest: commands })
    dialer.start()
    await dialer.events.once('connected')
    await expect(hub.gateway.request('computer-1', 'fs.writeFile', {})).resolves.toEqual({
      ok: true
    })
    expect(authorizeRequest).toHaveBeenCalledTimes(1)
    expect(commands).toHaveBeenCalledTimes(1)
  })
})

describe('request barriers', () => {
  it('waits before sending; a failed barrier never sends the command', async () => {
    let release!: () => void
    const barrier = new Promise<void>((resolve) => {
      release = resolve
    })
    let refuse = false
    const gate = vi.fn(async () => {
      if (refuse) throw new Error('Reconciliation pending')
      await barrier
    })
    const hub = await startHub({ beforeRequest: gate })
    const commands = vi.fn(async () => ({ ok: true }))
    const dialer = makeDialer(hub.url, { onHubRequest: commands })
    dialer.start()
    await dialer.events.once('connected')
    const pending = hub.gateway.request('computer-1', 'fs.writeFile', {
      path: '/x',
      content: 'data'
    })
    await vi.waitFor(() => expect(gate).toHaveBeenCalled())
    expect(commands).not.toHaveBeenCalled()
    release()
    await expect(pending).resolves.toEqual({ ok: true })
    refuse = true
    await expect(hub.gateway.request('computer-1', 'proc.spawn', {})).rejects.toThrow(
      'Reconciliation pending'
    )
    expect(commands).toHaveBeenCalledTimes(1)
  })

  it('does not send a waiting command to a replacement connection', async () => {
    let release!: () => void
    const barrier = new Promise<void>((resolve) => {
      release = resolve
    })
    const hub = await startHub({ beforeRequest: async () => barrier })
    const store = createMemoryCredentialStore(),
      commands = vi.fn(async () => null)
    const original = makeDialer(hub.url, { credentialStore: store, onHubRequest: commands })
    original.start()
    await original.events.once('connected')
    const pending = hub.gateway.request('computer-1', 'fs.writeFile', {})
    // Attach the rejection handler before intentionally closing the socket.
    const outcome = pending.then(
      () => null,
      (error: unknown) => error
    )
    await original.stop()
    const replacement = makeDialer(hub.url, { credentialStore: store, onHubRequest: commands })
    replacement.start()
    await replacement.events.once('connected')
    release()
    expect(await outcome).toEqual(
      expect.objectContaining({ message: expect.stringMatching(/connection.*changed|disconnect/i) })
    )
    expect(commands).not.toHaveBeenCalled()
  })
})

describe('computer → hub notifications', () => {
  it('pty.data seq is preserved end-to-end and in order', async () => {
    const hub = await startHub()
    const dialer = makeDialer(hub.url)
    dialer.start()
    await dialer.events.once('connected')

    const received: Array<{
      computerId: string
      sessionId: string
      seq: number
      data: string
    }> = []
    hub.gateway.events.on('pty.data', (payload) => received.push(payload))
    for (const seq of [1, 2, 3]) {
      expect(dialer.notify('pty.data', { sessionId: 'sess-1', seq, data: `chunk-${seq}` })).toBe(
        true
      )
    }
    await vi.waitFor(() => expect(received).toHaveLength(3))
    expect(received.map((r) => r.seq)).toEqual([1, 2, 3])
    expect(received[0]).toEqual({
      computerId: 'computer-1',
      sessionId: 'sess-1',
      seq: 1,
      data: 'chunk-1'
    })

    const exit = hub.gateway.events.once('pty.exit')
    dialer.notify('pty.exit', { sessionId: 'sess-1', exitCode: 0 })
    expect(await exit).toMatchObject({ computerId: 'computer-1', sessionId: 'sess-1', exitCode: 0 })
  })
})

describe('malformed frames', () => {
  it('garbage from a socket surfaces as protocol-error and never crashes the gateway', async () => {
    const hub = await startHub()
    const protocolErrors: Array<{ detail: string }> = []
    hub.gateway.events.on('protocol-error', (e) => protocolErrors.push(e))

    const raw = new WebSocket(hub.url)
    cleanups.push(() => raw.terminate())
    await new Promise<void>((resolve) => raw.once('open', () => resolve()))
    raw.send('garbage{')
    raw.send(JSON.stringify([1, 2, 3]))
    raw.send(JSON.stringify({ jsonrpc: '2.0' })) // no method, no id
    raw.send(
      JSON.stringify({
        jsonrpc: '2.0',
        method: 'pty.data',
        params: { sessionId: 's', seq: 1, data: 'x' }
      })
    ) // pre-auth notification
    await vi.waitFor(() => expect(protocolErrors.length).toBeGreaterThanOrEqual(4))

    // Gateway still fully functional afterwards.
    const dialer = makeDialer(hub.url)
    dialer.start()
    await dialer.events.once('connected')
    expect(hub.gateway.listComputers()).toHaveLength(1)
  })

  it('pre-auth requests other than enroll/hello are refused with unauthorized', async () => {
    const hub = await startHub()
    const raw = new WebSocket(hub.url)
    cleanups.push(() => raw.terminate())
    await new Promise<void>((resolve) => raw.once('open', () => resolve()))
    const reply = new Promise<Record<string, unknown>>((resolve) =>
      raw.once('message', (data) => resolve(JSON.parse(data.toString())))
    )
    raw.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'heartbeat', params: {} }))
    expect(((await reply).error as { code: number }).code).toBe(
      ComputerTransportErrorCodes.unauthorized
    )
  })

  it('malformed pty.data notifications are dropped with protocol-error, valid ones still flow', async () => {
    const hub = await startHub()
    const dialer = makeDialer(hub.url)
    dialer.start()
    await dialer.events.once('connected')

    const protocolError = hub.gateway.events.once('protocol-error')
    dialer.notify('pty.data', { sessionId: 'x', seq: 'NaN-ish', data: 5 }) // wrong types
    expect((await protocolError).detail).toContain('pty.data')

    const ok = hub.gateway.events.once('pty.data')
    dialer.notify('pty.data', { sessionId: 'x', seq: 1, data: 'fine' })
    expect((await ok).seq).toBe(1)
  })
})

describe('heartbeat-loss detection (hub side)', () => {
  it('a silent computer is terminated and reported as computer-lost', async () => {
    vi.useFakeTimers()
    const hub = await startHub({ heartbeatTimeoutMs: 5_000 })
    const dialer = makeDialer(hub.url, { heartbeatIntervalMs: 0 }) // never heartbeats
    dialer.start()
    await dialer.events.once('connected')
    expect(hub.gateway.listComputers()).toHaveLength(1)

    const lost = hub.gateway.events.once('computer-lost')
    const disconnected = hub.gateway.events.once('computer-disconnected')
    await vi.advanceTimersByTimeAsync(5_001)
    expect(await lost).toEqual({ computerId: 'computer-1', reason: 'heartbeat-timeout' })
    expect((await disconnected).reason).toBe('heartbeat-timeout')
    expect(hub.gateway.listComputers()).toEqual([])
  })

  it('a frozen process (host sleep) re-arms the watchdog instead of declaring the computer lost', async () => {
    // Closing the laptop lid froze both processes. On wake the watchdog fired
    // with a wall-clock delta of however long the machine slept, read that as
    // "silent past the window", and disposed every terminal session on the
    // computer as exitCode 1 — while the computer and its agents were still alive.
    vi.useFakeTimers()
    const hub = await startHub({ heartbeatTimeoutMs: 5_000 })
    const dialer = makeDialer(hub.url, { heartbeatIntervalMs: 0 }) // never heartbeats
    // Silent for real: on resume the hub pings to confirm liveness, and an answer
    // is proof of life that legitimately buys another window. A dialer that answers
    // lands that reply at whatever fake-timer yield real I/O reaches — 5_001 when
    // idle (reaped at 10_001), 7_000 under load (not reaped) — so the outcome
    // would hinge on machine load instead of the guard under test.
    vi.spyOn(
      dialer as unknown as { handleHubRequest(...args: unknown[]): void },
      'handleHubRequest'
    ).mockImplementation(() => undefined)
    let lost = false
    hub.gateway.events.on('computer-lost', () => {
      lost = true
    })
    dialer.start()
    await dialer.events.once('connected')

    // Host asleep for 20 minutes: the wall clock jumps, but the watchdog's timer
    // only ever counted its own 5s delay. `setSystemTime` moves Date.now()
    // WITHOUT the timer clock, which is exactly what a frozen process observes.
    vi.setSystemTime(Date.now() + 20 * 60_000)
    await vi.advanceTimersByTimeAsync(5_001)

    expect(lost).toBe(false)
    expect(hub.gateway.listComputers()).toHaveLength(1)

    // The guard buys exactly ONE fresh window — it defers the decision, it does
    // not disable it. A computer that is still silent afterwards is reaped.
    await vi.advanceTimersByTimeAsync(5_001)
    expect(lost).toBe(true)
    expect(hub.gateway.listComputers()).toEqual([])
  })

  it('heartbeats keep the computer alive past the watchdog window', async () => {
    // Real timers: heartbeat round-trips are I/O, which a fake clock outpaces.
    const hub = await startHub({ heartbeatTimeoutMs: 250 })
    const dialer = makeDialer(hub.url, { heartbeatIntervalMs: 50, heartbeatTimeoutMs: 200 })
    let lost = false
    hub.gateway.events.on('computer-lost', () => {
      lost = true
    })
    dialer.start()
    await dialer.events.once('connected')

    // 3× the watchdog window while heartbeating well inside it.
    await new Promise((resolve) => setTimeout(resolve, 750))
    expect(lost).toBe(false)
    expect(hub.gateway.listComputers()).toHaveLength(1)
  })

  it('usability tracks the heartbeat window, and agrees with the watchdog at its edge', async () => {
    // The watchdog tears down at `lastSeenAt + heartbeatTimeoutMs`, which is the
    // same instant staleness begins — so in NORMAL operation `listComputers` and
    // `listUsableComputers` do not diverge, and this test pins that.
    //
    // The read-time staleness check is still not redundant: `setTimeout` fires
    // late under load (and the timer is `unref`'d), so the watchdog's teardown can
    // lag the window it enforces. Computing usability on read is exact regardless
    // of when the timer actually runs — which matters because a routed dispatch
    // into that lag is precisely what fails.
    vi.useFakeTimers()
    const hub = await startHub({ heartbeatTimeoutMs: 5_000 })
    const dialer = makeDialer(hub.url, { heartbeatIntervalMs: 0 }) // never heartbeats
    dialer.start()
    await dialer.events.once('connected')

    expect(hub.gateway.listUsableComputers()).toHaveLength(1)
    expect(hub.gateway.isComputerUsable('computer-1')).toBe(true)

    // Inside the window: still usable.
    await vi.advanceTimersByTimeAsync(4_000)
    expect(hub.gateway.isComputerUsable('computer-1')).toBe(true)

    // Past it: unusable, and the watchdog has also reaped the connection.
    await vi.advanceTimersByTimeAsync(1_001)
    expect(hub.gateway.listUsableComputers()).toEqual([])
    expect(hub.gateway.listComputers()).toEqual([])
    expect(hub.gateway.isComputerUsable('computer-1')).toBe(false)
  })

  it('isComputerUsable is false for an unknown computer id', async () => {
    const hub = await startHub()
    expect(hub.gateway.isComputerUsable('never-enrolled')).toBe(false)
    expect(hub.gateway.listUsableComputers()).toEqual([])
  })

  it('confirms liveness after a hub freeze and publishes recovery without reconnecting', async () => {
    vi.useFakeTimers()
    const hub = await startHub({ heartbeatTimeoutMs: 45_000 })
    const dialer = makeDialer(hub.url, { heartbeatIntervalMs: 0 })
    dialer.start()
    await dialer.events.once('connected')
    let reconnects = 0
    hub.gateway.events.on('computer-connected', () => reconnects++)

    vi.setSystemTime(Date.now() + 60_000)
    expect(hub.gateway.isComputerUsable('computer-1')).toBe(false)
    expect(hub.gateway.listComputers()[0]).toMatchObject({ recovering: true })
    const recovered = hub.gateway.events.once('computer-liveness')
    // A loopback probe is real I/O: let it answer without spending the fake budget.
    const event = await recovered
    expect(event).toMatchObject({ computerId: 'computer-1', usable: true })
    expect(hub.gateway.isComputerUsable('computer-1')).toBe(true)
    expect(hub.gateway.listComputers()[0].recovering).toBe(false)
    expect(reconnects).toBe(0)
  })

  it.each(['status read', 'peer reply'])(
    'does not publish recovery after a short freeze within the heartbeat window (%s first)',
    async (first) => {
      vi.useFakeTimers()
      const hub = await startHub({ heartbeatTimeoutMs: 45_000 })
      const dialer = makeDialer(hub.url, { heartbeatIntervalMs: 0 })
      dialer.start()
      await dialer.events.once('connected')
      const changed = vi.fn()
      hub.gateway.events.on('computer-liveness', changed)

      vi.setSystemTime(Date.now() + 4_000)
      if (first === 'status read') expect(hub.gateway.isComputerUsable('computer-1')).toBe(true)
      await hub.gateway.request('computer-1', HubToComputerMethods.ping, {})
      expect(hub.gateway.isComputerUsable('computer-1')).toBe(true)
      expect(changed).not.toHaveBeenCalled()
    }
  )

  it('still reaps a silent computer after a freeze even when status is read repeatedly', async () => {
    vi.useFakeTimers()
    const hub = await startHub({ heartbeatTimeoutMs: 5_000 })
    const dialer = makeDialer(hub.url, { heartbeatIntervalMs: 0 })
    // Simulate a peer whose socket stays open but which cannot answer even a probe.
    vi.spyOn(
      dialer as unknown as { handleHubRequest(...args: unknown[]): void },
      'handleHubRequest'
    ).mockImplementation(() => undefined)
    dialer.start()
    await dialer.events.once('connected')
    vi.setSystemTime(Date.now() + 60_000)
    expect(hub.gateway.isComputerUsable('computer-1')).toBe(false)
    for (let i = 0; i < 6; i++) {
      await vi.advanceTimersByTimeAsync(1_000)
      expect(hub.gateway.isComputerUsable('computer-1')).toBe(false)
    }
    expect(hub.gateway.listComputers()).toEqual([])
  })

  it('a heartbeating computer stays usable, not just listed', async () => {
    const hub = await startHub({ heartbeatTimeoutMs: 250 })
    const dialer = makeDialer(hub.url, { heartbeatIntervalMs: 50, heartbeatTimeoutMs: 200 })
    dialer.start()
    await dialer.events.once('connected')

    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(hub.gateway.listUsableComputers()).toHaveLength(1)
    expect(hub.gateway.isComputerUsable('computer-1')).toBe(true)
  })
})

describe('join-token recovery (single-use token already spent)', () => {
  // The dead-end this closes: join tokens are single-use, and the dialer enrolls as
  // a FALLBACK whenever its stored api key fails verification (rebuilt hub-auth,
  // wiped computers row, restored backup). It then presents a token the hub has
  // already consumed, gets an explicit refusal, and — before this — treated that as
  // fatal. The computer never returned until its process restarted, which with
  // computers as the only execution path means nothing can run at all.

  it('re-mints and enrolls when the configured token is refused', async () => {
    const hub = await startHub()
    // The store holds credentials the hub does not recognize (its auth state was
    // rebuilt), so `hello` is rejected and the dialer falls back to enroll.
    const store = createMemoryCredentialStore()
    await store.save({ computerId: 'computer-stale', apiKey: 'key-from-a-previous-life' })

    let minted = 0
    const dialer = makeDialer(hub.url, {
      credentialStore: store,
      joinToken: 'jt-SPENT',
      refreshJoinToken: async () => {
        minted += 1
        return 'jt-valid' // what the memory auth accepts
      }
    })
    dialer.start()

    const connected = await dialer.events.once('connected')
    expect(connected.mode).toBe('enroll')
    expect(minted).toBe(1)
    // Two enroll attempts: the spent token, then the fresh one.
    expect(hub.auth.enrollCalls.map((c) => c.joinToken)).toEqual(['jt-SPENT', 'jt-valid'])
    // And the recovered credentials are persisted for next boot.
    expect((await store.load())?.apiKey).toMatch(/^key-/)
  })

  it('gives up fatally when the fresh token is ALSO refused (no mint loop)', async () => {
    const hub = await startHub()
    let minted = 0
    const dialer = makeDialer(hub.url, {
      joinToken: 'jt-WRONG',
      refreshJoinToken: async () => {
        minted += 1
        return 'jt-ALSO-WRONG'
      }
    })
    const errorEvent = dialer.events.once('error')
    dialer.start()

    const { fatal, error } = await errorEvent
    expect(fatal).toBe(true)
    expect(error.message).toContain('fresh token')
    // Exactly one re-mint per attempt — a hub refusing everything must not spin.
    expect(minted).toBe(1)
    await dialer.events.once('disconnected')
    expect(dialer.state).toBe('stopped')
  })

  it('stays fatal without a refreshJoinToken (unchanged default)', async () => {
    const hub = await startHub()
    const dialer = makeDialer(hub.url, { joinToken: 'jt-WRONG' })
    const errorEvent = dialer.events.once('error')
    dialer.start()

    const { fatal, error, reason } = await errorEvent
    expect(fatal).toBe(true)
    expect(reason).toBe('needs-re-enrollment')
    expect(error.message).not.toContain('fresh token')
    expect(hub.auth.enrollCalls).toHaveLength(1)
  })

  it('does not re-mint on a protocol mismatch (a fresh token cannot help)', async () => {
    const hub = await startHub({
      verifyEnrollment: async () => {
        throw new RpcError(ComputerTransportErrorCodes.protocolMismatch, 'protocol too old')
      }
    })
    let minted = 0
    const dialer = makeDialer(hub.url, {
      joinToken: 'jt-valid',
      refreshJoinToken: async () => {
        minted += 1
        return 'jt-valid'
      }
    })
    const errorEvent = dialer.events.once('error')
    dialer.start()

    const { fatal } = await errorEvent
    expect(fatal).toBe(true)
    expect(minted).toBe(0)
  })
})

describe('needs-re-enrollment (the hub no longer recognizes this computer)', () => {
  // The real-world shape: the computer holds working-looking credentials, but the hub
  // cannot verify them because ITS state changed — storage deleted, one of the two
  // DBs (slayzone.auth.sqlite / the computers row) restored without the other, or the
  // computer revoked. All human actions, so the answer is "enroll it again", not a
  // retry and not an automatic re-mint.
  it('reports needs-re-enrollment with an actionable message, and stops', async () => {
    const hub = await startHub()
    const store = createMemoryCredentialStore()
    await store.save({ computerId: 'computer-forgotten', apiKey: 'key-the-hub-never-heard-of' })

    // No join token: nothing to fall back on, which is the steady state for a
    // computer enrolled long ago (the token was consumed at enrollment).
    const dialer = makeDialer(hub.url, { credentialStore: store, joinToken: undefined })
    const errorEvent = dialer.events.once('error')
    dialer.start()

    const { fatal, reason, error } = await errorEvent
    expect(fatal).toBe(true)
    expect(reason).toBe('needs-re-enrollment')
    // The message must tell an operator what to DO — this is the one failure they
    // can fix, and it used to read "join token rejected: unknown".
    expect(error.message).toContain('enrolled again')
    expect(error.message).toContain('Settings → Computers')

    await dialer.events.once('disconnected')
    expect(dialer.state).toBe('stopped')
    // It does NOT keep retrying: the hub's answer will not change on its own.
    expect(hub.auth.helloCalls).toHaveLength(1)
  })

  it('a transient hub error is NOT needs-re-enrollment (it reconnects)', async () => {
    // Only an explicit credential refusal means the identity is gone. A hub blip
    // must stay on the backoff path, or a restart would look like a lost computer.
    let calls = 0
    const hub = await startHub({
      verifyApiKey: async () => {
        calls += 1
        throw new RpcError(JSON_RPC_INTERNAL_ERROR, 'hub is having a moment')
      }
    })
    const store = createMemoryCredentialStore()
    await store.save({ computerId: 'computer-1', apiKey: 'key-ok' })

    const dialer = makeDialer(hub.url, { credentialStore: store, joinToken: undefined })
    let sawFatal = false
    dialer.events.on('error', (e) => {
      if (e.fatal) sawFatal = true
    })
    dialer.start()

    await dialer.events.once('reconnect-scheduled')
    expect(sawFatal).toBe(false)
    expect(calls).toBeGreaterThan(0)
    await dialer.stop()
  })
})

describe('disconnect (T-12: the credential was revoked)', () => {
  it('drops a live computer now; with its key revoked it cannot come back', async () => {
    const hub = await startHub()
    const store = createMemoryCredentialStore()
    hub.auth.byApiKey.set('key-live', { computerId: 'computer-9', ...IDENTITY })
    await store.save({ computerId: 'computer-9', apiKey: 'key-live' })
    const dialer = makeDialer(hub.url, { credentialStore: store, joinToken: undefined })
    dialer.start()
    await dialer.events.once('connected')
    expect(hub.gateway.isComputerUsable('computer-9')).toBe(true)

    const gone = hub.gateway.events.once('computer-disconnected')
    const fatal = dialer.events.once('error')
    hub.auth.byApiKey.delete('key-live') // what revoking does to verifyApiKey
    expect(hub.gateway.disconnect('computer-9', 'owner disabled')).toBe(true)

    expect(await gone).toEqual({ computerId: 'computer-9', reason: 'owner disabled' })
    expect(hub.gateway.listComputers()).toEqual([])
    const { reason } = await fatal
    expect(reason).toBe('needs-re-enrollment')
  })

  it('is false for a computer that is not connected', async () => {
    const hub = await startHub()
    expect(hub.gateway.disconnect('computer-nobody', 'owner disabled')).toBe(false)
  })
})

describe('audit (T-03)', () => {
  /** Audit lines written while the test runs, parsed. */
  function captureAudit(): Array<Record<string, unknown>> {
    const lines: Array<Record<string, unknown>> = []
    setSecurityLogSink((line) => lines.push(JSON.parse(line) as Record<string, unknown>))
    cleanups.push(() => setSecurityLogSink())
    return lines
  }
  const byEvent = (lines: Array<Record<string, unknown>>, event: string) =>
    lines.filter((l) => l.event === event)

  it('enroll writes computer.enroll with the new computer and the peer address', async () => {
    const audit = captureAudit()
    const hub = await startHub()
    const dialer = makeDialer(hub.url)
    dialer.start()
    await dialer.events.once('connected')
    expect(byEvent(audit, 'computer.enroll')).toEqual([
      expect.objectContaining({
        outcome: 'success',
        actor: 'computer-1',
        ip: '127.0.0.1',
        targetKind: 'computer',
        targetId: 'computer-1',
        detail: expect.objectContaining({ name: 'test-computer' })
      })
    ])
    expect(JSON.stringify(audit)).not.toContain('jt-valid')
  })

  it('enrollment runs in the socket context, so lines written while verifying carry the peer', async () => {
    const audit = captureAudit()
    const hub = await startHub({
      verifyEnrollment: async () => {
        // Stands in for the hub's join-token redeem line.
        securityEvent({ event: 'computer.join_token.redeem', outcome: 'success' })
        return { computerId: 'computer-9', apiKey: 'key-9' }
      }
    })
    const dialer = makeDialer(hub.url)
    dialer.start()
    await dialer.events.once('connected')
    expect(byEvent(audit, 'computer.join_token.redeem')).toEqual([
      expect.objectContaining({ ip: '127.0.0.1', route: 'WS /computers', actor: null })
    ])
  })

  it('a refused join token writes computer.enroll failure, never the token', async () => {
    const audit = captureAudit()
    const hub = await startHub()
    const dialer = makeDialer(hub.url, { joinToken: 'jt-WRONG' })
    const errorEvent = dialer.events.once('error')
    dialer.start()
    await errorEvent
    expect(byEvent(audit, 'computer.enroll')).toEqual([
      expect.objectContaining({ outcome: 'failure', actor: null, ip: '127.0.0.1' })
    ])
    expect(JSON.stringify(audit)).not.toContain('jt-WRONG')
  })

  it('a refused hello writes computer.hello failure, never the key', async () => {
    const audit = captureAudit()
    const hub = await startHub()
    const store = createMemoryCredentialStore({ computerId: 'computer-old', apiKey: 'key-revoked' })
    const dialer = makeDialer(hub.url, { credentialStore: store })
    dialer.start()
    await dialer.events.once('connected')
    expect(byEvent(audit, 'computer.hello')).toEqual([
      expect.objectContaining({
        outcome: 'failure',
        ip: '127.0.0.1',
        detail: expect.objectContaining({ reason: 'unknown_key' })
      })
    ])
    expect(JSON.stringify(audit)).not.toContain('key-revoked')
  })

  // A PR panel polls `gh pr view` / `gh api graphql` all day: one line per read buried
  // the log. Reads are counted per user + computer per window, one line with the
  // counts; every write is still a line of its own, at once.
  it('aggregates read-only gh calls per user and computer per window; writes stay one line each', async () => {
    const audit = captureAudit()
    const hub = await startHub({ readAuditWindowMs: 200 })
    const dialer = makeDialer(hub.url, {
      onHubRequest: (method) => {
        if (method === 'gh.exec' || method === 'gh.account')
          return { status: 0, stdout: '', stderr: '' }
        throw new RpcError(ComputerTransportErrorCodes.unimplemented, `unimplemented: ${method}`)
      }
    })
    dialer.start()
    await dialer.events.once('connected')
    audit.length = 0

    const as = (actor: string, fn: () => Promise<unknown>) =>
      runWithSecurityContext({ actor, ip: '198.51.100.9', route: 'trpc pr.view' }, fn)
    await as('user-7', async () => {
      await hub.gateway.request('computer-1', 'gh.exec', { args: ['pr', 'view', '1'], cwd: '/r' })
      await hub.gateway.request('computer-1', 'gh.exec', { args: ['pr', 'view', '2'], cwd: '/r' })
      await hub.gateway.request('computer-1', 'gh.account', {
        args: ['api', 'graphql', '-f', 'query={ viewer { login } }']
      })
      await hub.gateway.request('computer-1', 'gh.exec', {
        args: ['pr', 'merge', '1'],
        cwd: '/r'
      })
    })
    await as('user-8', () =>
      hub.gateway.request('computer-1', 'gh.exec', { args: ['pr', 'list'], cwd: '/r' })
    )

    // The write is written at once; no read yet.
    expect(byEvent(audit, 'computer.gh')).toEqual([
      expect.objectContaining({
        outcome: 'success',
        actor: 'user-7',
        detail: expect.objectContaining({ method: 'gh.exec', subcommand: 'pr merge' })
      })
    ])
    await vi.waitFor(() => expect(byEvent(audit, 'computer.gh')).toHaveLength(3), {
      timeout: 2_000
    })
    const reads = byEvent(audit, 'computer.gh').slice(1)
    expect(reads).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          outcome: 'success',
          actor: 'user-7',
          targetKind: 'computer',
          targetId: 'computer-1',
          detail: expect.objectContaining({
            reads: 3,
            commands: { 'pr view': 2, 'api graphql': 1 }
          })
        }),
        expect.objectContaining({
          actor: 'user-8',
          detail: expect.objectContaining({ reads: 1, commands: { 'pr list': 1 } })
        })
      ])
    )
  })

  it('writes the pending read counts when the gateway closes', async () => {
    const audit = captureAudit()
    const hub = await startLoopbackHub({ readAuditWindowMs: 60_000 })
    const dialer = makeDialer(hub.url, {
      onHubRequest: () => ({ status: 0, stdout: '', stderr: '' })
    })
    dialer.start()
    await dialer.events.once('connected')
    audit.length = 0
    await runWithSecurityContext({ actor: 'user-7', ip: null, route: null }, () =>
      hub.gateway.request('computer-1', 'gh.exec', { args: ['pr', 'view', '1'], cwd: '/r' })
    )
    expect(byEvent(audit, 'computer.gh')).toEqual([])
    await hub.close()
    expect(byEvent(audit, 'computer.gh')).toEqual([
      expect.objectContaining({ actor: 'user-7', detail: expect.objectContaining({ reads: 1 }) })
    ])
  })

  it('a privileged hub → computer call is written with the acting user; args, env and content never', async () => {
    const audit = captureAudit()
    const hub = await startHub()
    const dialer = makeDialer(hub.url, {
      onHubRequest: (method) => {
        if (method === 'fs.writeFile') return { ok: true }
        throw new RpcError(ComputerTransportErrorCodes.unimplemented, `unimplemented: ${method}`)
      }
    })
    dialer.start()
    await dialer.events.once('connected')
    audit.length = 0

    await runWithSecurityContext(
      { actor: 'user-7', ip: '198.51.100.9', route: 'trpc pty.create' },
      async () => {
        await hub.gateway
          .request('computer-1', 'pty.spawn', {
            sessionId: 's1',
            projectId: 'p1',
            command: '/bin/zsh',
            args: ['-lc', 'claude "SECRET PROMPT"'],
            env: { GITHUB_TOKEN: 'ghp_SECRET' }
          })
          .catch(() => undefined)
        await hub.gateway.request('computer-1', 'fs.writeFile', {
          rootPath: '/repo',
          filePath: 'a.txt',
          content: 'FILE BODY'
        })
      }
    )

    expect(audit).toEqual([
      expect.objectContaining({
        event: 'computer.pty.spawn',
        outcome: 'failure',
        actor: 'user-7',
        ip: '198.51.100.9',
        route: 'trpc pty.create',
        targetKind: 'computer',
        targetId: 'computer-1',
        detail: expect.objectContaining({
          method: 'pty.spawn',
          sessionId: 's1',
          projectId: 'p1',
          program: 'zsh',
          code: ComputerTransportErrorCodes.unimplemented
        })
      }),
      expect.objectContaining({
        event: 'computer.fs.write',
        outcome: 'success',
        actor: 'user-7',
        detail: expect.objectContaining({
          method: 'fs.writeFile',
          rootPath: '/repo',
          path: 'a.txt'
        })
      })
    ])
    const text = JSON.stringify(audit)
    for (const leak of ['SECRET PROMPT', 'ghp_SECRET', 'FILE BODY', '-lc']) {
      expect(text).not.toContain(leak)
    }
  })

  it('reads, pings and terminal input are not written', async () => {
    const audit = captureAudit()
    const hub = await startHub()
    const dialer = makeDialer(hub.url, { onHubRequest: () => ({ ok: true }) })
    dialer.start()
    await dialer.events.once('connected')
    audit.length = 0
    await hub.gateway.request('computer-1', 'ping', {})
    await hub.gateway.request('computer-1', 'pty.write', { sessionId: 's', data: 'ls\n' })
    await hub.gateway.request('computer-1', 'fs.readFile', { rootPath: '/r', filePath: 'f' })
    expect(audit).toEqual([])
  })
})

describe('the hub log explains every computer outage (it used to log only reconnects)', () => {
  it('a disconnect: reason, close code, how long it was up; the reconnect: how long it was gone', async () => {
    const lines: Array<{ msg: string; meta?: Record<string, unknown> }> = []
    const hub = await startHub({
      log: (msg, meta) => lines.push({ msg, meta })
    })
    const store = createMemoryCredentialStore()
    const first = makeDialer(hub.url, { credentialStore: store })
    first.start()
    await first.events.once('connected')
    const disconnected = hub.gateway.events.once('computer-disconnected')
    await first.stop()
    await disconnected

    const down = lines.find((l) => l.msg === 'computer disconnected')
    expect(down?.meta).toMatchObject({
      computerId: 'computer-1',
      name: 'test-computer',
      version: '0.0.0',
      reason: 'socket-closed',
      pendingRequests: 0
    })
    expect(typeof down?.meta?.closeCode).toBe('number')
    expect(down?.meta?.connectedMs).toBeGreaterThanOrEqual(0)
    expect(down?.meta?.lastHeardMsAgo).toBeGreaterThanOrEqual(0)

    const second = makeDialer(hub.url, { credentialStore: store })
    second.start()
    await second.events.once('connected')
    const up = lines.find((l) => l.msg === 'computer computer reconnected')
    expect(up?.meta).toMatchObject({
      computerId: 'computer-1',
      name: 'test-computer',
      disconnectReason: 'socket-closed'
    })
    expect(up?.meta?.downMs).toBeGreaterThanOrEqual(0)
  })
})

describe('retired report enforcement (older computers still ask)', () => {
  it('agentHook.stopDecision always lets the agent stop; nudgeDecision never nudges', async () => {
    const hub = await startHub()
    const dialer = makeDialer(hub.url)
    dialer.start()
    await dialer.events.once('connected')
    const params = {
      hook: { agentId: 'claude-code', hookEvent: 'Stop', taskId: 't1', sessionId: 's1' },
      turnAgeMs: 700_000
    }
    await expect(dialer.request('agentHook.stopDecision', params)).resolves.toEqual({
      output: null
    })
    await expect(dialer.request('agentHook.stopDecision', { junk: 1 })).resolves.toEqual({
      output: null
    })
    await expect(dialer.request('agentHook.nudgeDecision', params)).resolves.toEqual({
      output: null,
      recheckInMs: 86_400_000
    })
  })
})

describe('chat idle-close policy (computer → hub)', () => {
  it('chat.idlePolicy answers the hub idle-close window for that computer', async () => {
    const asked: string[] = []
    const hub = await startHub({
      chatIdlePolicy: async (computerId) => {
        asked.push(computerId)
        return { idleCloseMs: 1_800_000 }
      }
    })
    const dialer = makeDialer(hub.url)
    dialer.start()
    await dialer.events.once('connected')
    await expect(dialer.request('chat.idlePolicy', {})).resolves.toEqual({
      idleCloseMs: 1_800_000
    })
    expect(asked).toEqual(['computer-1'])
  })

  it('chat.idlePolicy answers off when the hub wires no policy, or the policy fails', async () => {
    const hub = await startHub()
    const dialer = makeDialer(hub.url)
    dialer.start()
    await dialer.events.once('connected')
    await expect(dialer.request('chat.idlePolicy', {})).resolves.toEqual({ idleCloseMs: null })

    const failing = await startHub({
      chatIdlePolicy: async () => {
        throw new Error('settings unavailable')
      }
    })
    const second = makeDialer(failing.url)
    second.start()
    await second.events.once('connected')
    await expect(second.request('chat.idlePolicy', {})).resolves.toEqual({ idleCloseMs: null })
  })

  it('chat.hibernateCheck hands the reason and idle duration to the hub; an older computer reads as pressure', async () => {
    const seen: unknown[] = []
    const hub = await startHub({
      canHibernateChat: async (computerId, tabId, check) => {
        seen.push({ computerId, tabId, check })
        return true
      }
    })
    const dialer = makeDialer(hub.url)
    dialer.start()
    await dialer.events.once('connected')
    await expect(
      dialer.request('chat.hibernateCheck', { tabId: 't1', reason: 'idle', idleForMs: 90_000 })
    ).resolves.toEqual({ allowed: true })
    await expect(dialer.request('chat.hibernateCheck', { tabId: 't2' })).resolves.toEqual({
      allowed: true
    })
    expect(seen).toEqual([
      { computerId: 'computer-1', tabId: 't1', check: { reason: 'idle', idleForMs: 90_000 } },
      { computerId: 'computer-1', tabId: 't2', check: { reason: 'pressure' } }
    ])
  })
})

// A session's keystrokes reach its process in the order sent, and the hub does not
// wait a round trip per write (request-order.ts).
describe('ordered pty writes', () => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

  /** The hub side of the computer's socket: what it sent and when replies came. */
  function tapHubSocket(hub: LoopbackHub): string[] {
    const timeline: string[] = []
    const [ws] = [...hub.wss.clients]
    if (!ws) throw new Error('no computer socket')
    const send = ws.send.bind(ws) as (data: unknown, ...rest: unknown[]) => void
    ;(ws as unknown as { send: (data: unknown, ...rest: unknown[]) => void }).send = (
      data,
      ...rest
    ) => {
      const text = String(data)
      if (text.includes('"pty.write"')) timeline.push('send')
      send(data, ...rest)
    }
    ws.on('message', (data) => {
      if (String(data).includes('"result"')) timeline.push('reply')
    })
    return timeline
  }

  const write = (hub: LoopbackHub, i: number, sessionId = 's1') =>
    hub.gateway.request('computer-1', HubToComputerMethods.ptyWrite, {
      sessionId,
      data: `k${i}`,
      writeId: `w${i}`
    })

  it('a current computer: in call order, without waiting for replies, whatever the checks take', async () => {
    let calls = 0
    const hub = await startHub({
      // The first write's check is the slowest: nothing may overtake it.
      authorizeRequest: async (_computerId, method) => {
        if (method !== HubToComputerMethods.ptyWrite) return
        const n = calls++
        await sleep(Math.max(0, 40 - n * 2))
      }
    })
    const applied: string[] = []
    const dialer = makeDialer(hub.url, {
      onHubRequest: async (method, params) => {
        if (method === HubToComputerMethods.ptyWrite)
          applied.push((params as { data: string }).data)
        return { ok: true }
      }
    })
    dialer.start()
    await dialer.events.once('connected')
    expect(hub.gateway.listComputers()[0]?.orderedPtyWrites).toBe(true)
    const timeline = tapHubSocket(hub)

    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => write(hub, i)))
    expect(results).toEqual(Array.from({ length: 20 }, () => ({ ok: true })))
    expect(applied).toEqual(Array.from({ length: 20 }, (_, i) => `k${i}`))
    // All twenty out before the first reply: no round trip per write.
    expect(timeline.indexOf('reply')).toBe(20)
  })

  it('a 20-chunk paste over a slow link takes about one round trip, not twenty', async () => {
    const rttMs = 40
    const hub = await startHub()
    // Half a round trip each way, every frame in order: what the hub sends goes out
    // late, what it receives is handled late.
    const delayLine = () => {
      let tail = Promise.resolve()
      return (deliver: () => void) => {
        const due = Date.now() + rttMs / 2
        tail = tail.then(() => sleep(due - Date.now())).then(deliver)
      }
    }
    hub.wss.on('connection', (ws) => {
      const out = delayLine()
      const inbound = delayLine()
      const send = ws.send.bind(ws) as (data: unknown, ...rest: unknown[]) => void
      ;(ws as unknown as { send: typeof send }).send = (data, ...rest) =>
        out(() => send(data, ...rest))
      const emit = ws.emit.bind(ws) as (event: string | symbol, ...args: unknown[]) => boolean
      ;(ws as unknown as { emit: typeof emit }).emit = (event, ...args) => {
        if (event !== 'message') return emit(event, ...args)
        inbound(() => emit(event, ...args))
        return true
      }
    })
    const applied: string[] = []
    const dialer = makeDialer(hub.url, {
      onHubRequest: async (method, params) => {
        if (method === HubToComputerMethods.ptyWrite)
          applied.push((params as { data: string }).data)
        return { ok: true }
      }
    })
    dialer.start()
    await dialer.events.once('connected')
    const started = Date.now()
    await Promise.all(Array.from({ length: 20 }, (_, i) => write(hub, i)))
    const tookMs = Date.now() - started
    expect(applied).toEqual(Array.from({ length: 20 }, (_, i) => `k${i}`))
    // Serialized it would be 20 round trips (800 ms); pipelined, the delays overlap.
    expect(tookMs).toBeLessThan(8 * rttMs)
  })

  it('writes queued behind a slow check go as one batch to a computer that takes batches', async () => {
    let release!: () => void
    const barrier = new Promise<void>((resolve) => {
      release = resolve
    })
    const hub = await startHub({ authorizeRequest: () => barrier })
    const received: unknown[] = []
    const dialer = makeDialer(hub.url, {
      identity: { ...IDENTITY, ptyWriteBatches: true },
      onHubRequest: async (method, params) => {
        if (method === HubToComputerMethods.ptyWrite) received.push(params)
        return { ok: true }
      }
    })
    dialer.start()
    await dialer.events.once('connected')
    const results = await runWithSecurityContext(
      { actor: 'user-1', ip: null, route: null },
      async () => {
        const pending = Array.from({ length: 5 }, (_, i) => write(hub, i))
        release()
        return Promise.all(pending)
      }
    )
    expect(results).toEqual(Array.from({ length: 5 }, () => ({ ok: true })))
    expect(received).toEqual([
      {
        sessionId: 's1',
        data: 'k0',
        writeId: 'w0',
        more: [1, 2, 3, 4].map((i) => ({ data: `k${i}`, writeId: `w${i}` }))
      }
    ])
  })

  it('no batch for a computer without batches, nor across two callers', async () => {
    let release!: () => void
    const barrier = new Promise<void>((resolve) => {
      release = resolve
    })
    const hub = await startHub({ authorizeRequest: () => barrier })
    const received: unknown[] = []
    const dialer = makeDialer(hub.url, {
      identity: { ...IDENTITY, ptyWriteBatches: true },
      onHubRequest: async (_method, params) => {
        received.push((params as { data: string }).data)
        return { ok: true }
      }
    })
    dialer.start()
    await dialer.events.once('connected')
    const a = runWithSecurityContext({ actor: 'user-1', ip: null, route: null }, () =>
      write(hub, 0)
    )
    const b = runWithSecurityContext({ actor: 'user-2', ip: null, route: null }, () =>
      write(hub, 1)
    )
    release()
    await Promise.all([a, b])
    expect(received).toEqual(['k0', 'k1'])

    const plain = await startHub()
    const plainReceived: unknown[] = []
    const old = makeDialer(plain.url, {
      onHubRequest: async (_method, params) => {
        plainReceived.push(params)
        return { ok: true }
      }
    })
    old.start()
    await old.events.once('connected')
    await Promise.all(Array.from({ length: 3 }, (_, i) => write(plain, i)))
    expect(plainReceived).toHaveLength(3)
  })

  it('an older computer (no orderedPtyWrites): each write waits for the previous reply', async () => {
    const hub = await startHub()
    const ws = new WebSocket(hub.url)
    cleanups.push(() => ws.terminate())
    await new Promise<void>((resolve) => ws.once('open', () => resolve()))
    const applied: string[] = []
    ws.on('message', (raw) => {
      const frame = JSON.parse(String(raw)) as {
        id?: number
        method?: string
        params?: { data?: string }
      }
      if (frame.method !== HubToComputerMethods.ptyWrite || frame.id === undefined) return
      applied.push(frame.params?.data ?? '')
      setTimeout(
        () => ws.send(JSON.stringify({ jsonrpc: '2.0', id: frame.id, result: { ok: true } })),
        5
      )
    })
    const enrolled = hub.gateway.events.once('computer-enrolled')
    ws.send(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 'e1',
        method: 'enroll',
        params: {
          joinToken: 'jt-valid',
          name: 'old',
          platform: 'p',
          version: '0.48.0',
          capabilities: ['pty'],
          protocolVersion: 9
        }
      })
    )
    await enrolled
    expect(hub.gateway.listComputers()[0]?.orderedPtyWrites).toBe(false)
    const timeline = tapHubSocket(hub)
    await Promise.all(Array.from({ length: 4 }, (_, i) => write(hub, i)))
    expect(applied).toEqual(['k0', 'k1', 'k2', 'k3'])
    expect(timeline).toEqual(['send', 'reply', 'send', 'reply', 'send', 'reply', 'send', 'reply'])
  })

  it("the computer applies a session's writes one after another, whatever each handler awaits", async () => {
    const hub = await startHub()
    const applied: string[] = []
    const dialer = makeDialer(hub.url, {
      onHubRequest: async (method, params) => {
        const { sessionId, data } = params as { sessionId: string; data: string }
        if (data === 'k0') await sleep(30)
        applied.push(`${sessionId}:${data}`)
        return { ok: true }
      }
    })
    dialer.start()
    await dialer.events.once('connected')
    await Promise.all([write(hub, 0), write(hub, 1), write(hub, 2, 's2')])
    // s2 is not held up by s1; s1's second write waits for its first.
    expect(applied).toEqual(['s2:k2', 's1:k0', 's1:k1'])
  })
})

describe('pty.write timing', () => {
  it('a slow write says where its time went: checks, queue, round trip', async () => {
    const events: Array<{ event: string; payload: Record<string, unknown> }> = []
    const hub = await startHub({
      authorizeRequest: async (_computerId, method) => {
        if (method === HubToComputerMethods.ptyWrite)
          await new Promise((r) => setTimeout(r, PTY_WRITE_SLOW_MS + 20))
      },
      diagnostic: (event, payload) => events.push({ event, payload })
    })
    const dialer = makeDialer(hub.url, { onHubRequest: async () => ({ ok: true }) })
    dialer.start()
    await dialer.events.once('connected')
    await hub.gateway.request('computer-1', HubToComputerMethods.ptyWrite, {
      sessionId: 's1',
      data: 'x'
    })
    await hub.gateway.request('computer-1', HubToComputerMethods.ptyWrite, {
      sessionId: 's1',
      data: 'y'
    })
    const slow = events.filter((e) => e.event === 'computer.pty_write_slow')
    // One per computer per window under a flood.
    expect(slow).toHaveLength(1)
    expect(slow[0]!.payload).toMatchObject({
      computerId: 'computer-1',
      gatesMs: expect.any(Number),
      queuedMs: expect.any(Number),
      replyMs: expect.any(Number)
    })
    expect(slow[0]!.payload.gatesMs as number).toBeGreaterThanOrEqual(PTY_WRITE_SLOW_MS)
  })
})

describe('pty output rate', () => {
  it('a session streaming many frames a second is reported with its rate and the socket backlog', async () => {
    const events: Array<{ event: string; payload: Record<string, unknown> }> = []
    const hub = await startHub({ diagnostic: (event, payload) => events.push({ event, payload }) })
    const dialer = makeDialer(hub.url)
    dialer.start()
    await dialer.events.once('connected')
    vi.useFakeTimers({ toFake: ['Date'] })
    const t0 = Date.now()
    let arrived = 0
    hub.gateway.events.on('pty.data', () => arrived++)
    let seq = 0
    const burst = (n: number, sessionId = 's1') => {
      for (let i = 0; i < n; i++) dialer.notify('pty.data', { sessionId, seq: seq++, data: 'xx' })
    }
    burst(PTY_OUTPUT_RATE_REPORT_FPS)
    burst(3, 'quiet')
    await vi.waitFor(() => expect(arrived).toBe(PTY_OUTPUT_RATE_REPORT_FPS + 3))
    // Exactly one second after the window opened (waiting above may have moved the clock).
    vi.setSystemTime(t0 + 1_000)
    burst(1)
    burst(1, 'quiet')
    await vi.waitFor(() =>
      expect(events.filter((e) => e.event === 'computer.pty_output_rate')).toEqual([
        {
          event: 'computer.pty_output_rate',
          payload: expect.objectContaining({
            computerId: 'computer-1',
            sessionId: 's1',
            hubToComputerBufferedAmount: expect.any(Number)
          })
        }
      ])
    )
    // The window opened when the first frame landed, at most a second before the last.
    const rate = events.find((e) => e.event === 'computer.pty_output_rate')!.payload
    const { framesPerSec, charsPerSec } = rate as Record<string, number>
    expect(framesPerSec).toBeGreaterThanOrEqual(PTY_OUTPUT_RATE_REPORT_FPS)
    expect(Math.abs(charsPerSec - framesPerSec * 2)).toBeLessThanOrEqual(1)
  })
})

describe('pty.data backpressure (computer → hub)', () => {
  /** The dialer's socket backlog, as the test says it is. */
  function fakeBacklog(): { set: (bytes: number) => void } {
    let backlog: number | null = null
    const real = Object.getOwnPropertyDescriptor(WebSocket.prototype, 'bufferedAmount')!
    vi.spyOn(WebSocket.prototype, 'bufferedAmount', 'get').mockImplementation(function (
      this: WebSocket
    ) {
      return backlog ?? (real.get!.call(this) as number)
    })
    cleanups.push(() => {
      vi.restoreAllMocks()
    })
    return { set: (bytes) => (backlog = bytes) }
  }

  const chunk = (seq: number, sessionId = 's1') => ({ sessionId, seq, data: `c${seq}` })

  async function connect(hub: LoopbackHub, overrides: Partial<HubDialerOptions> = {}) {
    const dialer = makeDialer(hub.url, {
      ptyDataWatermarks: { high: 1000, low: 100, pollMs: 5 },
      ...overrides
    })
    dialer.start()
    await dialer.events.once('connected')
    const seen: string[] = []
    hub.gateway.events.on('pty.data', (p) => seen.push(`${p.sessionId}:${p.seq}`))
    hub.gateway.events.on('pty.exit', (p) => seen.push(`${p.sessionId}:exit`))
    return { dialer, seen }
  }

  it('above the high mark live output stops; below the low mark the newest chunk per session goes', async () => {
    const backlog = fakeBacklog()
    const hub = await startHub()
    const { dialer, seen } = await connect(hub)

    dialer.notify('pty.data', chunk(0))
    backlog.set(5000)
    for (let seq = 1; seq <= 5; seq++) dialer.notify('pty.data', chunk(seq))
    dialer.notify('pty.data', chunk(0, 's2'))
    await new Promise((r) => setTimeout(r, 40))
    expect(seen).toEqual(['s1:0'])

    backlog.set(50)
    await vi.waitFor(() => expect(seen).toEqual(['s1:0', 's1:5', 's2:0']))
    // Flowing again: no hold.
    dialer.notify('pty.data', chunk(6))
    await vi.waitFor(() => expect(seen).toEqual(['s1:0', 's1:5', 's2:0', 's1:6']))
  })

  it("a held session's newest chunk goes before its exit", async () => {
    const backlog = fakeBacklog()
    const hub = await startHub()
    const { dialer, seen } = await connect(hub)
    backlog.set(5000)
    dialer.notify('pty.data', chunk(0))
    dialer.notify('pty.data', chunk(1))
    dialer.notify('pty.exit', { sessionId: 's1', exitCode: 0 })
    await vi.waitFor(() => expect(seen).toEqual(['s1:1', 's1:exit']))
  })

  it('a hub that cannot fill gaps on exit (0.48) gets every chunk, as before', async () => {
    const backlog = fakeBacklog()
    const hub = await startHub()
    // Strip the capability from the hub's enroll answer: an older hub never sends it.
    hub.wss.on('connection', (ws) => {
      const send = ws.send.bind(ws) as (data: unknown, ...rest: unknown[]) => void
      ;(ws as unknown as { send: typeof send }).send = (data, ...rest) =>
        send(String(data).replace(/,?"ptyDataBackpressure":true/, ''), ...rest)
    })
    const { dialer, seen } = await connect(hub)
    backlog.set(5000)
    for (let seq = 0; seq < 3; seq++) dialer.notify('pty.data', chunk(seq))
    await vi.waitFor(() => expect(seen).toEqual(['s1:0', 's1:1', 's1:2']))
  })
})

describe('a terminal flood vs a keystroke ack', () => {
  /** Flood the dialer synchronously, then measure how much output beats the write ack. */
  async function floodThenWrite(hub: LoopbackHub, megabytes: number) {
    let pausedAt = 0
    const dialer = makeDialer(hub.url, {
      onHubRequest: async () => ({ ok: true }),
      log: (_, meta) => {
        if (meta?.highBytes !== undefined && typeof meta.bufferedAmount === 'number') {
          pausedAt = meta.bufferedAmount
        }
      }
    })
    dialer.start()
    await dialer.events.once('connected')
    let received = 0
    hub.gateway.events.on('pty.data', (p) => {
      received += p.data.length
    })
    const chunk = 'y'.repeat(16 * 1024)
    const chunks = (megabytes * 1024 * 1024) / chunk.length
    for (let seq = 0; seq < chunks; seq++)
      dialer.notify('pty.data', { sessionId: 's1', seq, data: chunk })
    await hub.gateway.request('computer-1', HubToComputerMethods.ptyWrite, {
      sessionId: 's1',
      data: 'k'
    })
    return {
      receivedAtAck: received,
      pausedAt,
      chunkBytes: chunk.length,
      total: chunks * chunk.length
    }
  }

  it('pauses at the socket high mark and lets the keystroke ack beat most of the flood', async () => {
    const hub = await startHub()
    const { receivedAtAck, pausedAt, chunkBytes, total } = await floodThenWrite(hub, 32)
    // bufferedAmount can overshoot by one framed chunk. The hub also receives bytes
    // already accepted by the kernel, whose TCP buffer size varies across platforms.
    expect(pausedAt).toBeGreaterThan(DEFAULT_PTY_DATA_WATERMARKS.high)
    expect(pausedAt).toBeLessThan(DEFAULT_PTY_DATA_WATERMARKS.high + 2 * chunkBytes)
    expect(receivedAtAck).toBeLessThan(total / 4)
  })

  it('without backpressure (a 0.48 hub) the ack waits behind all of it', async () => {
    const hub = await startHub()
    hub.wss.on('connection', (ws) => {
      const send = ws.send.bind(ws) as (data: unknown, ...rest: unknown[]) => void
      ;(ws as unknown as { send: typeof send }).send = (data, ...rest) =>
        send(String(data).replace(/,?"ptyDataBackpressure":true/, ''), ...rest)
    })
    const { receivedAtAck, pausedAt, total } = await floodThenWrite(hub, 32)
    expect(pausedAt).toBe(0)
    expect(receivedAtAck).toBe(total)
  })
})
