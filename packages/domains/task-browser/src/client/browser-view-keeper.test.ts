// A task's browser tabs outlive the panel showing them: the panel borrows each tab's
// view from the keeper and gives it back parked; only a tab gone for good, or the
// cap, ends a view.
import { describe, expect, it, vi } from 'vitest'
import { createBrowserViewKeeper } from './browser-view-keeper'
import type { BrowserHostClient } from './browser-host'

function setup(maxParked = 8) {
  const calls: Array<[string, ...unknown[]]> = []
  const urls = new Map<string, string>()
  const host = {
    call: vi.fn((method: string, ...args: unknown[]) => {
      calls.push([method, ...args])
      if (method === 'view.getWebContentsId') return Promise.resolve(100)
      if (method === 'tabs.getUrl')
        return Promise.resolve(urls.get(`${args[0]}/${args[1]}`) ?? null)
      return Promise.resolve(undefined)
    }),
    on: () => () => {}
  } as unknown as BrowserHostClient
  let t = 0
  const keeper = createBrowserViewKeeper({ host: () => host, maxParked, now: () => ++t })
  const of = (method: string) => calls.filter((c) => c[0] === method).map((c) => c.slice(1))
  const flush = () => new Promise((r) => setTimeout(r, 0))
  return { keeper, calls, of, urls, flush }
}

const meta = { hubId: 'h1', isolated: false }

describe('browserViewKeeper', () => {
  it('parks a released view and gives the same one back to the next panel', () => {
    const { keeper, of } = setup()
    keeper.register('A', 't1', 'v1', meta)
    keeper.release('A', 't1', 'v1')
    expect(of('view.park')).toEqual([['v1']])
    expect(of('view.destroy')).toEqual([])
    expect(keeper.take('A', 't1')).toBe('v1')
    expect(keeper.take('A', 't1')).toBeNull()
  })

  it('lists parked tasks for the relays, with their active tab', () => {
    const { keeper } = setup()
    keeper.register('A', 't1', 'v1', meta)
    keeper.register('A', 't2', 'v2', { hubId: 'h1', isolated: true })
    keeper.setActiveTab('A', 't2')
    expect(keeper.keptTasks()).toEqual([])
    keeper.release('A', 't1', 'v1')
    keeper.release('A', 't2', 'v2')
    expect(keeper.keptTasks()).toEqual([
      {
        taskId: 'A',
        hubId: 'h1',
        activeTabId: 't2',
        tabs: [
          { tabId: 't1', isolated: false },
          { tabId: 't2', isolated: true }
        ]
      }
    ])
    keeper.take('A', 't1')
    keeper.take('A', 't2')
    expect(keeper.keptTasks()).toEqual([])
  })

  it('registers a parked tab again, after the panel unregistered it', async () => {
    const { keeper, of, flush } = setup()
    keeper.register('A', 't1', 'v1', meta)
    keeper.setActiveTab('A', 't1')
    keeper.release('A', 't1', 'v1')
    await flush()
    expect(of('tabs.register')).toEqual([['A', 't1', 100]])
    expect(of('tabs.setActive')).toEqual([['A', 't1']])
  })

  it('destroys a parked view whose tab is discarded', () => {
    const { keeper, of } = setup()
    keeper.register('A', 't1', 'v1', meta)
    keeper.register('A', 't2', 'v2', meta)
    keeper.release('A', 't1', 'v1')
    keeper.release('A', 't2', 'v2')
    keeper.discard('A', ['t1'])
    expect(of('view.destroy')).toEqual([['v1']])
    expect(keeper.take('A', 't1')).toBeNull()
    expect(keeper.take('A', 't2')).toBe('v2')
  })

  it('a tab discarded while shown dies when its panel lets go', () => {
    const { keeper, of } = setup()
    keeper.register('A', 't1', 'v1', meta)
    keeper.discard('A')
    expect(of('view.destroy')).toEqual([])
    keeper.release('A', 't1', 'v1')
    expect(of('view.park')).toEqual([])
    expect(of('view.destroy')).toEqual([['v1']])
  })

  it('a discarded tab taken again is kept again', () => {
    const { keeper, of } = setup()
    keeper.register('A', 't1', 'v1', meta)
    keeper.discard('A')
    keeper.release('A', 't1', 'v1')
    keeper.register('A', 't1', 'v2', meta)
    keeper.release('A', 't1', 'v2')
    expect(of('view.park')).toEqual([['v2']])
  })

  it('hibernates the least recently used parked view past the cap, keeping its URL', async () => {
    const { keeper, of, urls, flush } = setup(2)
    urls.set('A/t1', 'https://a.test/cart')
    for (const id of ['A', 'B', 'C']) keeper.register(id, 't1', `v${id}`, meta)
    keeper.release('A', 't1', 'vA')
    keeper.release('B', 't1', 'vB')
    keeper.touch('A') // its agent used it: B is now the oldest
    keeper.release('C', 't1', 'vC')
    await flush()
    expect(of('view.destroy')).toEqual([['vB']])
    expect(keeper.take('B', 't1')).toBeNull()
    expect(keeper.take('A', 't1')).toBe('vA')
    keeper.release('A', 't1', 'vA')
    keeper.register('D', 't1', 'vD', meta)
    keeper.release('D', 't1', 'vD')
    await flush()
    // C, parked before A came back and left again, goes next.
    expect(of('view.destroy')).toEqual([['vB'], ['vC']])
  })

  it('opens a hibernated tab at its kept URL, once', async () => {
    const { keeper, urls, flush } = setup(1)
    urls.set('A/t1', 'https://a.test/cart')
    keeper.register('A', 't1', 'vA', meta)
    keeper.release('A', 't1', 'vA')
    keeper.register('B', 't1', 'vB', meta)
    keeper.release('B', 't1', 'vB')
    await flush()
    expect(keeper.takeHibernatedUrl('A', 't1')).toBe('https://a.test/cart')
    expect(keeper.takeHibernatedUrl('A', 't1')).toBeNull()
  })

  it('destroys a released view it does not hold', () => {
    const { keeper, of } = setup()
    keeper.register('A', 't1', 'v2', meta)
    keeper.release('A', 't1', 'v1')
    expect(of('view.destroy')).toEqual([['v1']])
    expect(keeper.take('A', 't1')).toBeNull()
  })

  it('drops a taken view that turned out dead', () => {
    const { keeper } = setup()
    keeper.register('A', 't1', 'v1', meta)
    keeper.release('A', 't1', 'v1')
    keeper.take('A', 't1')
    keeper.forget('A', 't1', 'v1')
    expect(keeper.take('A', 't1')).toBeNull()
    expect(keeper.keptTasks()).toEqual([])
  })
})
