// @vitest-environment jsdom
// When the native browser view is created. url/partition/kind/handoff are the
// view's INITIAL values: changing them must not re-create it, and a retry after a
// failed create reuses the values the first attempt used. A new tab/task does
// re-create it, from the values current then.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'

const createView = vi.fn()
const destroyView = vi.fn((_input: unknown) => Promise.resolve())
const parkView = vi.fn((_viewId: unknown) => undefined)
// Views main dropped on its own (its per-task cap): no web contents any more.
const deadViews = new Set<string>()
// This device's browser host: view.create / view.destroy, in the shapes the
// assertions below read.
const call = (method: string, ...args: unknown[]): Promise<unknown> =>
  method === 'view.create'
    ? Promise.resolve(createView(args[0]))
    : method === 'view.destroy'
      ? destroyView({ viewId: args[0] })
      : method === 'view.park'
        ? Promise.resolve(parkView(args[0]))
        : method === 'view.getWebContentsId'
          ? Promise.resolve(deadViews.has(args[0] as string) ? null : 42)
          : Promise.resolve(undefined)
const host = { call, on: () => () => {} }
vi.mock('./browser-host', () => ({
  getBrowserHost: () => host,
  callBrowserHost: (method: string, ...args: unknown[]) => void call(method, ...args)
}))

const { useBrowserViewLifecycle } = await import('./useBrowserViewLifecycle')
const { browserViewKeeper } = await import('./browser-view-keeper')

type Opts = Parameters<typeof useBrowserViewLifecycle>[0]
const base: Opts = { tabId: 't1', taskId: 'k1', url: 'https://a.test/', partition: 'p1' }
const flush = (): Promise<void> => act(async () => {})

beforeEach(() => {
  createView.mockReset()
  destroyView.mockClear()
  parkView.mockClear()
  deadViews.clear()
  browserViewKeeper.discard('k1')
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('useBrowserViewLifecycle', () => {
  it('does not re-create the view when its initial values change', async () => {
    createView.mockResolvedValue('v1')
    const { result, rerender } = renderHook((o: Opts) => useBrowserViewLifecycle(o), {
      initialProps: base
    })
    await flush()
    expect(result.current.viewId).toBe('v1')
    rerender({ ...base, url: 'https://b.test/', partition: 'p2', kind: 'web-panel' })
    await flush()
    expect(createView).toHaveBeenCalledTimes(1)
    expect(destroyView).not.toHaveBeenCalled()
  })

  it('retries a failed create with the first attempt values', async () => {
    vi.useFakeTimers()
    createView.mockResolvedValueOnce(null).mockResolvedValue('v1')
    const { rerender } = renderHook((o: Opts) => useBrowserViewLifecycle(o), {
      initialProps: base
    })
    await flush()
    rerender({ ...base, url: 'https://b.test/' })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500)
    })
    expect(createView).toHaveBeenCalledTimes(2)
    expect(createView.mock.calls[1][0]).toMatchObject({ url: 'https://a.test/', partition: 'p1' })
  })

  it('re-creates from the current values on a tab change', async () => {
    createView.mockResolvedValueOnce('v1').mockResolvedValueOnce('v2')
    const { result, rerender } = renderHook((o: Opts) => useBrowserViewLifecycle(o), {
      initialProps: base
    })
    await flush()
    rerender({ ...base, tabId: 't2', url: 'https://b.test/' })
    await flush()
    expect(destroyView).toHaveBeenCalledWith({ viewId: 'v1' })
    expect(createView.mock.calls[1][0]).toMatchObject({ tabId: 't2', url: 'https://b.test/' })
    expect(result.current.viewId).toBe('v2')
  })
})

// A kept browser tab outlives its panel: unmount parks the view, the next mount of
// the same tab takes it back (same page, scroll, login, typed text).
describe('useBrowserViewLifecycle keep', () => {
  const kept: Opts = { ...base, keep: true }

  it('parks the view on unmount and takes the same view back on remount', async () => {
    createView.mockResolvedValue('v1')
    const first = renderHook((o: Opts) => useBrowserViewLifecycle(o), { initialProps: kept })
    await flush()
    first.unmount()
    await flush()
    expect(parkView).toHaveBeenCalledWith('v1')
    expect(destroyView).not.toHaveBeenCalled()

    const second = renderHook((o: Opts) => useBrowserViewLifecycle(o), { initialProps: kept })
    await flush()
    expect(second.result.current.viewId).toBe('v1')
    expect(createView).toHaveBeenCalledTimes(1)
  })

  it('creates a new view when main dropped the parked one', async () => {
    createView.mockResolvedValueOnce('v1').mockResolvedValueOnce('v2')
    renderHook((o: Opts) => useBrowserViewLifecycle(o), { initialProps: kept }).unmount()
    await flush()
    deadViews.add('v1')
    const again = renderHook((o: Opts) => useBrowserViewLifecycle(o), { initialProps: kept })
    await flush()
    expect(again.result.current.viewId).toBe('v2')
  })

  it('destroys the view on unmount once its tab was discarded', async () => {
    createView.mockResolvedValue('v1')
    const view = renderHook((o: Opts) => useBrowserViewLifecycle(o), { initialProps: kept })
    await flush()
    browserViewKeeper.discard('k1', ['t1'])
    view.unmount()
    await flush()
    expect(destroyView).toHaveBeenCalledWith({ viewId: 'v1' })
    expect(parkView).not.toHaveBeenCalled()
  })

  it('without keep, unmount destroys the view (web panels)', async () => {
    createView.mockResolvedValue('v1')
    renderHook((o: Opts) => useBrowserViewLifecycle(o), { initialProps: base }).unmount()
    await flush()
    expect(destroyView).toHaveBeenCalledWith({ viewId: 'v1' })
    expect(parkView).not.toHaveBeenCalled()
  })
})
