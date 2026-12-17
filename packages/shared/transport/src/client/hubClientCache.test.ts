/**
 * `getOrCreateHubClient` — the per-hub WS client registry.
 *
 * The case this file exists for: a hub's bearer token can only ever arrive AFTER
 * that hub has been added, because signing in requires a row to sign in to. The
 * add already opened the socket, and `connectionParams` is only sent at connect
 * time — so a client that read its token once would stay unauthenticated forever
 * (a real break of `HubsSettingsTab.signIn()`'s no-relaunch path). A hub's socket
 * reads the token at every connect and opens a new one as soon as it changes,
 * keeping the client — and every subscription and query on it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Ids of sockets whose `close()` was actually CALLED (not merely created). */
const closed: string[] = []
let wsSeq = 0

vi.mock('@trpc/client', () => ({
  createWSClient: vi.fn((opts: { url: string; connectionParams?: unknown; onActive?: unknown }) => {
    const id = `ws-${++wsSeq}`
    return {
      id,
      url: opts.url,
      // Recorded so a test can assert the token actually reached the socket
      // rather than merely being stored beside it.
      connectionParams: opts.connectionParams,
      onActive: opts.onActive,
      close: vi.fn(() => closed.push(id)),
      reconnectNow: vi.fn(),
      connectionState: { subscribe: vi.fn() }
    }
  }),
  createTRPCClient: vi.fn(() => ({ marker: `client-${wsSeq}` })),
  wsLink: vi.fn(() => ({}))
}))
vi.mock('@trpc/tanstack-react-query', () => ({
  createTRPCContext: () => ({ TRPCProvider: null, useTRPC: null, useTRPCClient: null })
}))
vi.mock('@slayzone/trpc-server/wire', () => ({ wireClientTransformer: {} }))
vi.mock('./connectDeadlineLink', () => ({ connectDeadlineLink: vi.fn(() => ({})) }))
vi.mock('./compactBytesLink', () => ({ compactBytesLink: vi.fn(() => ({})) }))

const {
  getOrCreateHubClient,
  closeHubClient,
  getHubClient,
  _resetHubClients,
  hubSignInOf,
  subscribeHubClients,
  socketOf
} = await import('./runtime')

const URL_A = 'ws://127.0.0.1:9001/trpc'

type FakeWs = {
  connectionParams?: () => Promise<Record<string, string>>
  onActive?: () => void
  reconnectNow: ReturnType<typeof vi.fn>
}

/** What the next socket of this client would send as `connectionParams` (null: none). */
async function sentParams(ws: unknown): Promise<Record<string, string> | null> {
  const params = (ws as FakeWs).connectionParams
  return params ? await params() : null
}

/** The token a socket was actually opened with, read back off the fake. */
async function openedToken(ws: unknown): Promise<string | undefined> {
  return (await sentParams(ws))?.token
}

const reconnects = (ws: unknown): number => (ws as FakeWs).reconnectNow.mock.calls.length

beforeEach(() => {
  _resetHubClients()
  closed.length = 0
})

describe('getOrCreateHubClient', () => {
  it('returns the SAME client for an unchanged (id, token)', () => {
    const first = getOrCreateHubClient({ id: 'remote-b', url: URL_A, token: 't1' })
    const second = getOrCreateHubClient({ id: 'remote-b', url: URL_A, token: 't1' })
    expect(second).toBe(first)
    expect(closed).toHaveLength(0)
  })

  it('a token that first arrives goes on a new socket of the SAME client', async () => {
    // Exactly the add-then-sign-in order: added untokened, token arrives later.
    const untokened = getOrCreateHubClient({ id: 'remote-b', url: URL_A })
    // Asks the hub to close a refused socket: the client holds its calls (hubAuthHold).
    expect(await sentParams(untokened.wsClient)).toEqual({ authClose: '1' })

    const authed = getOrCreateHubClient({ id: 'remote-b', url: URL_A, token: 'fresh' })
    expect(authed).toBe(untokened)
    expect(authed.token).toBe('fresh')
    expect(await sentParams(authed.wsClient)).toEqual({ token: 'fresh', authClose: '1' })
    // A new socket now; the old one serves until it is open (tRPC hand-off).
    expect(reconnects(authed.wsClient)).toBe(1)
    expect(closed).toHaveLength(0)
  })

  it('a changed or cleared token reconnects the same client', async () => {
    const a = getOrCreateHubClient({ id: 'remote-b', url: URL_A, token: 't1' })
    const b = getOrCreateHubClient({ id: 'remote-b', url: URL_A, token: 't2' })
    expect(b).toBe(a)
    expect(await openedToken(b.wsClient)).toBe('t2')
    const c = getOrCreateHubClient({ id: 'remote-b', url: URL_A })
    expect(c).toBe(a)
    expect(c.token).toBeUndefined()
    expect(await openedToken(c.wsClient)).toBeUndefined()
    expect(reconnects(a.wsClient)).toBe(2)
  })

  it('a socket that opened with a token changed meanwhile is replaced once it serves', async () => {
    const hub = getOrCreateHubClient({ id: 'remote-b', url: URL_A, token: 't1' })
    const ws = hub.wsClient as unknown as FakeWs
    // A connect read t1; the token changes before that socket is the active one.
    await sentParams(ws)
    getOrCreateHubClient({ id: 'remote-b', url: URL_A, token: 't2' })
    expect(reconnects(ws)).toBe(1)
    ws.onActive?.()
    expect(reconnects(ws)).toBe(2)
    // The next socket carries t2: nothing more to do.
    await sentParams(ws)
    ws.onActive?.()
    expect(reconnects(ws)).toBe(2)
  })

  it('a hub socket holds its calls while signed out; the default hub has no hold', () => {
    const remote = getOrCreateHubClient({ id: 'remote-b', url: URL_A, token: 't1' })
    expect(hubSignInOf(remote.client)?.state()).toBe('open')
    const local = getOrCreateHubClient({ id: 'local', url: URL_A, isDefault: true })
    expect(hubSignInOf(local.client)).toBeNull()
  })

  it('never rebuilds the DEFAULT hub', () => {
    // Its client IS the boot singleton every module-scope getTrpcClient() holds;
    // swapping it would leave those callers on a closed socket.
    const first = getOrCreateHubClient({ id: 'local', url: URL_A, isDefault: true })
    const second = getOrCreateHubClient({ id: 'local', url: URL_A, isDefault: true, token: 'x' })
    expect(second).toBe(first)
    expect(closed).toHaveLength(0)
  })

  it('keeps hubs isolated — a token change of one leaves the other alone', () => {
    const other = getOrCreateHubClient({ id: 'remote-c', url: URL_A, token: 'keep' })
    getOrCreateHubClient({ id: 'remote-b', url: URL_A })
    getOrCreateHubClient({ id: 'remote-b', url: URL_A, token: 'new' })
    expect(getOrCreateHubClient({ id: 'remote-c', url: URL_A, token: 'keep' })).toBe(other)
  })
})

describe('subscribeHubClients', () => {
  it('tells of a hub client created or closed, not of a token change (same client)', () => {
    let changes = 0
    const stop = subscribeHubClients(() => changes++)
    getOrCreateHubClient({ id: 'remote-b', url: URL_A })
    expect(changes).toBe(1)
    getOrCreateHubClient({ id: 'remote-b', url: URL_A, token: 't1' })
    getOrCreateHubClient({ id: 'remote-b', url: URL_A, token: 't1' })
    expect(changes).toBe(1)
    closeHubClient('remote-b')
    expect(changes).toBe(2)
    stop()
    getOrCreateHubClient({ id: 'remote-b', url: URL_A })
    expect(changes).toBe(2)
  })
})

describe('closeHubClient', () => {
  // A signed-out hub: its socket must stop (it would keep reconnecting with a bearer
  // the user just gave up), and a later sign-in must open a fresh one.
  it('closes the socket and forgets the hub', () => {
    const first = getOrCreateHubClient({ id: 'remote-b', url: URL_A, token: 't1' })
    expect(closeHubClient('remote-b')).toBe(true)
    expect(closed).toHaveLength(1)
    expect(getHubClient('remote-b')).toBeNull()
    expect(getOrCreateHubClient({ id: 'remote-b', url: URL_A, token: 't1' })).not.toBe(first)
  })

  it('is a no-op for a hub it never opened', () => {
    expect(closeHubClient('ghost')).toBe(false)
    expect(closed).toHaveLength(0)
  })

  it('never closes the DEFAULT hub', () => {
    // Same reason as above: it is the boot singleton module-scope callers hold.
    const local = getOrCreateHubClient({ id: 'local', url: URL_A, isDefault: true })
    expect(closeHubClient('local')).toBe(false)
    expect(closed).toHaveLength(0)
    expect(getHubClient('local')).toBe(local)
  })
})

describe('socketOf', () => {
  it('finds the socket behind a hub client, and none for a client it did not make', () => {
    const remote = getOrCreateHubClient({ id: 'remote-s', url: URL_A, token: 't' })
    expect(socketOf(remote.client)).toBe(remote.wsClient)
    expect(socketOf({})).toBeNull()
    closeHubClient('remote-s')
    expect(socketOf(remote.client)).toBeNull()
  })
})
