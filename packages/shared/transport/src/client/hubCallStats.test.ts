/**
 * Per-hub, per-procedure call stats (Settings → Diagnostics → Hub calls): how often
 * each procedure is called, how much it sends back, how long it takes. Driven through
 * a real tRPC client and a real ws hub, so what is counted is what crosses the wire.
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { AddressInfo } from 'node:net'
import { WebSocketServer } from 'ws'
import { createTRPCClient, createWSClient, type TRPCClient, wsLink } from '@trpc/client'
import { initTRPC, TRPCError } from '@trpc/server'
import { applyWSSHandler } from '@trpc/server/adapters/ws'
import { wireClientTransformer, wireSuperjson } from '@slayzone/trpc-server/wire'
import {
  callStatsLink,
  countingEncoder,
  hubCallStats,
  hubCallStatsFor,
  latencyPercentile,
  resetHubCallStats
} from './hubCallStats'
import { createTrpcWsClient } from './runtime'

const t = initTRPC.create({ transformer: wireSuperjson })
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const router = t.router({
  ping: t.procedure.query(() => 'pong'),
  big: t.procedure.query(() => 'x'.repeat(10_000)),
  slow: t.procedure.query(async () => {
    await sleep(60)
    return 'slow'
  }),
  fail: t.procedure.query(() => {
    throw new TRPCError({ code: 'NOT_FOUND' })
  }),
  ticks: t.procedure.subscription(async function* () {
    for (let i = 0; i < 3; i++) yield i
  })
})
type Client = TRPCClient<typeof router>

const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  resetHubCallStats()
})

async function startHub(): Promise<string> {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await new Promise<void>((resolve) => wss.once('listening', () => resolve()))
  const handler = applyWSSHandler({ wss, router })
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        handler.broadcastReconnectNotification()
        for (const client of wss.clients) client.terminate()
        wss.close(() => resolve())
      })
  )
  return `ws://127.0.0.1:${(wss.address() as AddressInfo).port}/trpc`
}

async function statsClient(url: string, hubId: string): Promise<Client> {
  const stats = hubCallStatsFor({ hubId, url })
  const ws = createWSClient({ url, experimental_encoder: countingEncoder(stats) })
  cleanups.push(() => ws.close())
  return createTRPCClient<typeof router>({
    links: [callStatsLink(stats), wsLink({ client: ws, transformer: wireClientTransformer })]
  })
}

function rowOf(hubId: string, path: string) {
  const hub = hubCallStats().find((h) => h.hubId === hubId)
  return hub?.rows.find((r) => r.path === path)
}

describe('hub call stats', () => {
  it('counts calls, errors and what each procedure sent back, per hub and procedure', async () => {
    const url = await startHub()
    const client = await statsClient(url, 'h1')
    await client.ping.query()
    await client.ping.query()
    await client.big.query()
    await expect(client.fail.query()).rejects.toThrow()
    expect(rowOf('h1', 'ping')).toMatchObject({ type: 'query', calls: 2, errors: 0 })
    expect(rowOf('h1', 'fail')).toMatchObject({ calls: 1, errors: 1 })
    const big = rowOf('h1', 'big')!
    const ping = rowOf('h1', 'ping')!
    expect(big.responseChars).toBeGreaterThan(10_000)
    expect(ping.responseChars).toBeGreaterThan(0)
    expect(ping.responseChars).toBeLessThan(200)
    // Biggest first.
    expect(hubCallStats().find((h) => h.hubId === 'h1')!.rows[0].path).toBe('big')
  })

  it('times each call: p50 / p95 from its latency histogram', async () => {
    const url = await startHub()
    const client = await statsClient(url, 'h1')
    await client.slow.query()
    const slow = rowOf('h1', 'slow')!
    expect(slow.p50Ms).toBeGreaterThanOrEqual(60)
    expect(slow.p50Ms).toBeLessThan(200)
    expect(slow.p95Ms).toBe(slow.p50Ms)
  })

  it('counts a subscription once and each event it delivers', async () => {
    const url = await startHub()
    const client = await statsClient(url, 'h1')
    const seen: number[] = []
    await new Promise<void>((resolve) => {
      client.ticks.subscribe(undefined, {
        onData: (v) => seen.push(v),
        onComplete: () => resolve()
      })
    })
    expect(seen).toEqual([0, 1, 2])
    expect(rowOf('h1', 'ticks')).toMatchObject({ type: 'subscription', calls: 1, events: 3 })
    expect(rowOf('h1', 'ticks')!.responseChars).toBeGreaterThan(0)
  })

  it('keeps hubs apart, and a reset starts every hub over', async () => {
    const url = await startHub()
    const a = await statsClient(url, 'a')
    const b = await statsClient(url, 'b')
    await a.ping.query()
    await b.ping.query()
    await b.ping.query()
    expect(rowOf('a', 'ping')!.calls).toBe(1)
    expect(rowOf('b', 'ping')!.calls).toBe(2)
    resetHubCallStats()
    expect(hubCallStats().every((h) => h.rows.length === 0)).toBe(true)
    await a.ping.query()
    expect(rowOf('a', 'ping')!.calls).toBe(1)
  })

  it('every hub client of the app is counted (runtime wiring)', async () => {
    const url = await startHub()
    const { client, wsClient } = createTrpcWsClient({ url, hubId: 'wired' })
    cleanups.push(() => wsClient.close())
    await (client as unknown as Client).ping.query()
    expect(rowOf('wired', 'ping')).toMatchObject({ calls: 1, errors: 0 })
    expect(rowOf('wired', 'ping')!.responseChars).toBeGreaterThan(0)
  })
})

describe('latency percentile', () => {
  it('is the upper bound of the bucket holding the quantile', () => {
    const hist = new Uint32Array(40)
    // 9 calls in bucket 2 (≤ 2ms), 1 in bucket 10 (≤ 32ms).
    hist[2] = 9
    hist[10] = 1
    expect(latencyPercentile(hist, 0.5)).toBe(2)
    expect(latencyPercentile(hist, 0.95)).toBe(32)
    expect(latencyPercentile(new Uint32Array(40), 0.5)).toBeNull()
  })
})
