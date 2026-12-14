/**
 * A `/trpc` socket whose PRESENTED credential does not verify — the production socket
 * context (trpc-socket-context.ts) + the production procedure chain (trpc-server's auth
 * gate) + applyWSSHandler + a real tRPC WebSocket client, over a real hub-auth.
 *
 * Proves (`@slayzone/trpc-server/connection-auth`):
 *   - a refused credential: every gated call says SIGNED_OUT; a client that asked
 *     (`authClose`) has its socket closed with 4401 after the first refusal, while
 *     `hub.describe`-style open calls still answer; an older client (no flag) keeps its
 *     socket, as before;
 *   - no credential: AUTH_REQUIRED and the socket stays, flag or not;
 *   - a credential that could not be checked: AUTH_UNAVAILABLE; the hub checks again and,
 *     once it verifies, asks the client to reconnect — the new socket is signed in; once
 *     it is found gone the socket is refused (closed for a client that asked);
 *   - every socket close is one `hub.trpc.socket.closed` line (code, duration).
 *
 * Run with: vitest (packages/shared/test-utils/vitest.harness.config.ts)
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHubAuth, createHubUser, type HubAuth } from '@slayzone/hub-auth/server'
import type { SlayzoneDb } from '@slayzone/platform'
import { setSecurityLogSink } from '@slayzone/platform/security-log'
import {
  openProcedure,
  publicProcedure,
  router,
  setAuthGate,
  trpcTransformer
} from '@slayzone/trpc-server'
import {
  AUTH_CLOSE_PARAM,
  AUTH_REQUIRED,
  AUTH_UNAVAILABLE,
  SESSION_ENDED_CLOSE_CODE,
  SIGNED_OUT
} from '@slayzone/trpc-server/connection-auth'
import { createTRPCClient, createWSClient, TRPCClientError, wsLink } from '@trpc/client'
import { applyWSSHandler } from '@trpc/server/adapters/ws'
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'
import { WebSocket, WebSocketServer } from 'ws'
import { createTestHarness } from '../../../shared/test-utils/ipc-harness.js'
import { type ConnectionTimers, createTrpcConnectionRegistry } from './trpc-connections.js'
import { createHubTrpcContext } from './trpc-socket-context.js'

const tmpDir = mkdtempSync(join(tmpdir(), 'hub-trpc-auth-refusal-'))
const harness = await createTestHarness()
const db: SlayzoneDb = harness.slayDb
const auth: HubAuth = await createHubAuth({
  dbPath: join(tmpDir, 'slayzone.auth.sqlite'),
  baseURL: 'http://127.0.0.1:9999',
  secret: 'hub-trpc-auth-refusal-secret-at-least-32-chars'
})
const created = await createHubUser(auth, { email: 'refusal@example.com', name: 'R' })
if ('error' in created) throw new Error('created the fixture account')
const validToken = (
  await auth.api.signInEmail({ body: { email: 'refusal@example.com', password: created.password } })
).token

const securityLines: Array<Record<string, unknown>> = []
const cleanups: Array<() => Promise<void> | void> = []
beforeAll(() => {
  setAuthGate(() => true)
  setSecurityLogSink((line) => securityLines.push(JSON.parse(line)))
})
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c()
  securityLines.length = 0
})
afterAll(async () => {
  setAuthGate(() => false)
  setSecurityLogSink()
  await harness.cleanup()
  rmSync(tmpDir, { recursive: true, force: true })
})

const testRouter = router({
  // `hub.describe` stands for every open procedure: answered whatever the credential.
  describe: openProcedure.query(({ ctx }) => ({
    principal: ctx.principal?.userId ?? null,
    connectionAuth: ctx.connectionAuth ?? null
  })),
  ping: publicProcedure.query(({ ctx }) => `pong:${ctx.principal?.userId ?? 'none'}`)
})
type TestRouter = typeof testRouter

/** Timers whose waits all take `ms` real milliseconds (re-checks without waiting 30s). */
function quickTimers(ms = 20): ConnectionTimers {
  return {
    setInterval: (fn) => setInterval(fn, 60_000),
    clearInterval: (h) => clearInterval(h as NodeJS.Timeout),
    setTimeout: (fn) => setTimeout(fn, ms),
    clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout),
    now: () => Date.now()
  }
}

/** One hub's `/trpc` endpoint, wired as server.ts wires it. */
async function serve(hubAuth: HubAuth) {
  const http: Server = createServer()
  const wss = new WebSocketServer({ server: http })
  const connections = createTrpcConnectionRegistry({ timers: quickTimers() })
  let contexts = 0
  const createContext = createHubTrpcContext({
    hubAuthRequired: true,
    hubAuth,
    db,
    connections,
    isCookieOriginAllowed: () => false,
    extra: {}
  })
  const handler = applyWSSHandler({
    wss,
    router: testRouter,
    createContext: ((opts: Parameters<typeof createContext>[0]) => {
      contexts++
      return createContext(opts)
    }) as never
  })
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r))
  const port = (http.address() as AddressInfo).port
  cleanups.push(async () => {
    handler.broadcastReconnectNotification()
    connections.stop()
    wss.close()
    await new Promise<void>((r) => http.close(() => r()))
  })
  return { port, connections, contexts: () => contexts }
}

function openClient(port: number, params: Record<string, string> | null) {
  const closes: number[] = []
  let opens = 0
  const ws = createWSClient({
    url: `ws://127.0.0.1:${port}`,
    WebSocket: WebSocket as unknown as typeof globalThis.WebSocket,
    ...(params ? { connectionParams: params } : {}),
    // As the app's pacer: a reconnect asked for goes at once, a failing one waits.
    retryDelayMs: (attempt) => (attempt === 0 ? 0 : 60_000),
    onOpen: () => opens++,
    onClose: (cause) => closes.push(cause?.code ?? 0)
  })
  cleanups.push(() => ws.close())
  const trpc = createTRPCClient<TestRouter>({
    links: [wsLink({ client: ws, transformer: trpcTransformer })]
  })
  return { trpc, closes, opens: () => opens }
}

async function appCodeOf(call: Promise<unknown>): Promise<string | undefined> {
  try {
    await call
    return undefined
  } catch (err) {
    if (!(err instanceof TRPCClientError)) throw err
    return (err.data as { appCode?: string } | undefined)?.appCode
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const waitFor = async (cond: () => boolean, ms = 3_000): Promise<void> => {
  const end = performance.now() + ms
  while (!cond()) {
    if (performance.now() > end) throw new Error('timed out')
    await sleep(10)
  }
}

/** `hubAuth` whose session store throws while `broken.on`. */
function flakyAuth() {
  const state = { on: true, gone: false }
  // A Proxy, not a spread: hub-auth reads state the instance carries beyond `api`.
  const api = new Proxy(auth.api, {
    get: (target, prop, receiver) =>
      prop === 'getSession'
        ? (...args: Parameters<HubAuth['api']['getSession']>) => {
            if (state.on) return Promise.reject(new Error('SQLITE_BUSY'))
            if (state.gone) return Promise.resolve(null)
            return auth.api.getSession(...args)
          }
        : Reflect.get(target, prop, receiver)
  })
  const wrapped = new Proxy(auth, {
    get: (target, prop, receiver) => (prop === 'api' ? api : Reflect.get(target, prop, receiver))
  })
  return { auth: wrapped, state }
}

test('a refused credential, client asked: SIGNED_OUT, then the socket is closed with 4401', async () => {
  const hub = await serve(auth)
  const c = openClient(hub.port, { token: 'gone-session-token', [AUTH_CLOSE_PARAM]: '1' })
  expect(await c.trpc.describe.query()).toEqual({ principal: null, connectionAuth: 'refused' })
  expect(await appCodeOf(c.trpc.ping.query())).toBe(SIGNED_OUT)
  await waitFor(() => c.closes.includes(SESSION_ENDED_CLOSE_CODE))
})

test('a refused credential, older client (no flag): SIGNED_OUT and the socket stays open', async () => {
  const hub = await serve(auth)
  const c = openClient(hub.port, { token: 'gone-session-token' })
  expect(await appCodeOf(c.trpc.ping.query())).toBe(SIGNED_OUT)
  expect(await appCodeOf(c.trpc.ping.query())).toBe(SIGNED_OUT)
  await sleep(300)
  expect(c.closes).toEqual([])
  expect(hub.contexts()).toBe(1)
})

test('no credential: AUTH_REQUIRED and the socket stays open, even with the flag', async () => {
  const hub = await serve(auth)
  const c = openClient(hub.port, { [AUTH_CLOSE_PARAM]: '1' })
  expect(await appCodeOf(c.trpc.ping.query())).toBe(AUTH_REQUIRED)
  await sleep(300)
  expect(c.closes).toEqual([])
})

test('a live credential: calls run', async () => {
  const hub = await serve(auth)
  const c = openClient(hub.port, { token: validToken, [AUTH_CLOSE_PARAM]: '1' })
  // (`describe`: a signed-in caller's `ping` would meet the owner gate, which knows no `ping`.)
  expect(await c.trpc.describe.query()).toEqual({ principal: created.id, connectionAuth: null })
})

test('not checked yet: AUTH_UNAVAILABLE; once it verifies the hub asks the client to reconnect', async () => {
  const flaky = flakyAuth()
  const hub = await serve(flaky.auth)
  const c = openClient(hub.port, { token: validToken, [AUTH_CLOSE_PARAM]: '1' })
  expect(await appCodeOf(c.trpc.ping.query())).toBe(AUTH_UNAVAILABLE)
  expect(hub.connections.pendingCount()).toBe(1)
  flaky.state.on = false
  // The re-check verifies → `reconnect` → a second socket, signed in.
  await waitFor(() => hub.contexts() === 2 && c.opens() === 2).catch((e) => {
    throw new Error(
      `${e} contexts=${hub.contexts()} opens=${c.opens()} pending=${hub.connections.pendingCount()}`
    )
  })
  expect(await c.trpc.describe.query()).toEqual({ principal: created.id, connectionAuth: null })
  expect(hub.connections.pendingCount()).toBe(0)
})

test('not checked yet, then found gone: refused from then on, closed for a client that asked', async () => {
  const flaky = flakyAuth()
  const hub = await serve(flaky.auth)
  const c = openClient(hub.port, { token: validToken, [AUTH_CLOSE_PARAM]: '1' })
  expect(await appCodeOf(c.trpc.ping.query())).toBe(AUTH_UNAVAILABLE)
  flaky.state.on = false
  flaky.state.gone = true
  await waitFor(() => c.closes.includes(SESSION_ENDED_CLOSE_CODE))
  expect(hub.connections.pendingCount()).toBe(0)
})

test('not checked yet, then found gone, older client: refused from then on, socket kept', async () => {
  const flaky = flakyAuth()
  const hub = await serve(flaky.auth)
  const c = openClient(hub.port, { token: validToken })
  expect(await appCodeOf(c.trpc.ping.query())).toBe(AUTH_UNAVAILABLE)
  flaky.state.on = false
  flaky.state.gone = true
  await waitFor(() => hub.connections.pendingCount() === 0)
  expect(await appCodeOf(c.trpc.ping.query())).toBe(SIGNED_OUT)
  await sleep(300)
  expect(c.closes).toEqual([])
})

test('every socket close is one hub.trpc.socket.closed line', async () => {
  const hub = await serve(auth)
  const c = openClient(hub.port, { token: 'gone-session-token', [AUTH_CLOSE_PARAM]: '1' })
  await appCodeOf(c.trpc.ping.query())
  const closed4401 = (l: Record<string, unknown>) =>
    l.event === 'hub.trpc.socket.closed' &&
    (l.detail as { code?: number }).code === SESSION_ENDED_CLOSE_CODE
  await waitFor(() => securityLines.some(closed4401))
  const line = securityLines.find(closed4401)!
  expect(line.detail).toMatchObject({ code: SESSION_ENDED_CLOSE_CODE, auth: 'refused' })
  expect(typeof (line.detail as { durationMs?: unknown }).durationMs).toBe('number')
})
