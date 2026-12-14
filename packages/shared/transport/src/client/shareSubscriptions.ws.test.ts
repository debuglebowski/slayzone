// @vitest-environment node
/**
 * The runtime's client shares one hub-side subscription between its consumers
 * (shareSubscriptionsLink.ts), measured on the hub's side of a real socket: N
 * consumers of one event were N listeners on the hub (one per open task tab).
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { AddressInfo } from 'node:net'
import { EventEmitter } from 'node:events'
import { initTRPC } from '@trpc/server'
import { applyWSSHandler } from '@trpc/server/adapters/ws'
import { observable } from '@trpc/server/observable'
import { WebSocketServer } from 'ws'
import { trpcTransformer } from '@slayzone/trpc-server'
import { createTrpcWsClient } from './runtime'

async function startHub() {
  const bus = new EventEmitter()
  const t = initTRPC.create({ transformer: trpcTransformer })
  const router = t.router({
    hub: t.router({ describe: t.procedure.query(() => ({ label: null })) }),
    // A path the app classifies `events` (subscription-sharing.ts).
    agentSessions: t.router({
      onChanged: t.procedure.subscription(() =>
        observable<string>((emit) => {
          const handler = (taskId: string): void => emit.next(taskId)
          bus.on('changed', handler)
          return () => bus.off('changed', handler)
        })
      )
    })
  })
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await new Promise<void>((r) => wss.once('listening', () => r()))
  const handler = applyWSSHandler({ wss, router })
  return {
    url: `ws://127.0.0.1:${(wss.address() as AddressInfo).port}`,
    listeners: () => bus.listenerCount('changed'),
    emit: (taskId: string) => bus.emit('changed', taskId),
    close: async () => {
      handler.broadcastReconnectNotification()
      for (const c of wss.clients) c.terminate()
      await new Promise<void>((r) => wss.close(() => r()))
    }
  }
}

const cleanups: Array<() => unknown> = []
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()?.()
})

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 10))
  expect(check()).toBe(true)
}

describe('runtime client: shared subscriptions', () => {
  it('three consumers of one event are ONE listener on the hub; each gets every event', async () => {
    const hub = await startHub()
    cleanups.push(hub.close)
    const { client, wsClient } = createTrpcWsClient({ url: hub.url })
    cleanups.push(() => wsClient.close())
    const c = client as unknown as {
      agentSessions: {
        onChanged: {
          subscribe: (
            input: undefined,
            opts: { onData: (d: string) => void; onStarted: () => void }
          ) => { unsubscribe: () => void }
        }
      }
    }
    const got: string[][] = [[], [], []]
    let started = 0
    const subs = got.map((list) =>
      c.agentSessions.onChanged.subscribe(undefined, {
        onData: (d) => list.push(d),
        onStarted: () => started++
      })
    )
    await until(() => started === 3)
    expect(hub.listeners()).toBe(1)
    hub.emit('t1')
    await until(() => got.every((l) => l.length === 1))
    expect(got).toEqual([['t1'], ['t1'], ['t1']])
    subs[0]?.unsubscribe()
    subs[1]?.unsubscribe()
    await new Promise((r) => setTimeout(r, 50))
    expect(hub.listeners()).toBe(1)
    subs[2]?.unsubscribe()
    await until(() => hub.listeners() === 0)
  })
})
