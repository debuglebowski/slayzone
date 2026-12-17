import { describe, expect, it } from 'vitest'
import { createTRPCClient, type TRPCLink } from '@trpc/client'
import type { AnyTRPCRouter } from '@trpc/server'
import { observable } from '@trpc/server/observable'
import { settingsGetManyLink } from './settingsGetManyLink'

/** A hub: a settings map, recording every operation that reaches it. */
function fakeHub(settings: Record<string, string>, opts: { refuseMany?: boolean } = {}) {
  const calls: Array<{ path: string; input: unknown }> = []
  const link: TRPCLink<AnyTRPCRouter> =
    () =>
    ({ op }) =>
      observable((observer) => {
        calls.push({ path: op.path, input: op.input })
        if (op.path === 'settings.getMany' && opts.refuseMany) {
          observer.error(new Error('FORBIDDEN') as never)
          return
        }
        let data: unknown = null
        if (op.path === 'settings.get') data = settings[(op.input as { key: string }).key] ?? null
        if (op.path === 'settings.getMany')
          data = Object.fromEntries(
            (op.input as { keys: string[] }).keys.map((k) => [k, settings[k] ?? null])
          )
        observer.next({ result: { type: 'data', data } } as never)
        observer.complete()
      })
  return { link, calls }
}

function client(hub: ReturnType<typeof fakeHub>, supported = true) {
  return createTRPCClient<AnyTRPCRouter>({
    links: [settingsGetManyLink({ hubHasGetMany: async () => supported }), hub.link]
  }) as unknown as {
    settings: { get: { query: (i: { key: string }) => Promise<string | null> } }
    other: { read: { query: (i: { key: string }) => Promise<unknown> } }
  }
}

const paths = (hub: ReturnType<typeof fakeHub>) => hub.calls.map((c) => c.path)

describe('settingsGetManyLink', () => {
  it('reads of one tick go as one getMany, each caller its own value', async () => {
    const hub = fakeHub({ a: '1', b: '2' })
    const c = client(hub)
    const [a, b, none] = await Promise.all([
      c.settings.get.query({ key: 'a' }),
      c.settings.get.query({ key: 'b' }),
      c.settings.get.query({ key: 'missing' })
    ])
    expect([a, b, none]).toEqual(['1', '2', null])
    expect(hub.calls).toEqual([
      { path: 'settings.getMany', input: { keys: ['a', 'b', 'missing'] } }
    ])
  })

  it('the same key twice in a tick is read once', async () => {
    const hub = fakeHub({ a: '1' })
    const c = client(hub)
    expect(
      await Promise.all([c.settings.get.query({ key: 'a' }), c.settings.get.query({ key: 'a' })])
    ).toEqual(['1', '1'])
    expect(paths(hub)).toEqual(['settings.get'])
  })

  it('a lone read goes as itself', async () => {
    const hub = fakeHub({ a: '1' })
    expect(await client(hub).settings.get.query({ key: 'a' })).toBe('1')
    expect(hub.calls).toEqual([{ path: 'settings.get', input: { key: 'a' } }])
  })

  it('an older hub (no getMany) gets the reads one by one, as before', async () => {
    const hub = fakeHub({ a: '1', b: '2' })
    const c = client(hub, false)
    expect(
      await Promise.all([c.settings.get.query({ key: 'a' }), c.settings.get.query({ key: 'b' })])
    ).toEqual(['1', '2'])
    expect(paths(hub)).toEqual(['settings.get', 'settings.get'])
  })

  it('a refused getMany falls back to the single reads', async () => {
    const hub = fakeHub({ a: '1', b: '2' }, { refuseMany: true })
    const c = client(hub)
    expect(
      await Promise.all([c.settings.get.query({ key: 'a' }), c.settings.get.query({ key: 'b' })])
    ).toEqual(['1', '2'])
    expect(paths(hub)).toEqual(['settings.getMany', 'settings.get', 'settings.get'])
  })

  it('other operations pass through untouched', async () => {
    const hub = fakeHub({})
    await client(hub).other.read.query({ key: 'a' })
    expect(paths(hub)).toEqual(['other.read'])
  })
})
